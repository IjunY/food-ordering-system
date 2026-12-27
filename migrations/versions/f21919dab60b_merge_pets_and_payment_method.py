"""merge pets and payment method

Both were added on top of 8d2f6b1c4e07, on two branches. This joins them, so there is
one latest revision again; it changes nothing itself.

Revision ID: f21919dab60b
Revises: a4d9c6e2f7b8, c5e7a1d93f28
Create Date: 2026-12-25 18:43:28.010397

"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "f21919dab60b"
down_revision: str | Sequence[str] | None = ("a4d9c6e2f7b8", "c5e7a1d93f28")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""


def downgrade() -> None:
    """Downgrade schema."""
