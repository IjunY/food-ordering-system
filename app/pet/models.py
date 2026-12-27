"""The panda a student raises by eating.

Every dish a student picks up leaves food for the panda (service.py has the rules).
It grows from newborn to grown-up over one semester; then it moves to the student's
garden and a new one can start.
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, func, text
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.menu.food import FoodKind


class Pet(Base):
    __tablename__ = "pets"
    __table_args__ = (
        # One growing panda per account; the ones in the garden (finished_at set) do
        # not count
        Index(
            "uq_pets_user_id_growing",
            "user_id",
            unique=True,
            postgresql_where=text("finished_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(20))
    # The weeks of its semester count from here
    adopted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    # Portions eaten so far, by kind. What is still in the food bag is not stored: it
    # is everything the student's orders gave minus what their pandas ate.
    ate_rice: Mapped[int] = mapped_column(default=0, server_default="0")
    ate_noodle: Mapped[int] = mapped_column(default=0, server_default="0")
    ate_tea: Mapped[int] = mapped_column(default=0, server_default="0")
    # What it grew into: the kind it had eaten most when it became an adult
    form: Mapped[FoodKind | None] = mapped_column(
        SAEnum(FoodKind, native_enum=False), default=None
    )
    # When it moved to the garden; None while it is being raised
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )
