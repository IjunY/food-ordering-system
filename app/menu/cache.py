"""The menu and the list of vendors, as every student's home page asks for them.

Only the public lists are cached. Ordering reads prices and availability from the
database, so an old answer here can never sell a sold-out dish or use an old price.
"""

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends, Request

from app.core.cache import Cache

# The menu is cleared on every edit, so this only matters when that did not work (Redis
# was unreachable) or the database was changed by hand
MENU_SECONDS = 60

# Vendors include queue_count, which changes with every order and does not clear the
# cache, so it can be this old
VENDORS_SECONDS = 3


def get_menu_cache(request: Request) -> Cache:
    cache: Cache = request.app.state.menu_cache
    return cache


MenuCache = Annotated[Cache, Depends(get_menu_cache)]


async def _clear_after(cache: MenuCache) -> AsyncIterator[None]:
    yield
    # Not reached when the endpoint raised an error: then nothing changed
    await cache.clear()


# For every endpoint that changes a vendor or a menu item. scope="function": clears
# before the response is sent, so whoever made the change sees it on their next request
ClearsMenuCache = Depends(_clear_after, scope="function")
