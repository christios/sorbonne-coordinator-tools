"""The pages of Students and Timetables each role sees.

A person given Students and Timetables is a member, a Head of Department, a Head of
Programme, or an admin of it (9 Dec 2026). An admin sees every page. Which pages the other
three see is an administrator's to choose in Settings → Roles:

    role_pages   one row per role whose pages were chosen: a JSON list of page ids.
                 No row: every page, including the ones added later.

A Head of Programme starts with the Semester plan alone; a member and a Head of Department
with every page.

Revision ID: 0106
Revises: 0105
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0106"
down_revision = "0105"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "role_pages",
        sa.Column("role", sa.Text(), primary_key=True),
        sa.Column("pages", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("updated_at", sa.Text(), nullable=False, server_default=""),
        sa.Column("updated_by", sa.Text(), nullable=False, server_default=""),
    )
    op.execute("""INSERT INTO role_pages (role, pages) VALUES ('hop', '["plan"]')""")


def downgrade() -> None:
    op.drop_table("role_pages")
