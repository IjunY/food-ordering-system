from fastapi import APIRouter, status

from app.auth.dependencies import CurrentUser, DbSession
from app.pet import service
from app.pet.schemas import PetCreate, PetFeed, PetHome, PetRename

router = APIRouter(prefix="/pet", tags=["pet"])

# Every endpoint answers with the whole page, so the frontend never shows a mix of
# old and new numbers


@router.get("", response_model=PetHome)
def my_pet(session: DbSession, user: CurrentUser) -> PetHome:
    """The panda being raised, the food bag and the garden."""
    return service.get_home(session, user)


@router.post("", response_model=PetHome, status_code=status.HTTP_201_CREATED)
def adopt(data: PetCreate, session: DbSession, user: CurrentUser) -> PetHome:
    """Starts raising a panda; a grown-up one moves to the garden first."""
    service.adopt(session, user, data.name)
    return service.get_home(session, user)


@router.patch("", response_model=PetHome)
def rename(data: PetRename, session: DbSession, user: CurrentUser) -> PetHome:
    service.rename(session, user, data.name)
    return service.get_home(session, user)


@router.post("/feed", response_model=PetHome)
def feed(data: PetFeed, session: DbSession, user: CurrentUser) -> PetHome:
    """Gives the panda one portion of rice, noodles or tea."""
    service.feed(session, user, data.food)
    return service.get_home(session, user)
