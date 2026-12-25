"""pets

Revision ID: c5e7a1d93f28
Revises: 8d2f6b1c4e07
Create Date: 2026-12-25 17:50:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c5e7a1d93f28"
down_revision: str | Sequence[str] | None = "8d2f6b1c4e07"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # The pandas students raise (app/pet). The food bag has no table: it is worked out
    # from the orders that were picked up
    op.create_table(
        "pets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=20), nullable=False),
        sa.Column(
            "adopted_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("ate_rice", sa.Integer(), server_default="0", nullable=False),
        sa.Column("ate_noodle", sa.Integer(), server_default="0", nullable=False),
        sa.Column("ate_tea", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "form",
            sa.Enum("RICE", "NOODLE", "TEA", name="foodkind", native_enum=False),
            nullable=True,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_pets_user_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pets")),
    )
    op.create_index(op.f("ix_pets_user_id"), "pets", ["user_id"], unique=False)
    op.create_index(
        "uq_pets_user_id_growing",
        "pets",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("finished_at IS NULL"),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("uq_pets_user_id_growing", table_name="pets")
    op.drop_index(op.f("ix_pets_user_id"), table_name="pets")
    op.drop_table("pets")
