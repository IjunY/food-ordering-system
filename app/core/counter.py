import logging
import time

from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.cache import RETRY_AFTER_SECONDS

logger = logging.getLogger(__name__)


class Counter:
    """Counts that start over after a while, kept in Redis so every copy of the app adds
    to the same ones. For limits such as "10 wrong passwords in 5 minutes".

    Without Redis, or while it is down, every count is 0: the limits stop working, but
    nobody is locked out.
    """

    def __init__(self, redis: Redis | None) -> None:
        self._redis = redis
        self._skip_until = 0.0

    async def add(self, key: str, amount: int, seconds: int) -> tuple[int, int]:
        """Adds to the count (0 only reads it). Returns the new count and the seconds
        until it starts over, which is `seconds` after the first add."""
        if self._redis is None or time.monotonic() < self._skip_until:
            return 0, 0
        try:
            async with self._redis.pipeline(transaction=True) as pipe:
                pipe.incrby(f"count:{key}", amount)
                pipe.expire(f"count:{key}", seconds, nx=True)  # nx: only if not set yet
                pipe.ttl(f"count:{key}")
                count, _, seconds_left = await pipe.execute()
        except RedisError as exc:
            self._failed(exc)
            return 0, 0
        return count, seconds_left

    async def reset(self, key: str) -> None:
        if self._redis is None or time.monotonic() < self._skip_until:
            return
        try:
            await self._redis.delete(f"count:{key}")
        except RedisError as exc:
            self._failed(exc)

    def _failed(self, exc: RedisError) -> None:
        self._skip_until = time.monotonic() + RETRY_AFTER_SECONDS
        logger.warning("Redis is not answering, so nothing is being limited: %s", exc)
