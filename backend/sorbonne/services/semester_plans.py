"""A semester planned by the department before the registrar books it.

A plan is a list of classes to place and, for each, the series it has been placed as: a
weekday, an hour, a room, and the teaching weeks it meets in. The classes are not the plan's
own: they are what Groups & CRNs says the semester has — every group of a set, for each
course the set carries — read afresh whenever the plan is opened (see `classes_from_groups`).
Groups & CRNs decides what is taught to whom; the plan decides when and where.

A series is how a coordinator thinks — "Tuesdays 8:30 to 10:00, weeks 1 to 12" — and a
week of it changed on its own is a move, kept against that week. The dated classes
are worked out from the two and the semester's calendar, never stored: move Week 1, add a
break, and every class follows, the way the rest of the timetable already counts weeks.

Changing a class of a series asks what the change is for, as a calendar does:

    one        this week only — kept as a move; moving it back where the series is undoes it
    following  this week and every one after — the series is cut in two at this week
    all        the whole series — weeks moved on their own are put back in line with it

Every change bumps the series' revision, and every change names the revision it was made
against: two coordinators moving the same class find out, rather than one quietly undoing
the other.
"""

from __future__ import annotations

import json
import re
import unicodedata
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

from sorbonne.services.coordinator_directory import name_for
from sorbonne.services.plan_version_keep import keep_before
from sorbonne.services.section_teacher import written_name

LONGEST = 160
MOST_WEEKS = 30
MOST_HOURS = 500
MONDAY, SUNDAY = 1, 7
SCOPES = ("one", "following", "all")
# What a single class can differ from its series by. The weeks and the note are the series'.
OWN = ("weekday", "startsAt", "endsAt", "room", "teacherName")
# What a class takes from Groups & CRNs each time the plan is opened: the plain fields, and
# the ones kept as JSON.
_FOLLOWED = (
    "crn", "course_code", "title", "component", "group_label", "teacher_name", "teacher_id", "hours", "hours_said",
    "duration", "comments", "position", "untimed",
)
_JSON = ("programmes", "cells", "places")
_TIME = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_SHORT_TIME = re.compile(r"^\d:[0-5]\d$")
_TERM = re.compile(r"^\d{6}$")


def semester_of(term_code: str) -> str:
    """The id a plan goes by as a semester of the app: "plan:262720".

    The Student Hub is out of use (5 November 2026), and a Hub semester could only be made
    from the registrar's export anyway — which is what does not exist while a semester is
    being planned. So a plan is a semester in its own right: its cohorts' sets, the planning
    cards, the Semester Timetable all find it under this id, as they find a Hub semester
    under its own. Prefixed so it can never be mistaken for one of those.
    """
    return f"plan:{term_code}"


def _as_semester(connection: Connection, term: dict[str, Any], actor: str) -> None:
    """The plan's link to its portal term and its teaching weeks, where the rest of the app reads a semester's.

    Written beside the plan, not instead of it: `term_links` is what lets a cohort's sets be
    added to the semester and checked against the registrar, and `term_weeks` is what every
    calendar counts "Week 5" from. The plan's own settings stay the one place they are set.
    """
    semester = semester_of(term["termCode"])
    connection.execute(
        text("""INSERT INTO term_links (term_id, portal_term_code) VALUES (:t, :c)
                ON CONFLICT (term_id) DO UPDATE SET portal_term_code = excluded.portal_term_code"""),
        {"t": semester, "c": term["termCode"]},
    )
    if not term["weekOne"]:
        connection.execute(text("DELETE FROM term_weeks WHERE term_id = :t"), {"t": semester})
        return
    connection.execute(
        text("""INSERT INTO term_weeks (term_id, week_one, without, updated_at, updated_by)
                VALUES (:t, :week_one, :without, :at, :by)
                ON CONFLICT (term_id) DO UPDATE SET week_one = excluded.week_one, without = excluded.without,
                    updated_at = excluded.updated_at, updated_by = excluded.updated_by"""),
        {"t": semester, "week_one": term["weekOne"], "without": json.dumps(term["without"]), "at": _now(), "by": actor},
    )


class InvalidPlan(ValueError):
    """Something a plan cannot hold, said in words."""


class PlanNotFound(LookupError):
    pass


class PlanConflict(Exception):
    """Somebody changed the class since it was opened."""

    def __init__(self, by: str, at: str) -> None:
        super().__init__(by)
        self.by = by
        self.at = at


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _words(value: object) -> str:
    return " ".join(str(value or "").split())


def _loose(name: object) -> str:
    """A name as people spell it either way: "Safaa El Sayed" and "Safaa Elsayed" are one."""
    bare = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", bare.lower())


def _record_of(named: str, teachers: dict[str, str]) -> str:
    """The Active teachers record of a teacher written on a section that has none chosen, or "":
    the one Active teacher who goes by that name, when exactly one does."""
    found = [teacher_id for teacher_id, name in teachers.items() if name and _loose(name) == _loose(named)]
    return found[0] if len(found) == 1 else ""


def _short(value: object, label: str) -> str:
    words = _words(value)
    if len(words) > LONGEST:
        raise InvalidPlan(f"Keep the {label} under {LONGEST} characters.")
    return words


def _time(value: object, label: str) -> str:
    raw = str(value or "").strip()
    if _SHORT_TIME.match(raw):
        raw = f"0{raw}"
    if not _TIME.match(raw):
        raise InvalidPlan(f"The {label} is not a time: write it as 08:30.")
    return raw


def _weekday(value: object) -> int:
    try:
        day = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError) as exc:
        raise InvalidPlan("A class needs a day of the week.") from exc
    if not MONDAY <= day <= SUNDAY:
        raise InvalidPlan("A class needs a day of the week.")
    return day


def _monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _requisition_period(given_from: Any, given_to: Any) -> tuple[str, str] | None:
    """The semester's requisition period as saved: both days, or neither.

    None when the page saving the settings says nothing of it, so the period there is stays.
    """
    if given_from is None and given_to is None:
        return None
    start = str(given_from or "").strip()
    end = str(given_to or "").strip()
    if not start and not end:
        return ("", "")
    if not start or not end:
        raise InvalidPlan("A requisition period needs both its first and its last day.")
    first = _iso_day(start, "The requisition period's first day")
    last = _iso_day(end, "The requisition period's last day")
    if last < first:
        raise InvalidPlan("The requisition period ends before it starts.")
    return (first.isoformat(), last.isoformat())


def _iso_day(value: object, label: str) -> date:
    raw = str(value or "").strip()
    try:
        return date.fromisoformat(raw)
    except ValueError as exc:
        raise InvalidPlan(f"{label} {raw!r} is not a date. Write it as 2027-01-11.") from exc


def teaching_mondays(week_one: str, without: list[str], count: int) -> dict[int, date]:
    """`teaching week -> its Monday`, stepping over the weeks without classes.

    The same count as the timetable's (`weekStartOf` in the frontend): Week 1 is the week
    `week_one` falls in, and a week without classes takes no number.
    """
    if not week_one:
        return {}
    skipped = set(without)
    monday = _monday(date.fromisoformat(week_one))
    mondays: dict[int, date] = {}
    week = 0
    for _ in range(400):
        if len(mondays) >= max(count, MOST_WEEKS):
            break
        if monday.isoformat() not in skipped:
            week += 1
            mondays[week] = monday
        monday += timedelta(weeks=1)
    return mondays


def _series(row: Any, moves: list[Any], names: dict[str, str]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "sectionId": row["section_id"],
        "weekday": row["weekday"],
        "startsAt": row["starts_at"],
        "endsAt": row["ends_at"],
        "room": row["room"],
        "teacherName": row["teacher_name"],
        "weeks": json.loads(row["weeks"] or "[]"),
        "note": row["note"],
        "revision": row["revision"],
        "moves": [
            {
                "week": move["week"],
                "weekday": move["weekday"],
                "startsAt": move["starts_at"],
                "endsAt": move["ends_at"],
                "room": move["room"],
                "teacherName": move["teacher_name"],
            }
            for move in sorted(moves, key=lambda move: move["week"])
        ],
        "createdAt": row["created_at"],
        "createdBy": names.get(row["created_by"], row["created_by"]),
        "updatedAt": row["updated_at"],
        "updatedBy": names.get(row["updated_by"], row["updated_by"]),
    }


