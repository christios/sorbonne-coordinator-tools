"""A full-timer's own yearly service, where it is not the rules'.

The rules give every full-timer the same yearly service, 192 hours, and their teaching owed
is that less their reductions. Not everybody owes the same (9 Dec 2026): the Head of
Department sets a teacher's own figure for the year on Hour reductions, and the rules' stays
the default for everybody else.

    hour_reduction_years.service   the teacher's own yearly service that year, in hours;
                                   null: the rules' figure.

Revision ID: 0105
Revises: 0104
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0105"
down_revision = "0104"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("hour_reduction_years", sa.Column("service", sa.Numeric(), nullable=True))


def downgrade() -> None:
    op.drop_column("hour_reduction_years", "service")
