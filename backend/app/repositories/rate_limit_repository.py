"""Atomic shared rate-limit storage for PostgreSQL and local SQLite."""

from sqlalchemy import delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from backend.app.db.session import SessionLocal
from backend.app.models.rate_limit import rate_limit_counters


WINDOW_SECONDS = 60
CLEANUP_BATCH_SIZE = 32


def database_epoch(db: Session, dialect: str) -> int:
    if dialect == "postgresql":
        return int(db.scalar(select(func.extract("epoch", func.statement_timestamp()))))
    return int(db.scalar(select(func.strftime("%s", "now"))))


def consume_request(client_ip: str, category: str, limit: int) -> tuple[bool, int, int]:
    """Charge a request in the database's current UTC minute."""
    with SessionLocal.begin() as db:
        dialect = db.get_bind().dialect.name
        epoch = database_epoch(db, dialect)
        window_start = epoch - epoch % WINDOW_SECONDS
        counters = rate_limit_counters.c
        key = (counters.window_start, counters.category, counters.client_ip)
        insert = postgres_insert if dialect == "postgresql" else sqlite_insert
        statement = insert(rate_limit_counters).values(
            window_start=window_start, category=category, client_ip=client_ip, hits=1,
        )
        statement = statement.on_conflict_do_update(
            index_elements=key,
            set_={"hits": counters.hits + 1},
            where=counters.hits < limit,
        ).returning(counters.hits)
        hits = db.execute(statement).scalar_one_or_none()

        # Keep the previous minute for requests already in flight at a window boundary.
        expired = (
            select(*key)
            .where(counters.window_start < window_start - WINDOW_SECONDS)
            .order_by(*key)
            .limit(CLEANUP_BATCH_SIZE)
        )
        if dialect == "postgresql":
            expired = expired.with_for_update(skip_locked=True)
        db.execute(delete(rate_limit_counters).where(tuple_(*key).in_(expired)))

    if hits is None:
        return False, 0, WINDOW_SECONDS - epoch % WINDOW_SECONDS
    return True, limit - hits, 0
