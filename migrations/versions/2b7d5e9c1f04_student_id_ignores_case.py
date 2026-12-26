"""index for signing in without looking at capital letters

Not unique: two older accounts may differ only in that, and both keep working.

Revision ID: 2b7d5e9c1f04
Revises: f21919dab60b
Create Date: 2026-12-26 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "2b7d5e9c1f04"
down_revision: str | Sequence[str] | None = "f21919dab60b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index(
        "ix_users_student_id_lower", "users", [sa.text("lower(student_id)")]
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_users_student_id_lower", table_name="users")