def _section(row: Any, names: dict[str, str]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "crn": row["crn"],
        "parentCrn": row["parent_crn"],
        "courseCode": row["course_code"],
        "title": row["title"],
        "ue": row["ue"],
        "component": row["component"],
        "programmes": json.loads(row["programmes"] or "[]"),
        "groupLabel": row["group_label"],
        "teacherName": row["teacher_name"],
        # Their Active teachers record, when the class names one: what their wishes are filed by.
        "teacherId": row["teacher_id"],
        "hours": row["hours"],
        "hoursSaid": row["hours_said"],
        "duration": row["duration"],
        "places": json.loads(row["places"] or "[]"),
        # The Groups & CRNs cells it is, "group|course|sub-row|part": how each row there finds
        # its class here (17 Dec 2026).
        "cells": json.loads(row["cells"] or "[]"),
        # Placed on the calendar, and no longer on Groups & CRNs: it waits to be taken off.
        "gone": bool(row["gone_at"]),
        # An internship, a project, a course taught online: no slot to find for it (18 Dec 2026).
        "untimed": bool(row["untimed"]),
        "comments": row["comments"],
        "position": row["position"],
        "updatedAt": row["updated_at"],
        "updatedBy": names.get(row["updated_by"], row["updated_by"]),
    }


def _untimed(cell: Any | None, course: Any) -> bool:
    """Whether a class needs no slot on the plan: its section's own "yes" or "no", else its course's
    "no" (user, 18 Dec 2026: on the course for its set, and on a row, which may differ)."""
    own = str((cell or {}).get("timetabled") or "").strip().lower()
    if own in ("yes", "no"):
        return own == "no"
    return str(course.get("timetabled") or "").strip().lower() == "no"


def _number(value: object) -> float | None:
    """ "21.5" as 21.5; anything that is not one number, as nothing."""
    try:
        number = float(str(value or "").strip())
    except ValueError:
        return None
    return number if 0 <= number <= MOST_HOURS else None


def classes_from_groups(  # noqa: PLR0913 - one argument per table Groups & CRNs is kept in
    scopes: list[Any],
    courses: list[Any],
    groups: list[Any],
    majors: list[Any],
    cells: list[Any],
    teachers: dict[str, str],
) -> list[dict[str, Any]]:
    """The classes Groups & CRNs says a semester has, in the order it lists them.

    A class is a group of a set taught one of the set's courses: TD 2 of Foundation Year's
    tutorials taught MATH-006. It is a class from the moment the group and the course exist,
    before anybody has a CRN for it, because that is when it can be planned. Left out are a
    course every sub-row of a group is "not taught", and a part marked retired.

    A sub-row with a CRN of its own for a course is a class of its own, for that sub-row's
    students; a section handed over at mid-semester is a class per half, each with its CRN
    and its teacher. One CRN is one class however many groups carry it — a lecture shared
    by two cohorts is one room at one hour — and it lists every place it is taught to.

    Each class names its cells, which is how it is found again next time even after its
    CRN changes, and its places, which is how the calendar tells which classes may share
    students: the cohort, the set (and the set it is nested in), the group and its parents.
    """
    # The cohorts of students: All cohorts holds the shared sets and nobody of its own, so it
    # is not one of them — unless it is all the semester has yet.
    cohorts_of_semester = sorted({scope["cohort_name"] for scope in scopes if not scope["open_to_all"]}) or sorted(
        {scope["cohort_name"] for scope in scopes}
    )
    by_scope: dict[str, list[Any]] = {}
    for course in courses:
        by_scope.setdefault(course["scope_id"], []).append(course)
    groups_of: dict[str, list[Any]] = {}
    for group in groups:
        groups_of.setdefault(group["scope_id"], []).append(group)
    majors_of: dict[str, list[Any]] = {}
    for major in majors:
        majors_of.setdefault(major["group_id"], []).append(major)
    held: dict[tuple[str, str, str], list[Any]] = {}
    for cell in cells:
        held.setdefault((cell["group_id"], cell["course_id"], cell["major_id"] or ""), []).append(cell)

    group_by_id = {group["id"]: group for group in groups}
    scope_by_id = {scope["id"]: scope for scope in scopes}

    def reach(group: Any, everyone: list[str], depth: int = 0) -> list[str]:
        """Whose majors a group with no sub-rows of its own holds: those of the groups its nested set
        goes with (FYS TP inside physics' TD-P 1 is physics'), else the cohort's (16 Dec 2026). Only
        while its set is linked: an unlinked set's groups keep what they went with, which no longer
        says anything — FYS TD-RDNS 4 read as physics' alone once unlinked (18 Dec 2026)."""
        parents = _linked_parents(group, scope_by_id)
        if not parents or depth > 5:  # noqa: PLR2004 - sets nested five deep: none exist
            return everyone
        held: set[str] = set()
        for parent_id in parents:
            parent = group_by_id.get(parent_id)
            if parent is None:
                return everyone
            own = [str(major["program"]) for major in majors_of.get(parent_id, [])]
            held.update(own or reach(parent, everyone, depth + 1))
        return sorted(held)

    found: list[dict[str, Any]] = []
    by_crn: dict[str, dict[str, Any]] = {}

    def add(item: dict[str, Any]) -> None:
        same = by_crn.get(item["crn"]) if item["crn"] else None
        if same is None:
            item["position"] = len(found)
            found.append(item)
            if item["crn"]:
                by_crn[item["crn"]] = item
            return
        same["cells"] += item["cells"]
        same["places"] += item["places"]
        same["programmes"] = sorted({*same["programmes"], *item["programmes"]})

    for scope in scopes:
        siblings = groups_of.get(scope["id"], [])
        for group in siblings:
            subrows = majors_of.get(group["id"], [])
            for course in by_scope.get(scope["id"], []):
                own = {major["id"]: held.get((group["id"], course["id"], major["id"]), []) for major in subrows}
                # A sub-row with a CRN of its own for the course is taught it apart from the group.
                apart = [
                    major
                    for major in subrows
                    if any(cell["crn"] and not cell["not_taught"] for cell in own[major["id"]])
                ]
                with_group = [
                    major
                    for major in subrows
                    if major not in apart and not any(cell["not_taught"] for cell in own[major["id"]])
                ]
                # Whose majors each class is for: its sub-rows', or the cohort's for a group with none.
                everyone = [str(code) for code in _group_ids(scope["cohort_majors"])]
                shared = held.get((group["id"], course["id"], ""), [])
                taught = (
                    [(None, shared, [major["program"] for major in with_group] or reach(group, everyone))]
                    if with_group or not subrows
                    else []
                )
                taught += [(major, own[major["id"]], [major["program"]]) for major in apart]
                for major, parts, programs in taught:
                    live = [cell for cell in parts if not cell["retired"] and not cell["not_taught"]]
                    if parts and not live:
                        continue  # every part of it retired: no longer taught
                    for cell in sorted(live, key=lambda row: row["part"]) or [None]:
                        one = _class_of(scope, group, course, major, cell, teachers, len(siblings))
                        one["places"][0]["majors"] = programs
                        one["places"][0]["ancestors"] = _ancestors(group, group_by_id, scope_by_id)
                        # A set open to every cohort is every cohort's: the languages.
                        one["programmes"] = cohorts_of_semester if scope["open_to_all"] else [scope["cohort_name"]]
                        add(one)
    return found


def _linked_parents(group: Any, scope_by_id: dict[str, Any]) -> list[str]:
    """The groups a group goes with, while its set is linked: unlinking clears the set's link and
    leaves its groups' choices, which then say nothing (18 Dec 2026)."""
    scope = scope_by_id.get(group["scope_id"])
    if scope is None or not scope["parent_scope_id"]:
        return []
    return _group_ids(group["parent_group_ids"]) or [each for each in [group["parent_group_id"]] if each]


def _ancestors(group: Any, group_by_id: dict[str, Any], scope_by_id: dict[str, Any]) -> dict[str, list[str]]:
    """The groups a group goes with in every set its set is linked to, at any depth: Foundation
    Year's TD-RDNS 4 goes with TD 4, which goes with CM A, once TD is linked to CM (18 Dec 2026).
    How the plan tells which classes share students two links apart, not only one."""
    found: dict[str, list[str]] = {}
    seen = {group["id"]}
    waiting = [group]
    while waiting:
        at = waiting.pop()
        scope = scope_by_id.get(at["scope_id"])
        if scope is None or scope["kind"] != "nested" or not scope["parent_scope_id"]:
            continue
        parents = _group_ids(at["parent_group_ids"]) or [each for each in [at["parent_group_id"]] if each]
        for parent_id in parents:
            parent = group_by_id.get(parent_id)
            if parent is None or parent_id in seen or parent["scope_id"] != scope["parent_scope_id"]:
                continue
            seen.add(parent_id)
            found.setdefault(parent["scope_id"], []).append(parent_id)
            waiting.append(parent)
    return found


