"""Reconcile nullable waste report coordinate columns.

Revision ID: a827f4d0c119
Revises: d7209a984f11
Create Date: 2026-12-02
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect


revision: str = "a827f4d0c119"
down_revision: Union[str, Sequence[str], None] = "d7209a984f11"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add missing nullable coordinate columns without changing existing data."""
    bind = op.get_bind()
    existing_columns = {
        column["name"] for column in inspect(bind).get_columns("waste_reports")
    }

    if "latitude" not in existing_columns:
        op.add_column("waste_reports", sa.Column("latitude", sa.Float(), nullable=True))
    if "longitude" not in existing_columns:
        op.add_column("waste_reports", sa.Column("longitude", sa.Float(), nullable=True))


def downgrade() -> None:
    """Keep coordinate columns and values when reverting this compatibility revision."""
