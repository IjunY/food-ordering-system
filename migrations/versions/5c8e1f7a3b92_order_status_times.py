"""orders record when they were accepted, ready and picked up

Revision ID: 5c8e1f7a3b92
Revises: 22f6e69d7b7d
Create Date: 2026-12-24 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5c8e1f7a3b92"
down_revision: str | Sequence[str] | None = "22f6e69d7b7d"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ("accepted_at", "ready_at", "picked_up_at")


def upgrade() -> None:
    """Upgrade schema."""
    # Existing orders keep NULL: when they changed status was never recorded
    for name in _COLUMNS:
        op.add_column(
            "orders", sa.Column(name, sa.DateTime(timezone=True), nullable=True)
        )


def downgrade() -> None:
    """Downgrade schema."""
    for name in reversed(_COLUMNS):
        op.drop_column("orders", name)