def _class_of(  # noqa: PLR0913 - the set, group, course, sub-row and cell a class is, and who teaches
    scope: Any, group: Any, course: Any, major: Any | None, cell: Any | None, teachers: dict[str, str], siblings: int
) -> dict[str, Any]:
    """One class: a group (or one sub-row of it) taught a course, by one part of its section."""
    asked = cell if cell is not None else course
    hours_said = str((cell or {}).get("hours") or course["hours"] or "").strip()
    # Who teaches it, by the one rule (section_teacher, 16 Dec 2026): the teacher chosen in
    # Groups & CRNs, else a written name that is not a placeholder, else the course's. The
    # written name used to win here, so the plan named — and checked clashes and preferences
    # against — a teacher Groups & CRNs had replaced.
    chosen = (cell or {}).get("teacher_id") or ""
    named = written_name((cell or {}).get("teacher"))
    if chosen in teachers:
        teacher, teacher_id = teachers[chosen], chosen
    elif named:
        teacher, teacher_id = named, _record_of(named, teachers)
    else:
        teacher, teacher_id = "", course["teacher_id"] or ""
    duration = str((cell or {}).get("duration") or course["duration"] or "").strip()
    major_id = major["id"] if major else ""
    label = f"{scope['code']} {group['label']}".strip()
    return {
        "crn": str((cell or {}).get("crn") or "").strip(),
        "course_code": str(course["code"] or "").upper(),
        "title": _words(course["name"]),
        "component": _words(course["component"]) or scope["code"],
        "group_label": f"{label} {major['program']}" if major else label,
        "teacher_name": teacher or teachers.get(course["teacher_id"] or "", ""),
        "teacher_id": teacher_id if teacher_id in teachers else "",
        "hours": _number(hours_said),
        "hours_said": hours_said,
        "duration": duration,
        "comments": str(asked["comments"] or "").strip()[:2000],
        # Needs no slot (0108, 18 Dec 2026): the section's own word, else its course's.
        "untimed": _untimed(cell, course),
        "cells": [f"{group['id']}|{course['id']}|{major_id}|{(cell or {}).get('part') or 1}"],
        "places": [
            {
                "cohortId": scope["cohort_id"],
                "cohort": scope["cohort_name"],
                "setId": scope["id"],
                "set": scope["code"],
                "parentSetId": scope["parent_scope_id"] or "",
                "openToAll": bool(scope["open_to_all"]),
                # A set of one group holds every student of the cohort placed in it.
                "onlyGroup": siblings == 1,
                "groupId": group["id"],
                "group": group["label"],
                "parentGroupIds": _group_ids(group["parent_group_ids"]) or [
                    group_id for group_id in [group["parent_group_id"]] if group_id
                ],
                "parallelWith": _group_ids(group["parallel_with"]),
                # Never at the same time as these groups, nor any nested under them (18 Dec 2026).
                "notWith": _group_ids(group.get("not_with") or "[]"),
                "majorId": major_id,
            }
        ],
    }


def follow_plan(  # noqa: PLR0913 - the semester, what Groups & CRNs has, what the plan has, what is placed, when
    term_code: str,
    wanted: list[dict[str, Any]],
    rows: list[Any],
    placed: set[str],
    at: str,
    new_id: Any = None,
) -> list[tuple[str, dict[str, Any]]]:
    """What bringing the plan's classes in line with Groups & CRNs comes to, as steps:

        ("insert", values)   a class Groups & CRNs has that the plan does not yet
        ("update", values)   a class found again, with what it now says
        ("gone", {id, at})   placed, and no longer on Groups & CRNs: kept, marked
        ("delete", {id})     never placed, and no longer there

    Worked out apart from doing it, so a version of the plan (18 Dec 2026) is brought in line with
    the Groups & CRNs kept beside it by the very same rule, in memory, as the live plan is in the
    database. See `PlanStore._follow_groups` for the rule.
    """
    make_id = new_id or (lambda _item: str(uuid.uuid4()))
    found = _found_again(wanted, rows)
    kept = {row["id"] for row in found.values()}
    steps: list[tuple[str, dict[str, Any]]] = []
    for index, item in enumerate(wanted):
        row = found.get(index)
        values = {
            **{key: item[key] for key in _FOLLOWED},
            "programmes": json.dumps(item["programmes"]),
            "cells": json.dumps(item["cells"]),
            "places": json.dumps(item["places"]),
            "term": term_code,
            "at": at,
        }
        if row is None:
            steps.append(("insert", {**values, "id": make_id(item)}))
            continue
        if not item["crn"] and row["crn"] and row["id"] in placed:
            # Placed as this CRN, and its cell has none now: kept until the CRN turns up again.
            values["crn"] = row["crn"]
        if row["gone_at"] or any(
            (json.loads(row[key] or "[]") if key in _JSON else row[key])
            != (json.loads(values[key]) if key in _JSON else values[key])
            for key in (*_FOLLOWED, *_JSON)
        ):
            steps.append(("update", {**values, "id": row["id"]}))
    for row in rows:
        if row["id"] in kept:
            continue
        if row["id"] in placed:
            if not row["gone_at"]:
                steps.append(("gone", {"id": row["id"], "at": at}))
        else:
            steps.append(("delete", {"id": row["id"]}))
    return steps


def followed_rows(rows: list[Any], steps: list[tuple[str, dict[str, Any]]]) -> list[dict[str, Any]]:
    """The plan's classes once `follow_plan`'s steps are taken, in memory: what a version draws."""
    held = {row["id"]: dict(row) for row in rows}
    for step, values in steps:
        if step == "delete":
            held.pop(values["id"], None)
        elif step == "gone":
            held[values["id"]]["gone_at"] = values["at"]
        else:
            fields = {key: values[key] for key in (*_FOLLOWED, *_JSON)}
            fields |= {"term_code": values["term"], "updated_at": values["at"], "gone_at": ""}
            if step == "insert":
                held[values["id"]] = {"id": values["id"], "parent_crn": "", "ue": "", "updated_by": "", **fields}
            else:
                held[values["id"]].update(fields)
    return sorted(held.values(), key=lambda row: (row["position"], row["course_code"], row["title"], row["id"]))


def _found_again(wanted: list[dict[str, Any]], rows: list[Any]) -> dict[int, Any]:
    """Which of the plan's classes each class of Groups & CRNs is, by its place in `wanted`.

    Every CRN first, wherever it now is, so none is taken by a class found by its cells before
    its turn: the class waiting empty in the group a CRN moved to never takes it from the placed
    one (16 Dec 2026). Then the rest by their cells."""
    by_crn = {row["crn"]: row for row in rows if row["crn"]}
    by_cell = {cell: row for row in rows for cell in json.loads(row["cells"] or "[]")}
    taken: set[str] = set()
    found: dict[int, Any] = {}
    for index, item in enumerate(wanted):
        row = by_crn.get(item["crn"]) if item["crn"] else None
        if row is not None and row["id"] not in taken:
            found[index] = row
            taken.add(row["id"])
    for index, item in enumerate(wanted):
        if index in found:
            continue
        free = (by_cell[cell] for cell in item["cells"] if cell in by_cell and by_cell[cell]["id"] not in taken)
        row = next(free, None)
        if row is not None:
            found[index] = row
            taken.add(row["id"])
    return found


def _group_ids(raw: object) -> list[str]:
    """A JSON list of group ids as Groups & CRNs keeps them; anything else, none."""
    try:
        ids = json.loads(raw or "[]") if isinstance(raw, str) else raw
    except ValueError:
        return []
    return [str(each) for each in ids if each] if isinstance(ids, list) else []


def _clock_minutes(value: str) -> int:
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def shortening_on(periods: list[dict[str, Any]], day: date) -> dict[str, Any] | None:
    """The period that shortens a day's sessions, if any: the first whose dates and weekdays hold
    the day and that has sessions shorter (7 Dec 2026). It shortens everybody's, the teachers it
    is not for too: it changes how long a class is, not a rule a class is checked against."""
    iso = day.isoformat()
    for period in periods:
        if period.get("shorter") and period["from"] <= iso <= period["to"]:
            if day.isoweekday() in (period.get("days") or range(MONDAY, SUNDAY + 1)):
                return period
    return None


def cut_of(period: dict[str, Any], minutes: int) -> int:
    """The minutes a period takes off a session that long: its cut for that length, else none."""
    return next((int(each["cut"]) for each in period.get("shorter") or [] if int(each["length"]) == minutes), 0)


def _cut_by_hand(period: dict[str, Any], series: dict[str, Any], minutes: int) -> int:
    """The minutes a period would have taken off a class its series has at a length it cuts, when
    the class was moved on its own to exactly that length less the cut: a 2 h CM saved at 1h45 on
    a day Ramadan takes 15 minutes off 2 h ones. Otherwise none: a class made another length on
    its own, or from a series the period doesn't cut, is that length, not the period's doing."""
    usual = _clock_minutes(series["endsAt"]) - _clock_minutes(series["startsAt"])
    cut = cut_of(period, usual)
    return cut if cut and minutes == usual - cut else 0


