from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.menu.food import FoodKind

# Short enough for the title at the top of the page
PetName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=12)
]


class PetCreate(BaseModel):
    name: PetName


class PetRename(BaseModel):
    name: PetName


class PetFeed(BaseModel):
    food: FoodKind


class Portions(BaseModel):
    rice: int = 0
    noodle: int = 0
    tea: int = 0


class PetRead(BaseModel):
    id: int
    name: str
    adopted_at: datetime
    ate: Portions
    form: FoodKind | None  # set once it is an adult
    grown: int  # portions eaten so far; `goal` of them make a grown-up panda
    allowed: int  # the most it can have eaten by the end of this week
    week: int  # 1 to `weeks`


class GardenPet(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    form: FoodKind
    adopted_at: datetime
    finished_at: datetime


class PetHome(BaseModel):
    """Everything the pet page shows."""

    pet: PetRead | None  # None: no panda yet
    bag: Portions
    garden: list[GardenPet]
    goal: int
    weeks: int
