"""menu item dietary tags

Revision ID: 22f6e69d7b7d
Revises: 9f884f46874f
Create Date: 2026-12-17 17:04:20.698493

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "22f6e69d7b7d"
down_revision: str | Sequence[str] | None = "9f884f46874f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # Vegetarian / vegan / spicy and allergens (app.menu.schemas.DIETARY_TAGS).
    # Existing dishes start with none marked.
    op.add_column(
        "menu_items",
        sa.Column(
            "dietary_tags", sa.JSON(), server_default=sa.text("'[]'"), nullable=False
        ),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("menu_items", "dietary_tags")
