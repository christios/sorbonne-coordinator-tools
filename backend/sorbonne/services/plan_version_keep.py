"""Keeping a semester plan's version before a big change (18 Dec 2026).

The day's version is the database's to keep (migration 0110), before the first change of the day
to the plan or its Groups & CRNs, whatever writes it. A big change keeps one too, at any hour: a
set, a group or a course deleted, a class taken off the plan, placed classes deleted, the
semester's settings saved. Those are kept here, in the transaction that makes the change, so the
version is the state just before it, and it says who and what.

Kept apart from the versions themselves so that the stores making those changes can ask for one
without depending on how a version is read.
"""

from __future__ import annotations

import logging

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError

log = logging.getLogger(__name__)

#: A run of deletions by one person keeps one version, the state before the first of them: Lama
#: taking a set apart group by group is one rebuild, not twelve versions of it.
BURST_MINUTES = 10


def plan_code(semester_id: object) -> str:
    """The plan a semester is, "262720" for "plan:262720"; "" for a Student Hub semester."""
    semester = str(semester_id or "")
    return semester[5:] if semester.startswith("plan:") else ""


def keep_before(connection: Connection, term_code: str, why: str, actor: str) -> str | None:
    """Keep the semester's plan and Groups & CRNs as they are now, before a big change; the id kept, or None.

    Not kept when the semester is not a plan, when nothing has changed since its last version, or
    when the same person kept one before a big change in the last ten minutes. Never in the way of
    the change: a version that cannot be kept is said in the log and the change goes ahead.
    """
    if not term_code:
        return None
    try:
        with connection.begin_nested():
            recent = connection.execute(
                text("""SELECT 1 FROM plan_versions
                        WHERE term_code = :code AND kind = 'automatic' AND day = '' AND created_by = :by
                          AND created_at > now() - make_interval(mins => :minutes)"""),
                {"code": term_code, "by": actor, "minutes": BURST_MINUTES},
            ).first()
            if recent:
                return None
            return connection.execute(
                text("SELECT plan_version_keep(:code, 'automatic', '', :why, :by, '')"),
                {"code": term_code, "why": why[:300], "by": actor},
            ).scalar()
    except SQLAlchemyError:
        log.warning("The version of plan %s before a change was not kept", term_code, exc_info=True)
        return None


def keep_before_semester(connection: Connection, semester_id: object, why: str, actor: str) -> str | None:
    """`keep_before`, for a change filed under a semester's id ("plan:262720")."""
    return keep_before(connection, plan_code(semester_id), why, actor)
