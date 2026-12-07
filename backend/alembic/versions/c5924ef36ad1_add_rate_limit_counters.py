"""Add shared, expiring rate limit counters."""

from alembic import op
import sqlalchemy as sa


revision = "c5924ef36ad1"
down_revision = "b71d3c5f84e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rate_limit_counters",
        sa.Column("window_start", sa.BigInteger(), nullable=False),
        sa.Column("category", sa.String(4), nullable=False),
        sa.Column("client_ip", sa.String(45), nullable=False),
        sa.Column("hits", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("window_start", "category", "client_ip"),
    )


def downgrade() -> None:
    op.drop_table("rate_limit_counters")
