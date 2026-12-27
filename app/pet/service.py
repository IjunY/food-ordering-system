"""The rules of raising a panda.

- Every dish a student picks up leaves food in the bag. The kind follows the dish
  (app/menu/food.py), the amount follows the price: one portion per NT$50, rounded,
  and at least one. A usual lunch is about two portions.
- Eight such meals a week for 16 weeks (one semester) raise a panda: 256 portions.
- It eats at most one week's share per week, counted from the day it was adopted. A
  busy week leaves food in the bag for later; nothing is lost.
- At 80 % it is an adult and takes the form of the food it has eaten most.
- Grown up (100 %), it moves to the garden when the student starts a new one. The
  food left in the bag stays for the new panda.
"""

from datetime import datetime

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import User
from app.core.errors import ConflictError, NotFoundError
from app.menu.food import FoodKind
from app.orders.pickup import TAIWAN
from app.pet import repo
from app.pet.models import Pet
from app.pet.schemas import GardenPet, PetHome, PetRead, Portions

WEEKS = 16
MEALS_A_WEEK = 8
PORTIONS_A_MEAL = 2
WEEKLY = MEALS_A_WEEK * PORTIONS_A_MEAL
GOAL = WEEKLY * WEEKS
ADULT = 80  # percent


def portions(unit_price: int, quantity: int = 1) -> int:
    """How much food a line of an order gives. The page of a dish shows it before
    ordering, so the frontend has the same rule (frontend/js/pet.js, portionsOf)."""
    # Whole numbers only: round() would send 75 / 50 one way and 125 / 50 the other
    return max(1, (unit_price + 25) // 50) * quantity


def week_of(pet: Pet, now: datetime) -> int:
    """Week 1 is the first seven days after adoption, in Taiwan dates."""
    days = (
        now.astimezone(TAIWAN).date() - pet.adopted_at.astimezone(TAIWAN).date()
    ).days
    return min(WEEKS, max(0, days) // 7 + 1)


def _ate(pet: Pet) -> dict[FoodKind, int]:
    return {
        FoodKind.RICE: pet.ate_rice,
        FoodKind.NOODLE: pet.ate_noodle,
        FoodKind.TEA: pet.ate_tea,
    }


def _grown(pet: Pet) -> int:
    return sum(_ate(pet).values())


def _favourite(pet: Pet) -> FoodKind:
    ate = _ate(pet)
    return max(ate, key=lambda kind: ate[kind])


def _bag(session: Session, user: User) -> dict[FoodKind, int]:
    """Everything the account's orders gave, minus everything its pandas ate."""
    bag = dict.fromkeys(FoodKind, 0)
    for item, unit_price, quantity in repo.dishes_picked_up(session, user.id):
        bag[item.food_kind] += portions(unit_price, quantity)
    eaten = repo.total_eaten(session, user.id)
    for kind, n in zip(
        (FoodKind.RICE, FoodKind.NOODLE, FoodKind.TEA), eaten, strict=True
    ):
        # A vendor renaming a dish can change its kind after the food was eaten
        bag[kind] = max(0, bag[kind] - n)
    return bag


def _portions(of: dict[FoodKind, int]) -> Portions:
    return Portions(**{kind.value: n for kind, n in of.items()})


def get_home(session: Session, user: User) -> PetHome:
    pet = repo.get_growing(session, user.id)
    now = datetime.now(TAIWAN)
    return PetHome(
        pet=PetRead(
            id=pet.id,
            name=pet.name,
            adopted_at=pet.adopted_at,
            ate=_portions(_ate(pet)),
            form=pet.form,
            grown=_grown(pet),
            allowed=WEEKLY * week_of(pet, now),
            week=week_of(pet, now),
        )
        if pet
        else None,
        bag=_portions(_bag(session, user)),
        garden=[
            GardenPet.model_validate(p) for p in repo.list_garden(session, user.id)
        ],
        goal=GOAL,
        weeks=WEEKS,
    )


def adopt(session: Session, user: User, name: str) -> None:
    """Starts raising a panda. A grown-up one moves to the garden to make room."""
    current = repo.get_growing(session, user.id, for_update=True)
    if current is not None:
        if _grown(current) < GOAL:
            raise ConflictError("Your panda is still growing up")
        # Set at 80 %, unless GOAL was lowered while this one was growing
        current.form = current.form or _favourite(current)
        current.finished_at = datetime.now(TAIWAN)
        session.flush()
    try:
        repo.add(session, Pet(user_id=user.id, name=name))
        session.commit()
    except IntegrityError:
        # The same button pressed twice: the other request was first
        session.rollback()
        raise ConflictError("Your panda is still growing up") from None


def _growing(session: Session, user: User) -> Pet:
    pet = repo.get_growing(session, user.id, for_update=True)
    if pet is None:
        raise NotFoundError("You have no panda yet")
    return pet


def rename(session: Session, user: User, name: str) -> None:
    _growing(session, user).name = name
    session.commit()


def feed(session: Session, user: User, food: FoodKind) -> None:
    """Gives the panda one portion from the bag."""
    pet = _growing(session, user)
    grown = _grown(pet)
    if grown >= GOAL:
        raise ConflictError("Your panda is grown up")
    if grown >= WEEKLY * week_of(pet, datetime.now(TAIWAN)):
        raise ConflictError("Your panda is full for this week")
    if _bag(session, user)[food] < 1:
        raise ConflictError("There is none of that food left")
    column = f"ate_{food.value}"
    setattr(pet, column, getattr(pet, column) + 1)
    if pet.form is None and (grown + 1) * 100 >= ADULT * GOAL:
        pet.form = _favourite(pet)
    session.commit()
