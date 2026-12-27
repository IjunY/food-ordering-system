import logging
import time
from collections.abc import Awaitable, Callable
from typing import cast

from redis.asyncio import BlockingConnectionPool, Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from redis.exceptions import RedisError

from app.core.config import Settings
from app.core.metrics import CACHE_READS

logger = logging.getLogger(__name__)

# Redis answers in well under a millisecond. This is much longer because the app itself
# can be slow to pick up the answer during a rush, which should not count as an outage.
TIMEOUT_SECONDS = 1.0

# Per copy of the app. Each is only busy for a moment, so in a rush a request waits for
# a free one (the default kind of pool raises an error when all are in use)
REDIS_CONNECTIONS = 20

# After a failed read, how long this copy of the app goes straight to the database, so
# that an outage does not cost every request the timeout above
RETRY_AFTER_SECONDS = 5.0


def get_redis(settings: Settings) -> Redis | None:
    """The connection to Redis (made on first use), or None without REDIS_URL."""
    if settings.redis_url is None:
        return None
    pool = BlockingConnectionPool.from_url(
        settings.redis_url.get_secret_value(),
        max_connections=REDIS_CONNECTIONS,
        timeout=TIMEOUT_SECONDS,  # for a free connection
        socket_connect_timeout=TIMEOUT_SECONDS,
        socket_timeout=TIMEOUT_SECONDS,
        retry=Retry(NoBackoff(), 0),
    )
    return Redis(connection_pool=pool)


class Cache:
    """Finished answers (JSON), kept in Redis so every copy of the app shares them.

    Only a shortcut: without Redis, or while it is down, every read just loads from the
    database.

    clear() does not delete anything. It raises a version number that is part of every
    key, so all older entries are never read again (and expire by themselves). Deleting
    would leave a gap: a request that read the old menu just before an edit could store
    it just after the delete, and everyone would keep seeing it. Here it stores it
    under the old version.
    """

    def __init__(self, redis: Redis | None, name: str) -> None:
        self._redis = redis
        self._name = name
        self._skip_until = 0.0

    async def get_or_load(
        self, key: str, ttl: int, load: Callable[[], Awaitable[bytes]]
    ) -> bytes:
        """The stored answer, or load() (stored for ttl seconds) when there is none."""
        redis = self._redis
        if redis is None:
            return await load()
        if time.monotonic() < self._skip_until:
            CACHE_READS.labels(self._name, "down").inc()
            return await load()

        try:
            # The version is read before loading; see the class docstring
            version = int(await redis.get(f"{self._name}:version") or 0)
            full_key = f"{self._name}:{version}:{key}"
            # bytes, because the client does not decode answers (from_url's default)
            stored = cast(bytes | None, await redis.get(full_key))
        except RedisError as exc:
            self._failed(exc)
            CACHE_READS.labels(self._name, "down").inc()
            return await load()
        CACHE_READS.labels(self._name, "miss" if stored is None else "hit").inc()
        if stored is not None:
            return stored

        value = await load()
        try:
            await redis.set(full_key, value, ex=ttl)
        except RedisError as exc:
            self._failed(exc)
        return value

    async def clear(self) -> None:
        """Call after a change is committed. If Redis cannot be reached, the old answers
        can stay until their ttl runs out."""
        if self._redis is None:
            return
        try:
            await self._redis.incr(f"{self._name}:version")
        except RedisError as exc:
            self._failed(exc)

    def _failed(self, exc: RedisError) -> None:
        self._skip_until = time.monotonic() + RETRY_AFTER_SECONDS
        logger.warning("Redis is not answering, using the database instead: %s", exc)
