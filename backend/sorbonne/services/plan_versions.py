"""A semester plan's versions: its plan and its Groups & CRNs, kept together at one moment.

Asked for by Christian on 18 Dec 2026. A version is named by whoever saves it ("Sent to the TT
team, 18 Dec"), or kept automatically: before the day's first change to the plan or its Groups &
CRNs, and before a big change (see `plan_version_keep`). It is viewed on the calendar, read-only,
and exported; nothing is ever put back from one, and two are never compared (not asked for).

A version holds the plan's own rows and the semester's Groups & CRNs rows as they were (migration
0110, `plan_version_state`). Viewing one brings its classes in line with its own Groups & CRNs by
the plan's own rule (`follow_plan`) and draws it with the plan's own drawing (`drawn`), so it shows
the calendar exactly as the plan would have shown it then: the classes, CRNs, teachers and hours
Groups & CRNs had. Its Groups & CRNs are also given as the cards read them, for the timetabling
brief and workbook of that moment.

Who: anybody who edits the plan saves and views one. A named version is deleted by whoever saved it
or a platform administrator; an automatic one goes by itself after 30 days.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine

from sorbonne.services.coordinator_directory import name_for
from sorbonne.services.semester_plans import (
    LONGEST,
    InvalidPlan,
    PlanNotFound,
    classes_from_groups,
    drawn,
    follow_plan,
    followed_rows,
    term_of,
)
from sorbonne.services.student_database import StudentDatabase

#: How long an automatic version is kept, as the database lets it go (migration 0110).
KEPT_DAYS = 30


class VersionNotFound(LookupError):
    pass


class NotYours(PermissionError):
    """A named version somebody else saved, asked to be deleted by somebody who is not an administrator."""


def _words(value: object) -> str:
    return " ".join(str(value or "").split())


def _state(raw: object) -> dict[str, Any]:
    return raw if isinstance(raw, dict) else json.loads(str(raw or "{}"))


def plan_of(state: dict[str, Any], at: str = "") -> dict[str, Any]:
    """The plan a version holds, as the Semester plan page draws it.

    Its classes are brought in line with the Groups & CRNs it holds, as the live plan's are each
    time it is opened, then drawn as the live plan is drawn.
    """
    term = term_of(state["term"])
    code = term["termCode"]
    wanted = classes_from_groups(
        state.get("scopes") or [],
        state.get("courses") or [],
        state.get("groups") or [],
        state.get("majors") or [],
        state.get("cells") or [],
        state.get("teachers") or {},
    )
    # Hours are kept as a real number, 50.0, as the live plan reads them; JSON gives back 50.
    rows = [
        {**row, "hours": None if row.get("hours") is None else float(row["hours"])}
        for row in state.get("sections") or []
    ]
    series = state.get("series") or []
    placed = {row["section_id"] for row in series}
    # A class only this version has: an id of its own, the same each time it is viewed.
    def own_id(item: dict[str, Any]) -> str:
        return str(uuid.uuid5(uuid.NAMESPACE_URL, "|".join(item["cells"])))

    steps = follow_plan(code, wanted, rows, placed, at, new_id=own_id)
    on_groups = {item["crn"] for item in wanted if item["crn"]}
    return drawn(term, followed_rows(rows, steps), series, state.get("moves") or [], on_groups)


def catalogues_of(state: dict[str, Any]) -> list[dict[str, Any]]:
    """The Groups & CRNs a version holds, a cohort at a time, as the cards page reads every cohort's.

    What the timetabling brief and workbook are built from; the semester's sets only.
    """
    scopes = state.get("scopes") or []
    courses = state.get("courses") or []
    groups = state.get("groups") or []
    majors = state.get("majors") or []
    cells = state.get("cells") or []
    catalogues = []
    for cohort in state.get("cohorts") or []:
        mine = [scope for scope in scopes if scope["cohort_id"] == cohort["id"]]
        ids = {scope["id"] for scope in mine}
        group_ids = {group["id"] for group in groups if group["scope_id"] in ids}
        catalogues.append(
            {
                "cohort": {"id": cohort["id"], "name": cohort["name"], "term": cohort.get("term") or ""},
                **StudentDatabase._catalogue_of(  # noqa: SLF001 - the cards' own assembly, over a version's rows
                    mine,
                    [row for row in courses if row["scope_id"] in ids],
                    [row for row in groups if row["scope_id"] in ids],
                    [row for row in majors if row["group_id"] in group_ids],
                    [row for row in cells if row["group_id"] in group_ids],
                    {key: int(value) for key, value in (state.get("placedBySubRow") or {}).items()},
                    {key: int(value) for key, value in (state.get("exempt") or {}).items()},
                    {key: int(value) for key, value in (state.get("placed") or {}).items()},
                ),
            }
        )
    return catalogues


def _iso(value: object) -> str:
    return value.isoformat() if isinstance(value, datetime) else str(value or "")


class PlanVersions:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def _entry(self, row: Any, names: dict[str, str], *, viewer: str, admin: bool) -> dict[str, Any]:
        created = row["created_at"]
        automatic = row["kind"] == "automatic"
        by = row["created_by"] or ""
        return {
            "id": row["id"],
            "kind": row["kind"],
            "name": row["name"],
            # A big change's, in words: "Before set TD of FYS was deleted"; "" for the day's own.
            "why": row["why"],
            # The day's version: the Abu Dhabi day whose first change it was kept before.
            "day": row["day"],
            "createdAt": _iso(created),
            "createdBy": names.get(by, by),
            # The classes on its calendar: how a version from before a deletion is found at a glance.
            "placed": row["placed"],
            # When an automatic one goes by itself.
            "expiresAt": (
                _iso(created + timedelta(days=KEPT_DAYS)) if automatic and isinstance(created, datetime) else ""
            ),
            "canDelete": not automatic and (admin or (bool(viewer) and viewer == by)),
        }

    def _check_plan(self, connection: Any, term_code: str) -> None:
        held = connection.execute(text("SELECT 1 FROM plan_terms WHERE term_code = :term"), {"term": term_code})
        if not held.first():
            raise PlanNotFound(term_code)

    def versions(self, term_code: str, *, viewer: str = "", admin: bool = False) -> list[dict[str, Any]]:
        """The semester's versions, the latest first; automatic ones older than 30 days are let go."""
        with self.engine.begin() as connection:
            self._check_plan(connection, term_code)
            connection.execute(
                text("""DELETE FROM plan_versions WHERE term_code = :term AND kind = 'automatic'
                        AND created_at < now() - make_interval(days => :days)"""),
                {"term": term_code, "days": KEPT_DAYS},
            )
            # How many classes each holds, worked out once for those kept by the database itself.
            for version_id, state in connection.execute(
                text("SELECT id, state FROM plan_versions WHERE term_code = :term AND placed IS NULL"),
                {"term": term_code},
            ).all():
                connection.execute(
                    text("UPDATE plan_versions SET placed = :placed WHERE id = :id"),
                    {"id": version_id, "placed": len(plan_of(_state(state))["classes"])},
                )
            rows = connection.execute(
                text("""SELECT id, kind, name, why, day, created_at, created_by, placed FROM plan_versions
                        WHERE term_code = :term ORDER BY created_at DESC, id DESC"""),
                {"term": term_code},
            ).mappings().all()
        names = {row["created_by"]: name_for(row["created_by"]) for row in rows if row["created_by"]}
        return [self._entry(row, names, viewer=viewer, admin=admin) for row in rows]

    def save(self, term_code: str, name: str, *, actor: str = "", admin: bool = False) -> dict[str, Any]:
        """Keep the semester's plan and Groups & CRNs as they are now, under a name."""
        words = _words(name)
        if not words:
            raise InvalidPlan("A version needs a name, such as “Sent to the TT team, 18 Dec”.")
        if len(words) > LONGEST:
            raise InvalidPlan(f"Keep a version's name under {LONGEST} characters.")
        with self.engine.begin() as connection:
            self._check_plan(connection, term_code)
            made = connection.execute(
                text("SELECT plan_version_keep(:term, 'named', :name, '', :by, '')"),
                {"term": term_code, "name": words, "by": actor},
            ).scalar()
            if not made:
                raise PlanNotFound(term_code)
            state = connection.execute(text("SELECT state FROM plan_versions WHERE id = :id"), {"id": made}).scalar()
            connection.execute(
                text("UPDATE plan_versions SET placed = :placed WHERE id = :id"),
                {"id": made, "placed": len(plan_of(_state(state))["classes"])},
            )
        return next(entry for entry in self.versions(term_code, viewer=actor, admin=admin) if entry["id"] == made)

    def version(self, term_code: str, version_id: str, *, viewer: str = "", admin: bool = False) -> dict[str, Any]:
        """A version as the Semester plan page reads a plan, with what it is and its Groups & CRNs' cards."""
        with self.engine.connect() as connection:
            row = connection.execute(
                text("""SELECT id, kind, name, why, day, created_at, created_by, placed, state FROM plan_versions
                        WHERE id = :id AND term_code = :term"""),
                {"id": version_id, "term": term_code},
            ).mappings().first()
        if row is None:
            raise VersionNotFound(version_id)
        state = _state(row["state"])
        names = {row["created_by"]: name_for(row["created_by"])} if row["created_by"] else {}
        return {
            **plan_of(state, _iso(row["created_at"])),
            "version": self._entry(row, names, viewer=viewer, admin=admin),
            "catalogues": catalogues_of(state),
        }

    def delete(self, term_code: str, version_id: str, *, actor: str = "", admin: bool = False) -> None:
        """A named version, by whoever saved it or an administrator. Automatic ones go by themselves."""
        with self.engine.begin() as connection:
            row = connection.execute(
                text("SELECT kind, created_by FROM plan_versions WHERE id = :id AND term_code = :term"),
                {"id": version_id, "term": term_code},
            ).first()
            if row is None:
                raise VersionNotFound(version_id)
            if row[0] == "automatic":
                raise InvalidPlan(f"A version kept automatically goes by itself after {KEPT_DAYS} days.")
            if not admin and (not actor or row[1] != actor):
                raise NotYours(version_id)
            connection.execute(text("DELETE FROM plan_versions WHERE id = :id"), {"id": version_id})
