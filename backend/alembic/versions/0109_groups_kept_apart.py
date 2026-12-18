"""A group may be kept from ever meeting at the same time as other groups.

Foundation Year's Mathematics Readiness group 4 must never be at the same hour as TD 3, though
its students are tied to no TD group, so "Goes with" — which drives who is placed where — is the
wrong tool (user, 18 Dec 2026: "Not at the same time as", asked through the TT-Probing session).

    scope_groups.not_with  the groups this one must never meet at the same time as, any set of the
                           semester, as a JSON list of ids; "[]" for none. Kept on both groups: a
                           group added to one's list has the other added to its own.

It places nobody and moves nobody. The Semester plan counts a class of one at the same time as a
class of the other — or of a group nested under it, which holds its students — as a clash, and
the timetabler's workbook says it among the constraints. Additive: every group keeps none.

Revision ID: 0109
Revises: 0108
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0109"
down_revision = "0108"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scope_groups", sa.Column("not_with", sa.Text(), nullable=False, server_default="[]"))


def downgrade() -> None:
    op.drop_column("scope_groups", "not_with")
