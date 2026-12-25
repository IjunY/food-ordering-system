"""orders remember the key they were placed with, so a repeated request makes one order

Revision ID: 8d2f6b1c4e07
Revises: e9dbc3e74d8a
Create Date: 2026-12-25 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "8d2f6b1c4e07"
down_revision: str | Sequence[str] | None = "e9dbc3e74d8a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "orders", sa.Column("idempotency_key", sa.String(length=64), nullable=True)
    )
    # Existing orders keep NULL, and Postgres never counts two NULLs as equal
    op.create_index(
        "uq_orders_user_id_idempotency_key",
        "orders",
        ["user_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("status <> 'CANCELLED'"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("uq_orders_user_id_idempotency_key", table_name="orders")
    op.drop_column("orders", "idempotency_key")
