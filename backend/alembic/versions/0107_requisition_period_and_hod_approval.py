"""A semester's requisition period, and the Head of Department's approval of a requisition.

Part-time teachers' requisitions are drafted from Groups & CRNs a semester at a time (user,
16 Dec 2026). Their contract dates are the semester's own, set once in Semester settings:

    plan_terms.requisition_from / requisition_to   ISO days; "" until somebody sets them.

The Head of Department marks a requisition approved. The mark never blocks an export; a
change to its courses, hours or contract dates takes it away:

    teacher_requisitions.approved_at        when it was approved; "" while it is not
    teacher_requisitions.approved_by        who approved it
    teacher_requisitions.approval_lapsed_at when a change took an approval away; "" otherwise

What the planning cannot say about a language class, stored where it belongs (16 Dec 2026):

    scope_groups.level  a shared (All cohorts) group's level in the form's words — "Foundation
                        Year", "L1"; "" until set. A cohort's own groups take its year.

Additive: every existing requisition reads as not approved, every semester as having no
requisition period, every group as having no level.

Revision ID: 0107
Revises: 0106
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0107"
down_revision = "0106"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("plan_terms", sa.Column("requisition_from", sa.Text(), nullable=False, server_default=""))
    op.add_column("plan_terms", sa.Column("requisition_to", sa.Text(), nullable=False, server_default=""))
    op.add_column("teacher_requisitions", sa.Column("approved_at", sa.Text(), nullable=False, server_default=""))
    op.add_column("teacher_requisitions", sa.Column("approved_by", sa.Text(), nullable=False, server_default=""))
    op.add_column(
        "teacher_requisitions", sa.Column("approval_lapsed_at", sa.Text(), nullable=False, server_default="")
    )
    op.add_column("scope_groups", sa.Column("level", sa.Text(), nullable=False, server_default=""))


def downgrade() -> None:
    op.drop_column("scope_groups", "level")
    op.drop_column("teacher_requisitions", "approval_lapsed_at")
    op.drop_column("teacher_requisitions", "approved_by")
    op.drop_column("teacher_requisitions", "approved_at")
    op.drop_column("plan_terms", "requisition_to")
    op.drop_column("plan_terms", "requisition_from")