def classes_of(term: dict[str, Any], series: list[dict[str, Any]], sections: dict[str, dict[str, Any]]):
    """The dated classes a plan's series make, and the ones a holiday takes away.

    A class lands on the Monday of its teaching week plus its weekday. One that falls on a
    holiday is not a class; it is listed apart, so a coordinator can see what the holiday
    cost and put it back elsewhere.

    A class on a day of a period with shorter sessions (Ramadan) ends earlier by the period's cut
    for its length; ``shortened`` says by how much and when the series has it end, since a
    change to the class is said in the series' own times, never the shortened ones. One moved on
    its own to that shortened length already (by hand) is marked the same and not cut again.
    """
    mondays = teaching_mondays(term["weekOne"], term["without"], term["weeks"])
    holidays = {entry["date"]: entry.get("label", "") for entry in term["holidays"]}
    periods = term.get("periods") or []
    classes: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for one in series:
        moved = {move["week"]: move for move in one["moves"]}
        teacher = one["teacherName"] or sections.get(one["sectionId"], {}).get("teacherName", "")
        for week in one["weeks"]:
            monday = mondays.get(week)
            if monday is None:
                continue
            slot = moved.get(week) or one
            meets = monday + timedelta(days=slot["weekday"] - 1)
            day = meets.isoformat()
            entry = {
                "seriesId": one["id"],
                "sectionId": one["sectionId"],
                "week": week,
                "meetsOn": day,
                "weekday": slot["weekday"],
                "startsAt": slot["startsAt"],
                "endsAt": slot["endsAt"],
                "room": slot["room"],
                "teacherName": slot["teacherName"] or teacher,
                "moved": week in moved,
            }
            if day in holidays:
                skipped.append({**entry, "holiday": holidays[day]})
                continue
            period = shortening_on(periods, meets)
            if period:
                starts, ends = _clock_minutes(slot["startsAt"]), _clock_minutes(slot["endsAt"])
                by_hand = _cut_by_hand(period, one, ends - starts) if week in moved else 0
                if by_hand:
                    # Shortened by hand to the period's length for its series (MATH-177, 9 Dec 2026):
                    # the period's doing all the same, so marked, ending as saved and never cut twice.
                    usual_end = _clock(ends + by_hand)
                    entry["shortened"] = {"label": period["label"], "minutes": by_hand, "endsAt": usual_end}
                elif cut := cut_of(period, ends - starts):
                    entry["shortened"] = {"label": period["label"], "minutes": cut, "endsAt": slot["endsAt"]}
                    entry["endsAt"] = _clock(ends - cut)
                if "shortened" in entry and period.get("icon"):
                    entry["shortened"]["icon"] = period["icon"]
            classes.append(entry)
    classes.sort(key=lambda entry: (entry["meetsOn"], entry["startsAt"], entry["sectionId"]))
    return classes, skipped


# Many a semester: exam days, Ramadan, open days, each its own (user, 27 Nov 2026: "I will be adding plenty").
MOST_PERIODS = 100


SHORTEST_RULE, LONGEST_RULE = 15, 12 * 60


def _period(entry: dict[str, Any]) -> dict[str, Any]:
    """A stretch of the semester binding everybody: Ramadan, 18 Feb to 19 Mar.

    The weekdays it covers default to every day. It carries any of four rules, each optional
    but at least one, checked only for the classes dated inside it:

        endsBy      the day ends by then: no class ends after it ("15:00")
        longest     no class is longer, in minutes (90)
        blockFrom   no classes between the two ("12:15"-"12:45", the prayer);
        blockTo     a period from before the rules were four has only this one
        dailyMax    no teacher teaches more in a day, in minutes (240)

    And, kept only when given, the teachers it is not for: ``notFor``, each ``{id, name}``,
    whose classes it does not check. The department meeting binds the full-time teachers,
    not the French teachers whose groups meet at that hour (user, 2 Dec 2026).

    And, kept only when given, a fifth rule that changes the classes rather than checks them:
    ``shorter``, the sessions it shortens, each ``{length, cut}`` in minutes (see `_shorter`);
    and ``icon``, the mark it is shown by — a moon for Ramadan — chosen on the settings page
    (user, 7 Dec 2026), by name: the page knows the icons, the server only keeps the word.
    """
    label = _short(entry.get("label"), "period's name")
    if not label:
        raise InvalidPlan("A period has a name, such as Ramadan.")
    start, end = _iso_day(entry.get("from"), "A period's first day"), _iso_day(entry.get("to"), "A period's last day")
    if end < start:
        raise InvalidPlan(f"{label} ends on or after the day it starts.")
    days = sorted({int(day) for day in entry.get("days") or [1, 2, 3, 4, 5, 6, 7]})
    if any(day < MONDAY or day > SUNDAY for day in days):
        raise InvalidPlan("A period's days are 1 (Monday) to 7 (Sunday).")

    ends_by = str(entry.get("endsBy") or "").strip()
    if ends_by and not _TIME.match(ends_by):
        raise InvalidPlan(f"{label}: say when the day ends, such as 15:00.")
    block_from, block_to = str(entry.get("blockFrom") or "").strip(), str(entry.get("blockTo") or "").strip()
    blocked = block_from or block_to
    if blocked and (not _TIME.match(block_from) or not _TIME.match(block_to) or block_from >= block_to):
        raise InvalidPlan(f"{label}: say the hours with no classes, from 12:15 to 12:45.")

    def minutes(name: str, words: str) -> int | None:
        value = entry.get(name)
        if value in (None, "", 0):
            return None
        number = int(value)
        if not SHORTEST_RULE <= number <= LONGEST_RULE:
            raise InvalidPlan(f"{label}: {words} is between 15 minutes and 12 hours.")
        return number

    longest = minutes("longest", "the longest class")
    daily_max = minutes("dailyMax", "a teacher's most hours in a day")
    shorter = _shorter(entry.get("shorter"), label)
    if not (ends_by or block_from or longest or daily_max or shorter):
        raise InvalidPlan(f"{label}: choose at least one rule, such as classes ending by 15:00.")
    kept = {
        "label": label,
        "from": start.isoformat(),
        "to": end.isoformat(),
        "days": days,
        "endsBy": ends_by,
        "longest": longest,
        "blockFrom": block_from,
        "blockTo": block_to,
        "dailyMax": daily_max,
    }
    not_for = _not_for(entry.get("notFor"), label)
    if not_for:
        kept["notFor"] = not_for
    if shorter:
        kept["shorter"] = shorter
        # The cohorts whose courses needn't make up what it takes: Foundation Year (user, 9 Dec 2026).
        no_make_up = _no_make_up(entry.get("noMakeUp"), label)
        if no_make_up:
            kept["noMakeUp"] = no_make_up
    icon = str(entry.get("icon") or "").strip()
    if icon:
        if not _ICON.match(icon):
            raise InvalidPlan(f"{label}: choose its icon from the list.")
        kept["icon"] = icon
    return kept


#: A period's icon, by its name on the settings page: "moon-star", "book-open".
_ICON = re.compile(r"^[a-z][a-z-]{0,31}$")


#: Lengths a period shortens: a handful, those the semester's sessions have.
MOST_CUTS = 20
#: A session shortened lasts this long at least; the settings page warns well before (30 minutes).
SHORTEST_SESSION = 15
STEP = 5


def _length_words(minutes: int) -> str:
    """ "1h30", "2h", "45 min": a session's length as the settings page says it."""
    hours, rest = divmod(minutes, 60)
    if not hours:
        return f"{rest} min"
    return f"{hours}h{rest:02d}" if rest else f"{hours}h"


def _shorter(given: object, label: str) -> list[dict[str, int]]:
    """The sessions a period shortens: a fixed cut per session length (user, 7 Dec 2026), each
    ``{length, cut}`` in minutes, the cut taken off the session's end — Ramadan takes 15 minutes
    off a 1h30 session, 30 off a 3h one. In 5-minute steps; a length not listed is not cut.

    The cut lasts, in the course plans too: a shortened session counts at its real length, and a
    course makes the time up in other weeks (user, 7 Dec 2026)."""
    if given in (None, ""):
        return []
    if not isinstance(given, list):
        raise InvalidPlan(f"{label}: list the session lengths it shortens.")
    if len(given) > MOST_CUTS:
        raise InvalidPlan(f"{label}: it shortens {MOST_CUTS} session lengths at the most.")
    kept: dict[int, int] = {}
    for each in given:
        try:
            length, cut = int(each["length"]), int(each["cut"])
        except (KeyError, TypeError, ValueError) as exc:
            raise InvalidPlan(f"{label}: say each session length and how much shorter it is.") from exc
        if not SHORTEST_RULE <= length <= LONGEST_RULE or length % STEP:
            raise InvalidPlan(f"{label}: a session length is in 5-minute steps, from 15 minutes to 12 hours.")
        if cut <= 0 or cut % STEP:
            raise InvalidPlan(f"{label}: a session is shortened by 5, 10, 15 minutes or more, in 5-minute steps.")
        if length - cut < SHORTEST_SESSION:
            raise InvalidPlan(
                f"{label}: a {_length_words(length)} session can't lose {_length_words(cut)}: "
                f"it would last under {SHORTEST_SESSION} minutes."
            )
        if length in kept:
            raise InvalidPlan(f"{label}: {_length_words(length)} sessions are listed twice.")
        kept[length] = cut
    return [{"length": length, "cut": cut} for length, cut in sorted(kept.items())]


