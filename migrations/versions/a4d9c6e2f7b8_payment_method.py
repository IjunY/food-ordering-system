"""payments remember how they were paid (LINE Pay, credit card, Apple Pay or mock)

A refund has to go to the provider that took the money, and there can now be
more than one.

Revision ID: a4d9c6e2f7b8
Revises: 8d2f6b1c4e07
Create Date: 2026-12-25 18:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a4d9c6e2f7b8"
down_revision: str | Sequence[str] | None = "8d2f6b1c4e07"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("payments", sa.Column("method", sa.String(length=11), nullable=True))
    # Until now only LINE Pay gave payments a provider_ref; the mock page never did
    op.execute(
        "UPDATE payments SET method = "
        "CASE WHEN provider_ref IS NULL THEN 'MOCK' ELSE 'LINE_PAY' END"
    )
    op.alter_column("payments", "method", nullable=False)


def downgrade() -> None:
    """Downgrade schema."""
    ecpay = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM payments "
                "WHERE method IN ('CREDIT_CARD', 'APPLE_PAY')"
            )
        )
        .scalar_one()
    )
    if ecpay:
        raise RuntimeError(
            f"{ecpay} payment(s) were made through ECPay, which the older code would "
            "take for LINE Pay. Keep this revision, or deal with those payments first."
        )
    op.drop_column("payments", "method")
