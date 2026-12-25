from fastapi import APIRouter, Request, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import DbSession, StaffUser
from app.core.db import run_with_db
from app.menu import service
from app.menu.cache import (
    MENU_SECONDS,
    VENDORS_SECONDS,
    ClearsMenuCache,
    MenuCache,
)
from app.menu.models import MenuItem, Vendor
from app.menu.schemas import (
    MenuItemCreate,
    MenuItemRead,
    MenuItemUpdate,
    OwnVendorRead,
    VendorCreate,
    VendorRead,
    VendorUpdate,
)

router = APIRouter(tags=["menu"])
# Everything that changes a vendor or the menu goes here, so it clears the menu cache
edit_router = APIRouter(dependencies=[ClearsMenuCache])


# ---------- Public: anyone (admins included) can browse vendors and the menu ----------
@router.get("/vendors", response_model=list[VendorRead])
async def list_vendors(request: Request, cache: MenuCache) -> Response:
    async def load() -> bytes:
        return await run_with_db(request, service.vendors_json)

    body = await cache.get_or_load("vendors", VENDORS_SECONDS, load)
    return Response(body, media_type="application/json")


# Declared before /vendors/{vendor_id} so "me" is not read as an id
@router.get("/vendors/me", response_model=OwnVendorRead)
def get_my_vendor(session: DbSession, staff: StaffUser) -> OwnVendorRead:
    return service.read_own_vendor(session, staff)


@router.get("/vendors/{vendor_id}", response_model=VendorRead)
def get_vendor(vendor_id: int, session: DbSession) -> VendorRead:
    return service.to_read(session, [service.get_vendor(session, vendor_id)])[0]


@router.get("/menu-items", response_model=list[MenuItemRead])
async def list_menu_items(
    request: Request,
    cache: MenuCache,
    vendor_id: int | None = None,
    available_only: bool = False,
) -> Response:
    def query(session: Session) -> bytes:
        return service.items_json(session, vendor_id, available_only)

    async def load() -> bytes:
        return await run_with_db(request, query)

    key = f"items:{'all' if vendor_id is None else vendor_id}:{'available' if available_only else 'every'}"
    body = await cache.get_or_load(key, MENU_SECONDS, load)
    return Response(body, media_type="application/json")


@router.get("/menu-items/{item_id}", response_model=MenuItemRead)
def get_menu_item(item_id: int, session: DbSession) -> MenuItem:
    return service.get_item(session, item_id)


# ---------- Vendor staff only: manage their own vendor and its menu ----------
# Admins only monitor, so they get 403 on everything below.
@edit_router.post(
    "/vendors", response_model=VendorRead, status_code=status.HTTP_201_CREATED
)
def register_vendor(data: VendorCreate, session: DbSession, staff: StaffUser) -> Vendor:
    return service.register_vendor(session, staff, data)


@edit_router.patch("/vendors/{vendor_id}", response_model=VendorRead)
def update_vendor(
    vendor_id: int, data: VendorUpdate, session: DbSession, staff: StaffUser
) -> Vendor:
    return service.update_vendor(session, staff, vendor_id, data)


@edit_router.post(
    "/menu-items", response_model=MenuItemRead, status_code=status.HTTP_201_CREATED
)
def create_menu_item(
    data: MenuItemCreate, session: DbSession, staff: StaffUser
) -> MenuItem:
    return service.create_item(session, staff, data)


@edit_router.patch("/menu-items/{item_id}", response_model=MenuItemRead)
def update_menu_item(
    item_id: int, data: MenuItemUpdate, session: DbSession, staff: StaffUser
) -> MenuItem:
    return service.update_item(session, staff, item_id, data)


@edit_router.delete("/menu-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_menu_item(item_id: int, session: DbSession, staff: StaffUser) -> None:
    service.delete_item(session, staff, item_id)


router.include_router(edit_router)