#: A period is not for a handful of teachers, the French teachers of a day: never the department.
MOST_NOT_FOR = 200


def _not_for(given: object, label: str) -> list[dict[str, str]]:
    """The teachers a period is not for, each once: by their record's id, with the name shown."""
    if given in (None, ""):
        return []
    if not isinstance(given, list):
        raise InvalidPlan(f"{label}: list the teachers it is not for.")
    if len(given) > MOST_NOT_FOR:
        raise InvalidPlan(f"{label}: it can leave out {MOST_NOT_FOR} teachers at the most.")
    teachers: list[dict[str, str]] = []
    seen: set[str] = set()
    for each in given:
        if not isinstance(each, dict):
            raise InvalidPlan(f"{label}: list the teachers it is not for.")
        name = _short(each.get("name"), "teacher's name")
        teacher_id = _short(each.get("id"), "teacher's id")
        if not name:
            raise InvalidPlan(f"{label}: each teacher it is not for has a name.")
        key = teacher_id or name.casefold()
        if key in seen:
            continue
        seen.add(key)
        teachers.append({"id": teacher_id, "name": name})
    return teachers


#: The cohorts a period's shorter sessions are not made up for: a few, those of a year.
MOST_NO_MAKE_UP = 30


def _no_make_up(given: object, label: str) -> list[dict[str, str]]:
    """The cohorts whose courses needn't make up the time a period's shorter sessions take (user,
    9 Dec 2026: Foundation Year doesn't). Each once, by its id, with the name shown. Their classes
    are shortened all the same; only the course plans' hours count those sessions at their usual
    length, so nobody is asked to make the time up."""
    if given in (None, ""):
        return []
    if not isinstance(given, list):
        raise InvalidPlan(f"{label}: list the cohorts that needn't make up the time.")
    if len(given) > MOST_NO_MAKE_UP:
        raise InvalidPlan(f"{label}: name {MOST_NO_MAKE_UP} cohorts at the most.")
    cohorts: list[dict[str, str]] = []
    seen: set[str] = set()
    for each in given:
        if not isinstance(each, dict):
            raise InvalidPlan(f"{label}: list the cohorts that needn't make up the time.")
        cohort_id, name = _short(each.get("id"), "cohort's id"), _short(each.get("name"), "cohort's name")
        if not cohort_id or not name:
            raise InvalidPlan(f"{label}: each cohort that needn't make up the time has an id and a name.")
        if cohort_id in seen:
            continue
        seen.add(cohort_id)
        cohorts.append({"id": cohort_id, "name": name})
    return cohorts


def term_of(row: Any) -> dict[str, Any]:
    """A plan's settings row as the page reads it."""
    return {
        "termCode": row["term_code"],
        "semesterId": semester_of(row["term_code"]),
        "name": row["name"],
        "weekOne": row["week_one"],
        "weeks": row["weeks"],
        "without": json.loads(row["without"] or "[]"),
        "holidays": json.loads(row["holidays"] or "[]"),
        # Stretches binding everybody, beside the holidays: Ramadan, when classes end early.
        "periods": json.loads(row["periods"] or "[]"),
        # The days part-time teachers' requisitions for the semester run (16 Dec 2026).
        "requisitionFrom": row["requisition_from"],
        "requisitionTo": row["requisition_to"],
        "updatedAt": row["updated_at"],
        "updatedBy": row["updated_by"],
    }


def drawn(  # noqa: PLR0913 - the semester, its four tables' rows, and the CRNs Groups & CRNs has
    term: dict[str, Any],
    section_rows: list[Any],
    series_rows: list[Any],
    move_rows: list[Any],
    on_groups: set[str],
) -> dict[str, Any]:
    """The whole plan as the page draws it, from its rows: the live plan's, or a version's."""
    emails = {term["updatedBy"]} | {row["updated_by"] for row in section_rows}
    emails |= {row["updated_by"] for row in series_rows} | {row["created_by"] for row in series_rows}
    names = {email: name_for(email) for email in emails if email}
    term = {**term, "updatedBy": names.get(term["updatedBy"], term["updatedBy"])}
    moves: dict[str, list[Any]] = {}
    for move in move_rows:
        moves.setdefault(move["series_id"], []).append(move)
    sections = [_section(row, names) for row in section_rows]
    for section in sections:
        # Placed as a CRN Groups & CRNs no longer has anywhere (cleared on its way to another
        # group, 16 Dec 2026): kept, and said, until it lands somewhere or is entered again.
        if section["crn"] and section["crn"] not in on_groups and not section["gone"]:
            section["crnKept"] = True
    series = [_series(row, moves.get(row["id"], []), names) for row in series_rows]
    classes, skipped = classes_of(term, series, {section["id"]: section for section in sections})
    return {**term, "sections": sections, "series": series, "classes": classes, "skipped": skipped}


def _label(course_code: object, group_label: object) -> str:
    """ "MATH-002 TD 3": how a class is named in a version's reason."""
    return " ".join(part for part in (_words(course_code), _words(group_label)) if part) or "a class"


