"""Numbers about how the app is doing, for Prometheus to collect from /metrics.

Every copy of the app counts for itself; Prometheus asks each one every few seconds and
Grafana adds them up (see "Monitoring" in README.md).
"""

import time

from fastapi import APIRouter, Response
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Upper ends of the groups that times are counted in. "95% were faster than x" can only
# be told to within one group, so they are closest together where answers usually are.
SECONDS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30)

REQUEST_SECONDS = Histogram(
    "http_request_duration_seconds",
    "From the request coming in until the whole answer was sent",
    ["method", "route", "status"],
    buckets=SECONDS,
)
REQUESTS_IN_PROGRESS = Gauge(
    "http_requests_in_progress", "Requests being answered right now"
)
DB_WAIT_SECONDS = Histogram(
    "db_turn_wait_seconds",
    "How long a request waited for its turn to use the database",
    buckets=SECONDS,
)
DB_TURNS_IN_USE = Gauge(
    "db_turns_in_use", "Requests using the database right now (at most DB_CONNECTIONS)"
)
CACHE_READS = Counter(
    "cache_reads_total",
    "Reads of the Redis cache: hit, miss, or down (Redis did not answer)",
    ["cache", "result"],
)

router = APIRouter()


# nginx.conf does not pass this on, so it can only be read from inside Docker's network
@router.get("/metrics", include_in_schema=False)
def metrics() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


class MetricsMiddleware:
    """Times every request."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] == "/metrics":
            await self.app(scope, receive, send)
            return

        started = time.perf_counter()
        status = 500  # unless an answer is sent, the app crashed on this request
        sent_at: float | None = None

        async def watch(message: Message) -> None:
            nonlocal status, sent_at
            await send(message)
            if message["type"] == "http.response.start":
                status = message["status"]
            elif not message.get("more_body", False):
                # Not when self.app returns: emails are sent after the answer
                sent_at = time.perf_counter()

        REQUESTS_IN_PROGRESS.inc()
        try:
            await self.app(scope, receive, watch)
        finally:
            REQUESTS_IN_PROGRESS.dec()
            seconds = (sent_at or time.perf_counter()) - started
            REQUEST_SECONDS.labels(scope["method"], _route(scope), status).observe(
                seconds
            )


def _route(scope: Scope) -> str:
    """The endpoint, e.g. /api/orders/{order_id}. Never the address itself: Prometheus
    keeps separate numbers for every different label, so ids would fill its memory."""
    route = scope.get("route")  # set by FastAPI, without the /api of include_router
    if route is None:
        return "files"  # the frontend, photos, and addresses that do not exist
    return "/api" + str(route.path).removeprefix("/api")
