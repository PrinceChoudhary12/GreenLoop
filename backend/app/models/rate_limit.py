"""Fixed-window request counters shared by backend workers."""

from sqlalchemy import BigInteger, Column, Integer, String, Table

from backend.app.models.base import Base


rate_limit_counters = Table(
    "rate_limit_counters",
    Base.metadata,
    Column("window_start", BigInteger, primary_key=True),
    Column("category", String(4), primary_key=True),
    Column("client_ip", String(45), primary_key=True),
    Column("hits", Integer, nullable=False),
)