class PlanStore:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    # ------------------------------------------------------------------ the semester

    def plans(self) -> list[dict[str, Any]]:
        with self.engine.connect() as connection:
            rows = connection.execute(
                text("""SELECT t.term_code, t.name, t.week_one, t.weeks, t.requisition_from, t.requisition_to,
                               (SELECT count(*) FROM plan_sections s WHERE s.term_code = t.term_code) AS sections,
                               (SELECT count(*) FROM plan_series r WHERE r.term_code = t.term_code) AS series
                        FROM plan_terms t ORDER BY t.term_code DESC""")
            ).mappings()
            return [
                {
                    "termCode": row["term_code"],
                    "semesterId": semester_of(row["term_code"]),
                    "name": row["name"],
                    "weekOne": row["week_one"],
                    "weeks": row["weeks"],
                    "requisitionFrom": row["requisition_from"],
                    "requisitionTo": row["requisition_to"],
                    "sections": row["sections"],
                    "series": row["series"],
                }
                for row in rows
            ]

    def create(self, term_code: str, name: str, *, actor: str = "") -> dict[str, Any]:
        code = str(term_code or "").strip()
        if not _TERM.match(code):
            raise InvalidPlan("A plan is kept under the portal's term code, six digits: 262720.")
        with self.engine.begin() as connection:
            taken = connection.execute(
                text("SELECT 1 FROM plan_terms WHERE term_code = :term"), {"term": code}
            ).first()
            if taken:
                raise InvalidPlan(f"There is a plan for {code} already.")
            # A semester from the Student Hub may go by the code already: one semester per term.
            if connection.execute(
                text("SELECT 1 FROM term_links WHERE portal_term_code = :term AND term_id <> :mine"),
                {"term": code, "mine": semester_of(code)},
            ).first():
                raise InvalidPlan(f"Another semester is {code} already.")
            connection.execute(
                text("""INSERT INTO plan_terms (term_code, name, updated_at, updated_by)
                        VALUES (:term, :name, :at, :by)"""),
                {"term": code, "name": _short(name, "name") or code, "at": _now(), "by": actor},
            )
            _as_semester(connection, self._term(connection, code), actor)
        return self.plan(code)

    # What Coordinator Tools keeps about a semester, under the semester's id.
    _FILED_BY_SEMESTER = (
        "cohort_scopes", "cohort_members", "term_links", "term_weeks", "term_pay_cycles", "semester_short_names",
    )

    def adopt(self, term_id: str, name: str, *, actor: str = "") -> dict[str, Any]:
        """Make a Student Hub semester one of Coordinator Tools' own, kept under its portal code.

        A Hub semester has fewer settings than one made here: its name is the Hub's, and it has
        no plan to keep its teaching weeks and holidays in. Adopting it makes it one made here —
        "plan:262710" — and carries everything kept about it across in one go: its cohorts' sets
        and students, its portal term, Week 1 and breaks, pay periods and short name. The Student
        Hub is not written to; its semester is simply no longer the one the app files things by.
        The number of teaching weeks is left to be said, since nothing has kept it.
        """
        old = str(term_id or "").strip()
        if not old or old.startswith("plan:"):
            raise InvalidPlan("Only a semester from the Student Hub can be moved into Coordinator Tools.")
        with self.engine.begin() as connection:
            code = connection.execute(
                text("SELECT portal_term_code FROM term_links WHERE term_id = :t AND portal_term_code <> ''"),
                {"t": old},
            ).scalar()
            if not code:
                raise InvalidPlan("A semester is kept under its portal term, and this one has none.")
            if connection.execute(text("SELECT 1 FROM plan_terms WHERE term_code = :term"), {"term": code}).first():
                raise InvalidPlan(f"There is a semester made here for {code} already.")
            new = semester_of(code)
            for table in ("cohort_scopes", "cohort_members"):
                if connection.execute(text(f"SELECT 1 FROM {table} WHERE term_id = :t"), {"t": new}).first():  # noqa: S608 - fixed names
                    raise InvalidPlan(f"Something is filed under {code} already; nothing was moved.")
            weeks = connection.execute(
                text("SELECT week_one, without FROM term_weeks WHERE term_id = :t"), {"t": old}
            ).mappings().first()
            connection.execute(
                text("""INSERT INTO plan_terms (term_code, name, week_one, without, updated_at, updated_by)
                        VALUES (:term, :name, :week_one, :without, :at, :by)"""),
                {
                    "term": code,
                    "name": _short(name, "name") or code,
                    "week_one": (weeks or {}).get("week_one") or "",
                    "without": (weeks or {}).get("without") or "[]",
                    "at": _now(),
                    "by": actor,
                },
            )
            for table in self._FILED_BY_SEMESTER:
                # One row a semester in these: anything left under the new id would block the move.
                if table not in ("cohort_scopes", "cohort_members"):
                    connection.execute(text(f"DELETE FROM {table} WHERE term_id = :new"), {"new": new})  # noqa: S608
                connection.execute(
                    text(f"UPDATE {table} SET term_id = :new WHERE term_id = :old"),  # noqa: S608 - fixed names
                    {"new": new, "old": old},
                )
            _as_semester(connection, self._term(connection, code), actor)
        return self.plan(code)

    def _term(self, connection: Connection, term_code: str) -> dict[str, Any]:
        row = connection.execute(
            text("SELECT * FROM plan_terms WHERE term_code = :term"), {"term": term_code}
        ).mappings().first()
        if not row:
            raise PlanNotFound(term_code)
        return term_of(row)

    def delete(self, term_code: str) -> None:
        """Delete a semester made here, with every class placed in it, once no cohort has anything in it.

        The classes placed are the plan's own and go with it. The sets and the students are the
        cohorts': a semester somebody has put sets or students in says so, and stays, until they
        are taken out of it on Group schema and Cohorts.
        """
        semester = semester_of(term_code)
        with self.engine.begin() as connection:
            term = self._term(connection, term_code)
            sets = connection.execute(
                text("SELECT count(*) FROM cohort_scopes WHERE term_id = :t"), {"t": semester}
            ).scalar_one()
            students = connection.execute(
                text("SELECT count(DISTINCT student_id) FROM cohort_members WHERE term_id = :t"), {"t": semester}
            ).scalar_one()
            if sets or students:
                held = " and ".join(
                    f"{n} {word}{'' if n == 1 else 's'}" for n, word in ((sets, "set"), (students, "student")) if n
                )
                raise InvalidPlan(
                    f"{term['name']} holds {held}. Take them out of it on Group schema and Cohorts before deleting it."
                )
            # What the rest of the app keeps about it under its id.
            for table in ("term_links", "term_weeks", "semester_short_names", "term_pay_cycles"):
                connection.execute(text(f"DELETE FROM {table} WHERE term_id = :t"), {"t": semester})  # noqa: S608 - fixed names
            connection.execute(text("DELETE FROM plan_terms WHERE term_code = :term"), {"term": term_code})

    def settle(self, term_code: str, fields: dict[str, Any], *, actor: str = "") -> dict[str, Any]:
        """The semester's name, Week 1, how many teaching weeks, its breaks and its holidays."""
        week_one = str(fields.get("weekOne") or "").strip()
        if week_one:
            week_one = _iso_day(week_one, "Week 1").isoformat()
        weeks = int(fields.get("weeks") or 0)
        if not 0 <= weeks <= MOST_WEEKS:
            raise InvalidPlan(f"A semester has between 1 and {MOST_WEEKS} teaching weeks.")
        without = sorted(
            {_monday(_iso_day(day, "A week without classes")).isoformat() for day in fields.get("without") or []}
        )
        holidays: dict[str, str] = {}
        for entry in fields.get("holidays") or []:
            day = _iso_day(entry.get("date"), "A holiday").isoformat()
            holidays[day] = _short(entry.get("label"), "holiday's name")
        given_periods = fields.get("periods")
        periods = None if given_periods is None else [_period(entry) for entry in given_periods[:MOST_PERIODS]]
        requisition = _requisition_period(fields.get("requisitionFrom"), fields.get("requisitionTo"))
        with self.engine.begin() as connection:
            term = self._term(connection, term_code)
            # Week 1, the breaks and the holidays move every class: the plan as it was, kept first.
            keep_before(connection, term_code, "Before the semester settings were saved", actor)
            if periods is None:
                # Settings saved by a page that says nothing of periods keep the ones there are.
                periods = term["periods"]
            if requisition is None:
                # And the same for the requisition period.
                requisition = (term["requisitionFrom"], term["requisitionTo"])
            longest = connection.execute(
                text("SELECT weeks FROM plan_series WHERE term_code = :term"), {"term": term_code}
            ).scalars()
            used = max((max(json.loads(raw or "[]") or [0]) for raw in longest), default=0)
            if weeks and used > weeks:
                raise InvalidPlan(
                    f"Classes are planned in week {used}; "
                    f"take them out of it before ending the semester at week {weeks}."
                )
            connection.execute(
                text("""UPDATE plan_terms SET name = :name, week_one = :week_one, weeks = :weeks,
                            without = :without, holidays = :holidays, periods = :periods,
                            requisition_from = :requisition_from, requisition_to = :requisition_to,
                            updated_at = :at, updated_by = :by
                        WHERE term_code = :term"""),
                {
                    "term": term_code,
                    "name": _short(fields.get("name"), "name") or term_code,
                    "week_one": week_one,
                    "weeks": weeks,
                    "without": json.dumps(without),
                    "holidays": json.dumps([{"date": day, "label": label} for day, label in sorted(holidays.items())]),
                    "periods": json.dumps(periods),
                    "requisition_from": requisition[0],
                    "requisition_to": requisition[1],
                    "at": _now(),
                    "by": actor,
                },
            )
            _as_semester(connection, self._term(connection, term_code), actor)
        return self.plan(term_code)

    def plan(self, term_code: str) -> dict[str, Any]:
        """The whole plan: the semester, its classes to place, its series, and the dated classes.

        The classes are brought in line with Groups & CRNs first, so what is drawn is what it
        says now — a group added there a minute ago is a class to place here.
        """
        with self.engine.begin() as connection:
            self._term(connection, term_code)
            on_groups = self._follow_groups(connection, term_code)
        with self.engine.connect() as connection:
            term = self._term(connection, term_code)
            section_rows = connection.execute(
                text("SELECT * FROM plan_sections WHERE term_code = :term ORDER BY position, course_code, title"),
                {"term": term_code},
            ).mappings().all()
            series_rows = connection.execute(
                text("SELECT * FROM plan_series WHERE term_code = :term ORDER BY created_at, id"),
                {"term": term_code},
            ).mappings().all()
            move_rows = connection.execute(
                text("""SELECT m.* FROM plan_series_moves m JOIN plan_series s ON s.id = m.series_id
                        WHERE s.term_code = :term"""),
                {"term": term_code},
            ).mappings().all()
        return drawn(term, section_rows, series_rows, move_rows, on_groups)

    # ------------------------------------------------------------------ the classes to place

    def _follow_groups(self, connection: Connection, term_code: str) -> set[str]:
        """Bring the plan's classes in line with what Groups & CRNs has for its semester, and say
        the CRNs it has.

        Each class is found again by its CRN first, wherever Groups & CRNs now has it, and only
        then by its cells. So a CRN entered or corrected leaves the class where it was placed, and
        a CRN moved to another group takes its placements along, in whatever order the move is
        made (user, 16 Dec 2026): the class waiting empty in the new group never takes the CRN
        from the placed one. A placed class whose cell loses its CRN keeps it, so a reload while
        the CRN is on its way to another group strands nothing.

        A class no longer there is dropped if it was never placed, and kept, marked, if it was:
        taking a placement away is for a coordinator to do, having seen it.

        Two people opening the plan at once would each add the new classes; the lock makes
        the second wait for the first and then find nothing left to add.
        """
        connection.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": f"plan:{term_code}"})
        wanted = self._classes_in_groups(connection, term_code)
        rows = connection.execute(
            text("SELECT * FROM plan_sections WHERE term_code = :term"), {"term": term_code}
        ).mappings().all()
        placed = set(
            connection.execute(
                text("SELECT DISTINCT section_id FROM plan_series WHERE term_code = :term"), {"term": term_code}
            ).scalars()
        )
        for step, values in follow_plan(term_code, wanted, rows, placed, _now()):
            if step == "insert":
                connection.execute(
                    text("""INSERT INTO plan_sections (id, term_code, crn, course_code, title, component, programmes,
                                group_label, teacher_name, teacher_id, hours, hours_said, duration, comments, position,
                                untimed, cells, places, updated_at)
                            VALUES (:id, :term, :crn, :course_code, :title, :component, :programmes, :group_label,
                                :teacher_name, :teacher_id, :hours, :hours_said, :duration, :comments, :position,
                                :untimed, :cells, :places, :at)"""),
                    values,
                )
            elif step == "update":
                connection.execute(
                    text("""UPDATE plan_sections SET crn = :crn, course_code = :course_code, title = :title,
                                component = :component, programmes = :programmes, group_label = :group_label,
                                teacher_name = :teacher_name, teacher_id = :teacher_id, hours = :hours,
                                hours_said = :hours_said,
                                duration = :duration, comments = :comments, position = :position, untimed = :untimed,
                                cells = :cells, places = :places, gone_at = '', updated_at = :at
                            WHERE id = :id"""),
                    values,
                )
            elif step == "gone":
                connection.execute(text("UPDATE plan_sections SET gone_at = :at WHERE id = :id"), values)
            else:
                connection.execute(text("DELETE FROM plan_sections WHERE id = :id"), values)
        return {item["crn"] for item in wanted if item["crn"]}

    def _classes_in_groups(self, connection: Connection, term_code: str) -> list[dict[str, Any]]:
        """Read Groups & CRNs for the plan's semester and say what classes it holds."""
        scopes = connection.execute(
            text("""SELECT s.*, c.name AS cohort_name, c.major_codes AS cohort_majors FROM cohort_scopes s
                    JOIN student_cohorts c ON c.id = s.cohort_id
                    WHERE s.term_id = :semester
                    ORDER BY s.open_to_all, c.name, s.position, s.code"""),
            {"semester": semester_of(term_code)},
        ).mappings().all()
        ids = [scope["id"] for scope in scopes] or [""]

        def rows(sql: str) -> list[Any]:
            return list(connection.execute(text(sql), {"ids": ids}).mappings().all())

        courses = rows("SELECT * FROM scope_courses WHERE scope_id = ANY(:ids) ORDER BY position, code")
        groups = rows("SELECT * FROM scope_groups WHERE scope_id = ANY(:ids) ORDER BY position, label")
        majors = rows("""SELECT m.* FROM group_majors m JOIN scope_groups g ON g.id = m.group_id
                         WHERE g.scope_id = ANY(:ids) ORDER BY m.position, m.program""")
        cells = rows("""SELECT gc.* FROM group_crns gc JOIN scope_groups g ON g.id = gc.group_id
                        WHERE g.scope_id = ANY(:ids)""")
        # The name an Active teacher goes by, for a section that names one by id and not in words.
        teachers = dict(
            connection.execute(
                text("""SELECT a.id, coalesce(nullif(p.full_name, ''), nullif(a.full_name, ''), '')
                        FROM active_teachers a LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id""")
            ).all()
        )
        return classes_from_groups(scopes, courses, groups, majors, cells, teachers)

    def remove_section(self, term_code: str, section_id: str, *, actor: str = "") -> None:
        """Take a class that is no longer on Groups & CRNs off the plan, with everywhere it was placed.

        Only such a class: one Groups & CRNs still has would be back the next time the plan
        is opened, without its placements. It is removed there, or its placements here.
        """
        with self.engine.begin() as connection:
            row = connection.execute(
                text("""SELECT gone_at, course_code, group_label FROM plan_sections
                        WHERE id = :id AND term_code = :term"""),
                {"id": section_id, "term": term_code},
            ).first()
            if row is None:
                raise PlanNotFound(section_id)
            if not row[0]:
                raise InvalidPlan("This class is on Groups & CRNs: take it off there, or delete its classes here.")
            keep_before(connection, term_code, f"Before {_label(row[1], row[2])} was taken off the plan", actor)
            connection.execute(text("DELETE FROM plan_sections WHERE id = :id"), {"id": section_id})

    # ------------------------------------------------------------------ placing classes

    def _weeks(self, values: object, term: dict[str, Any]) -> list[int]:
        try:
            weeks = sorted({int(value) for value in (values or [])})  # type: ignore[union-attr]
        except (TypeError, ValueError) as exc:
            raise InvalidPlan("Weeks are teaching-week numbers: 1, 2, 3.") from exc
        if not weeks:
            raise InvalidPlan("Choose at least one week for the class to meet in.")
        last = term["weeks"] or MOST_WEEKS
        if weeks[0] < 1 or weeks[-1] > last:
            raise InvalidPlan(f"The semester's teaching weeks are 1 to {last}.")
        return weeks

    def _slot(self, fields: dict[str, Any], base: dict[str, Any] | None = None) -> dict[str, Any]:
        """A weekday, an hour and a room, checked; anything not given is the base's."""
        base = base or {}
        given = {key: fields[key] for key in OWN if key in fields}
        slot = {
            "weekday": _weekday(given.get("weekday", base.get("weekday"))),
            "startsAt": _time(given.get("startsAt", base.get("startsAt")), "start"),
            "endsAt": _time(given.get("endsAt", base.get("endsAt")), "end"),
            "room": _short(given.get("room", base.get("room", "")), "room"),
            "teacherName": _short(given.get("teacherName", base.get("teacherName", "")), "teacher's name"),
        }
        if slot["startsAt"] >= slot["endsAt"]:
            raise InvalidPlan("A class ends after it starts.")
        return slot

    def _load_series(self, connection: Connection, term_code: str, series_id: str) -> dict[str, Any]:
        row = connection.execute(
            text("SELECT * FROM plan_series WHERE id = :id AND term_code = :term FOR UPDATE"),
            {"id": series_id, "term": term_code},
        ).mappings().first()
        if not row:
            raise PlanNotFound(series_id)
        moves = connection.execute(
            text("SELECT * FROM plan_series_moves WHERE series_id = :id"), {"id": series_id}
        ).mappings().all()
        return _series(row, list(moves), {})

    def _check_revision(self, series: dict[str, Any], revision: int | None) -> None:
        if revision is not None and revision != series["revision"]:
            raise PlanConflict(name_for(series["updatedBy"]) if series["updatedBy"] else "", series["updatedAt"])

    def _insert_series(  # noqa: PLR0913 - where, which class, when, which weeks, the note, and who
        self, connection: Connection, term_code: str, section_id: str, slot: dict[str, Any], weeks: list[int],
        note: str, actor: str,
    ) -> str:
        series_id = str(uuid.uuid4())
        at = _now()
        connection.execute(
            text("""INSERT INTO plan_series (id, term_code, section_id, weekday, starts_at, ends_at, room,
                        teacher_name, weeks, note, revision, created_at, created_by, updated_at, updated_by)
                    VALUES (:id, :term, :section, :weekday, :starts_at, :ends_at, :room, :teacher, :weeks,
                        :note, 1, :at, :by, :at, :by)"""),
            {
                "id": series_id,
                "term": term_code,
                "section": section_id,
                "weekday": slot["weekday"],
                "starts_at": slot["startsAt"],
                "ends_at": slot["endsAt"],
                "room": slot["room"],
                "teacher": slot["teacherName"],
                "weeks": json.dumps(weeks),
                "note": note,
                "at": at,
                "by": actor,
            },
        )
        return series_id

    def _save_series(  # noqa: PLR0913 - the series, its new slot, weeks and note, and who
        self, connection: Connection, series: dict[str, Any], slot: dict[str, Any], weeks: list[int], note: str,
        actor: str,
    ) -> None:
        connection.execute(
            text("""UPDATE plan_series SET weekday = :weekday, starts_at = :starts_at, ends_at = :ends_at,
                        room = :room, teacher_name = :teacher, weeks = :weeks, note = :note,
                        revision = revision + 1, updated_at = :at, updated_by = :by
                    WHERE id = :id"""),
            {
                "id": series["id"],
                "weekday": slot["weekday"],
                "starts_at": slot["startsAt"],
                "ends_at": slot["endsAt"],
                "room": slot["room"],
                "teacher": slot["teacherName"],
                "weeks": json.dumps(weeks),
                "note": note,
                "at": _now(),
                "by": actor,
            },
        )

    def place(self, term_code: str, fields: dict[str, Any], *, actor: str = "") -> dict[str, Any]:
        """Put a class on the calendar: a weekday, an hour, a room, and the weeks it repeats in."""
        with self.engine.begin() as connection:
            term = self._term(connection, term_code)
            section = connection.execute(
                text("SELECT id, gone_at FROM plan_sections WHERE id = :id AND term_code = :term"),
                {"id": str(fields.get("sectionId") or ""), "term": term_code},
            ).first()
            if not section:
                raise InvalidPlan("Choose which class this is from the plan's classes to place.")
            if section[1]:
                raise InvalidPlan("This class is no longer on Groups & CRNs, so it cannot be placed again.")
            slot = self._slot(fields)
            weeks = self._weeks(fields.get("weeks"), term)
            series_id = self._insert_series(
                connection, term_code, section[0], slot, weeks, _short(fields.get("note"), "note"), actor
            )
        return self._series_of(term_code, series_id)

    def change(  # noqa: PLR0913 - which class, which part of the series, the change, its revision, and who
        self, term_code: str, series_id: str, *, scope: str, week: int | None, changes: dict[str, Any],
        revision: int | None, actor: str = "",
    ) -> dict[str, Any]:
        """Change one week of a series, that week and the ones after it, or all of it."""
        if scope not in SCOPES:
            raise InvalidPlan("Say whether the change is for this class, the following ones, or all of them.")
        with self.engine.begin() as connection:
            term = self._term(connection, term_code)
            series = self._load_series(connection, term_code, series_id)
            self._check_revision(series, revision)
            weeks = series["weeks"]
            if scope != "all" and week not in weeks:
                raise InvalidPlan(f"This class does not meet in week {week}.")
            if scope == "following" and week == weeks[0]:
                scope = "all"
            if scope == "one" and len(weeks) == 1:
                scope = "all"
            note = _short(changes.get("note", series["note"]), "note")

            if scope == "all":
                fresh = self._change_all(connection, term, series, changes, note, actor)
            elif scope == "following":
                fresh = self._change_following(connection, term, series, week, changes, note, actor)
            else:
                fresh = self._change_one(connection, series, week, changes, note, actor)
            return self._series_of(term_code, fresh, connection)

    def _change_all(  # noqa: PLR0913 - the series, its semester, the change, and who
        self, connection: Connection, term: dict[str, Any], series: dict[str, Any], changes: dict[str, Any],
        note: str, actor: str,
    ) -> str:
        slot = self._slot(changes, series)
        weeks = self._weeks(changes["weeks"], term) if "weeks" in changes else series["weeks"]
        if any(key in changes for key in OWN):
            # The whole series moves, and so do the weeks that had been moved on their own.
            connection.execute(text("DELETE FROM plan_series_moves WHERE series_id = :id"), {"id": series["id"]})
        else:
            connection.execute(
                text("DELETE FROM plan_series_moves WHERE series_id = :id AND NOT (week = ANY(:weeks))"),
                {"id": series["id"], "weeks": weeks},
            )
        self._save_series(connection, series, slot, weeks, note, actor)
        return series["id"]

    def _change_following(  # noqa: PLR0913 - the series, its semester, from which week, the change, and who
        self, connection: Connection, term: dict[str, Any], series: dict[str, Any], week: int,
        changes: dict[str, Any], note: str, actor: str,
    ) -> str:
        before = [each for each in series["weeks"] if each < week]
        after = [each for each in series["weeks"] if each >= week]
        if "weeks" in changes:
            after = [each for each in self._weeks(changes["weeks"], term) if each >= week]
            if not after:
                raise InvalidPlan(f"Keep at least one week from week {week} on, or delete these classes.")
        slot = self._slot(changes, series)
        base = {key: series[key] for key in OWN}
        self._save_series(connection, series, base, before, series["note"], actor)
        connection.execute(
            text("DELETE FROM plan_series_moves WHERE series_id = :id AND week >= :week"),
            {"id": series["id"], "week": week},
        )
        return self._insert_series(connection, term["termCode"], series["sectionId"], slot, after, note, actor)

    def _change_one(  # noqa: PLR0913 - the series, which week, the change, and who
        self, connection: Connection, series: dict[str, Any], week: int, changes: dict[str, Any], note: str,
        actor: str,
    ) -> str:
        if "weeks" in changes:
            raise InvalidPlan("A single class keeps its week; change the weeks for the whole series.")
        current = next((move for move in series["moves"] if move["week"] == week), None)
        slot = self._slot(changes, current or series)
        if all(slot[key] == series[key] for key in OWN):
            connection.execute(
                text("DELETE FROM plan_series_moves WHERE series_id = :id AND week = :week"),
                {"id": series["id"], "week": week},
            )
        else:
            connection.execute(
                text("""INSERT INTO plan_series_moves (series_id, week, weekday, starts_at, ends_at, room,
                            teacher_name, updated_at, updated_by)
                        VALUES (:id, :week, :weekday, :starts_at, :ends_at, :room, :teacher, :at, :by)
                        ON CONFLICT (series_id, week) DO UPDATE SET weekday = excluded.weekday,
                            starts_at = excluded.starts_at, ends_at = excluded.ends_at, room = excluded.room,
                            teacher_name = excluded.teacher_name, updated_at = excluded.updated_at,
                            updated_by = excluded.updated_by"""),
                {
                    "id": series["id"],
                    "week": week,
                    "weekday": slot["weekday"],
                    "starts_at": slot["startsAt"],
                    "ends_at": slot["endsAt"],
                    "room": slot["room"],
                    "teacher": slot["teacherName"],
                    "at": _now(),
                    "by": actor,
                },
            )
        base = {key: series[key] for key in OWN}
        self._save_series(connection, series, base, series["weeks"], note, actor)
        return series["id"]

    def remove(  # noqa: PLR0913 - which class, which part of the series, against which revision, by whom
        self, term_code: str, series_id: str, *, scope: str, week: int | None, revision: int | None, actor: str = ""
    ) -> None:
        """Take one class of a series away, that one and those after it, or the whole series."""
        if scope not in SCOPES:
            raise InvalidPlan("Say whether to delete this class, the following ones, or all of them.")
        with self.engine.begin() as connection:
            series = self._load_series(connection, term_code, series_id)
            self._check_revision(series, revision)
            weeks = series["weeks"]
            if scope != "all" and week not in weeks:
                raise InvalidPlan(f"This class does not meet in week {week}.")
            if scope == "all":
                left = []
            elif scope == "one":
                left = [each for each in weeks if each != week]
            else:
                left = [each for each in weeks if each < week]
            going = len(weeks) - len(left)
            if going > 1:
                # More than one class off the calendar at once (17 Dec 2026: FYS's placements went):
                # the plan as it was, kept first. A single week is the day's version's to hold.
                held = connection.execute(
                    text("SELECT course_code, group_label FROM plan_sections WHERE id = :id"),
                    {"id": series["sectionId"]},
                ).first()
                name = _label(*(held or ("", "")))
                keep_before(connection, term_code, f"Before {going} classes of {name} were deleted", actor)
            if not left:
                connection.execute(text("DELETE FROM plan_series WHERE id = :id"), {"id": series_id})
                return
            connection.execute(
                text("DELETE FROM plan_series_moves WHERE series_id = :id AND NOT (week = ANY(:weeks))"),
                {"id": series_id, "weeks": left},
            )
            connection.execute(
                text("""UPDATE plan_series SET weeks = :weeks, revision = revision + 1, updated_at = :at,
                            updated_by = :by
                        WHERE id = :id"""),
                {"id": series_id, "weeks": json.dumps(left), "at": _now(), "by": actor},
            )

    def _series_of(self, term_code: str, series_id: str, connection: Connection | None = None) -> dict[str, Any]:
        if connection is None:
            with self.engine.connect() as fresh:
                return self._series_of(term_code, series_id, fresh)
        row = connection.execute(
            text("SELECT * FROM plan_series WHERE id = :id AND term_code = :term"), {"id": series_id, "term": term_code}
        ).mappings().first()
        if not row:
            raise PlanNotFound(series_id)
        moves = connection.execute(
            text("SELECT * FROM plan_series_moves WHERE series_id = :id"), {"id": series_id}
        ).mappings().all()
        emails = {row["created_by"], row["updated_by"]} - {""}
        return _series(row, list(moves), {email: name_for(email) for email in emails})
