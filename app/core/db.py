import asyncio
from collections.abc import AsyncIterator, Callable, Iterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import Connection, Engine, MetaData, create_engine, event, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import DeclarativeBase, Session, SessionTransaction
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.errors import ServiceUnavailableError
from app.core.metrics import DB_TURNS_IN_USE, DB_WAIT_SECONDS

# Database connections each running copy of the app may open, and so also how many
# requests may use the database at the same time (see get_db_slot). All copies
# together have to stay under Postgres's own limit (max_connections, 100), with a few
# left for Patroni and for people looking at the database.
DB_CONNECTIONS = 12

# So that a database that is gone is noticed quickly: seconds to wait for each address in
# DATABASE_URL, and for an answer on a connection that has gone quiet.
CONNECT_ARGS = {
    "connect_timeout": 3,
    "keepalives_idle": 5,
    "keepalives_interval": 2,
    "keepalives_count": 3,
    "tcp_user_timeout": 10_000,  # milliseconds; only Linux knows this one
}

# How long a request waits for its turn before it gets a 503
SLOT_WAIT_SECONDS = 30.0


# The parent class of every schema
# Uses naming convention to prevent random naming by Alembic
class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",  # ck_order_items_quantity_positive
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


def get_database_url(settings: Settings) -> URL:
    return make_url(settings.database_url.get_secret_value()).set(
        drivername="postgresql+psycopg"
    )


def get_engine(settings: Settings) -> Engine:
    # The connection between code and the database
    return create_engine(
        url=get_database_url(settings),
        pool_pre_ping=True,
        pool_size=DB_CONNECTIONS,
        max_overflow=0,
        connect_args=CONNECT_ARGS,
    )


_WAITS = "wait_for_standby"
_WAIT_SQL = text("SET LOCAL synchronous_commit = on")


def wait_for_standby(session: Session) -> None:
    """From now on, this session's commits return only once a standby has them too.

    For changes that must not be lost when the primary database breaks and a standby takes
    over, such as payments. Costs a few milliseconds per commit. Everything else only waits
    for the primary (synchronous_commit in db/patroni.yml), and a failover can lose its
    last moments.
    """
    session.info[_WAITS] = True
    if session.in_transaction():  # e.g. the login check has already read something
        session.execute(_WAIT_SQL)


# SET LOCAL ends with the transaction, so it is repeated in each one. (Plain SET would stay
# on the connection, for whichever request gets it next.)
@event.listens_for(Session, "after_begin")
def _wait_in_every_transaction(
    session: Session, _transaction: SessionTransaction, connection: Connection
) -> None:
    if session.info.get(_WAITS):
        connection.execute(_WAIT_SQL)


async def wait_for_turn(slots: asyncio.Semaphore) -> None:
    """Takes one of the slots as soon as one is free; the caller gives it back. Waiting
    here takes neither a thread nor a connection."""
    try:
        async with asyncio.timeout(SLOT_WAIT_SECONDS):
            await slots.acquire()
    except TimeoutError as exc:
        raise ServiceUnavailableError("The server is busy. Please try again.") from exc


async def get_db_slot(request: Request) -> AsyncIterator[None]:
    """One of the DB_CONNECTIONS turns to use the database, held until the endpoint's
    result is ready to send.

    FastAPI runs each dependency, the endpoint and the check of its result on threads
    from a shared pool (40), and the request waits for a free thread before each one,
    still holding its connection. Without turns, a rush left every thread waiting for
    a connection and every connection waiting for a thread, and the app froze until it
    was restarted. With them, a request that got this far always finds a free
    connection, so no thread ever waits for one.
    """
    slots: asyncio.Semaphore = request.app.state.db_slots
    with DB_WAIT_SECONDS.time():
        await wait_for_turn(slots)
    try:
        with DB_TURNS_IN_USE.track_inprogress():
            yield
    finally:
        slots.release()


# scope="function": closes before the response is sent, so a slow download or the
# email sent after a response does not keep the turn and the connection
def get_db(
    request: Request,
    _slot: Annotated[None, Depends(get_db_slot, scope="function")],
) -> Iterator[Session]:

    # create session when api endpoint is called
    with request.app.state.session_factory() as session:
        # Hands over the session and pause
        yield session


async def run_with_db[T](request: Request, work: Callable[[Session], T]) -> T:
    """Runs work(session) with its own turn and session, for async endpoints that only
    sometimes need the database (get_db would take a turn on every request)."""

    def run() -> T:
        with request.app.state.session_factory() as session:
            return work(session)

    async with asynccontextmanager(get_db_slot)(request):
        return await run_in_threadpool(run)
