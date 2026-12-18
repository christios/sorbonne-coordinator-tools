"""A course or a section may be marked as needing no slot on the Semester plan.

An internship, a project, a thesis, a course taught online or off-site: a real CRN, with its
teacher, its hours and its students, that is never put on the timetable (user, 18 Dec 2026:
"What to do if i have a CRN that does not need to be placed in semester plan", then "Both": on
the course for its set, and on a row, which may differ from its course).

    scope_courses.timetabled  "no" when the course needs no slot for this set; "" when it does
    group_crns.timetabled     a section's own word: "yes" or "no"; "" follows its course
    plan_sections.untimed     the class the plan reads from them needs no slot: it is not among
                              the classes still to place, and its row's pill says so

Everything else stays as it is — the CRN, the teacher, the hours teaching loads count, who sits
in it, what the registration check expects. Additive: every course and section reads as
timetabled, as before.

Revision ID: 0108
Revises: 0107
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0108"
down_revision = "0107"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scope_courses", sa.Column("timetabled", sa.Text(), nullable=False, server_default=""))
    op.add_column("group_crns", sa.Column("timetabled", sa.Text(), nullable=False, server_default=""))
    op.add_column("plan_sections", sa.Column("untimed", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("plan_sections", "untimed")
    op.drop_column("group_crns", "timetabled")
    op.drop_column("scope_courses", "timetabled")
