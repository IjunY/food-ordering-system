"""index the order columns the busy screens filter on

Revision ID: 9f884f46874f
Revises: b9e2d4f6a813
Create Date: 2026-12-15 10:10:48.961796

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9f884f46874f"
down_revision: str | Sequence[str] | None = "b9e2d4f6a813"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # Every order shown loads its items by order_id (Postgres does not index foreign
    # keys by itself, so each load read the whole order_items table)
    op.create_index(
        op.f("ix_order_items_order_id"), "order_items", ["order_id"], unique=False
    )
    # A vendor's order board, newest first, one page at a time
    op.create_index(
        "ix_orders_vendor_id_created_at",
        "orders",
        ["vendor_id", "created_at", "id"],
        unique=False,
    )
    # The home page's "orders waiting" count per vendor
    op.create_index(
        "ix_orders_vendor_id_status", "orders", ["vendor_id", "status"], unique=False
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_orders_vendor_id_status", table_name="orders")
    op.drop_index("ix_orders_vendor_id_created_at", table_name="orders")
    op.drop_index(op.f("ix_order_items_order_id"), table_name="order_items")
