"""Course plans: each course's hours, its lead, and its weeks, semester by semester.

One plan per course per semester, shared by every cohort that takes it (user, 18 Nov 2026):

  - **hours** — CM, TD and TP hours (TD and TP per group) and the length of one session of
    each, read from Groups & CRNs (user, 23 Nov 2026: "whatever is in Groups & CRNs reflects
    in active courses", and everything is set from there) — the course's rows in the
    semester's sets and the sections under them, which must agree. They are the targets,
    locked for the lead.
  - **lead** — the teacher who leads the course that semester, picked by hand by coordinators.
    Nothing suggests one, not even the CM teacher.
  - **weeks** — how many sessions of each fall in each teaching week, and the weeks whose
    sessions last longer or shorter than usual — each session its own length, so a week can hold
    a usual one and a three-hour exam. The lead lays them out
    in the Timetable preferences request (a step of its own, only for leads), or a coordinator
    does for them; a lead who disagrees with a total says so in the note.
  - **order and exams** (26 Nov 2026) — whether, in a week holding both, the CM comes before the
    TD and TP and the TD before the TP (each off until ticked), and which sessions are exams: an
    exam is one of its week's sessions, counting in its kind's hours and keeping its groups.

The teaching weeks are the Semester plan's: Week 1 is the week its first day falls in, and a
week without classes takes no number (`semester_plans.teaching_mondays`). A holiday is a day
inside a teaching week, shown with it.

Groups & CRNs rows keep their own hours, which Teaching loads and requisitions go on reading;
the course plan reads them, and is never written into them. The Semester plan reads the
weeks to propose where a series goes and to flag one that does not match. Nothing here blocks
a placement.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

from sorbonne.services.coordinator_directory import name_for
from sorbonne.services.semester_plans import shortening_on, teaching_mondays
from sorbonne.services.student_database import in_taught_order

COMPONENTS = ("CM", "TD", "TP")
#: A row of a course's weeks: a component ("CM"), or one part of the groups of it taught in parts
#: ("CM:2", the second stretch) — laid out on its own (user, 25 Nov 2026).
ROW_KEY = re.compile(r"^(CM|TD|TP)(?::([1-9]))?$")
#: The most hours a course's component can have in a semester, and one session's longest.
MOST_HOURS = 500
LONGEST_SESSION = 8
#: The most sessions of one component in one week.
MOST_SESSIONS = 7
NOTE_LENGTH = 2000
CODE_LENGTH = 40
#: Two lengths this close are the same one.
SAME_LENGTH = 0.001
#: How a lay-out came: the lead through their invitation, or a coordinator for them.
LEAD, COORDINATOR = "lead", "coordinator"
_TERM = re.compile(r"^\d{6}$")


class InvalidCoursePlan(ValueError):
    pass


class UnknownCourse(LookupError):
    """A course that is not active in the semester asked about."""


class NotTheLead(PermissionError):
    """A teacher laying out a course somebody else leads, or nobody."""


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _term(term_code: str) -> str:
    code = str(term_code or "").strip()
    if not _TERM.match(code):
        raise InvalidCoursePlan("A semester is asked for by its portal term, six digits: 262720.")
    return code


def _code(course_code: str) -> str:
    code = str(course_code or "").strip().upper()
    if not code or len(code) > CODE_LENGTH:
        raise InvalidCoursePlan("A course is asked for by its code: MATH-002.")
    return code


def _figure(value: object, label: str, most: float) -> float | None:
    """A number of hours as kept: None for nothing said, else a positive number up to `most`."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        number = float(str(value).replace(",", "."))
    except ValueError as exc:
        raise InvalidCoursePlan(f"{label} is a number of hours, like 24 or 1.5.") from exc
    if number == 0:
        return None
    if not 0 < number <= most:
        raise InvalidCoursePlan(f"{label} is between 0 and {most} hours.")
    return round(number, 2)


def _words(value: object, most: int) -> str:
    return str(value or "").strip()[:most]


def teaching_weeks(connection: Connection, term: str) -> list[dict[str, Any]]:
    """The semester's teaching weeks as the Semester plan numbers them: each week's number, its
    Monday ("" while Week 1 is not set), the holidays that fall in it, and — in a period with
    shorter sessions, such as Ramadan — the period's name and its cut per session length
    (``shorter``, in hours: ``{"label": "Ramadan", "cuts": [{"length": 1.5, "cut": 0.25}]}``)."""
    plan = (
        connection.execute(
            text("SELECT week_one, weeks, without, holidays, periods FROM plan_terms WHERE term_code = :term"),
            {"term": term},
        )
        .mappings()
        .first()
    )
    if not plan or not plan["weeks"]:
        return []
    count = int(plan["weeks"])
    mondays = teaching_mondays(plan["week_one"] or "", json.loads(plan["without"] or "[]"), count)
    holidays = json.loads(plan["holidays"] or "[]")
    periods = json.loads(plan["periods"] or "[]")
    weeks = []
    for week in range(1, count + 1):
        monday = mondays.get(week)
        start = monday.isoformat() if monday else ""
        end = monday.toordinal() + 6 if monday else 0
        held = [
            {"date": entry["date"], "label": entry.get("label", "")}
            for entry in holidays
            if monday and monday.toordinal() <= _ordinal(entry.get("date")) <= end
        ]
        teaching = {"week": week, "monday": start, "holidays": held}
        shortened = _week_shortened(monday, {entry["date"] for entry in held}, periods) if monday else None
        if shortened:
            teaching["shorter"] = shortened
        weeks.append(teaching)
    return weeks


#: The weekdays a week is taught on, for whether a period holds most of it.
TEACHING_DAYS = 5


def _week_shortened(monday: date, holidays: set[str], periods: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The period with shorter sessions a course plan's week is in (7 Dec 2026).

    A course plan counts by the week, not the day: a week is in the period that holds most of its
    teaching days — more than half of them, its holidays left out — so Ramadan from a Wednesday
    shortens that week's sessions, and from a Friday only the next week's. The Semester plan,
    which dates each class, shortens exactly the days the period holds.
    """
    days = [monday + timedelta(days=offset) for offset in range(TEACHING_DAYS)]
    days = [day for day in days if day.isoformat() not in holidays]
    best, most = None, 0
    for period in periods:
        if not period.get("shorter"):
            continue
        held = sum(1 for day in days if shortening_on([period], day))
        if held > most:
            best, most = period, held
    if best is None or most * 2 <= len(days):
        return None
    shortened = {
        "label": best["label"],
        "cuts": [{"length": each["length"] / 60, "cut": each["cut"] / 60} for each in best["shorter"]],
    }
    # The cohorts that needn't make up what it takes (Foundation Year, 9 Dec 2026).
    if best.get("noMakeUp"):
        shortened["noMakeUp"] = best["noMakeUp"]
    # The mark it is shown by, as chosen on the settings page (7 Dec 2026).
    if best.get("icon"):
        shortened["icon"] = best["icon"]
    return shortened


def _shortened_lengths(
    components: dict[str, dict[str, Any]], parts: dict[str, dict[str, Any]], weeks: list[dict[str, Any]]
) -> dict[str, dict[str, float]]:
    """How long a row's usual session lasts in each week a period shortens it: ``{"TD": {"3": 1.25}}``
    for a 1.5 h TD in Ramadan's week 3. Only the rows whose length the period cuts; a session the
    lead gave its own length in that week keeps it (`lengths`)."""
    rows = {**{component: components[component] for component in COMPONENTS}, **parts}
    shortened: dict[str, dict[str, float]] = {}
    for key, held in rows.items():
        length = held.get("length")
        if not length:
            continue
        minutes = round(length * 60)
        for week in weeks:
            cuts = (week.get("shorter") or {}).get("cuts", [])
            cut = next((each["cut"] for each in cuts if round(each["length"] * 60) == minutes), 0)
            if cut:
                shortened.setdefault(key, {})[str(week["week"])] = round(length - cut, 4)
    return shortened


def _not_made_up(cohorts: list[dict[str, str]], weeks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The periods whose shorter sessions a course needn't make up, with their weeks and the
    cohorts they excuse: ``[{"label": "Ramadan", "weeks": [3, 4, 5, 6], "for": ["FYS"]}]``.

    Foundation Year doesn't make up the hours Ramadan takes (user, 9 Dec 2026). A course is
    excused when every cohort whose sets ask it is: one shared with L1 still makes them up. Its
    sessions are shortened all the same; its hours count them at their usual length."""
    ids = {cohort["id"] for cohort in cohorts}
    if not ids:
        return []
    by_label: dict[str, dict[str, Any]] = {}
    for week in weeks:
        period = week.get("shorter") or {}
        excused = {cohort["id"]: cohort["name"] for cohort in period.get("noMakeUp") or []}
        if not ids <= excused.keys():
            continue
        held = by_label.setdefault(period["label"], {"label": period["label"], "weeks": [], "for": []})
        held["weeks"].append(week["week"])
        for cohort in cohorts:
            if cohort["name"] not in held["for"]:
                held["for"].append(cohort["name"])
    return list(by_label.values())


_PLAIN = re.compile(r"^\s*(\d+(?:[.,]\d+)?)\s*h?\s*$", re.IGNORECASE)


def _said(value: object) -> tuple[str, float | None]:
    """A Groups & CRNs figure as typed: the words, and their number — None when they are not
    one plain number ("2, 3")."""
    words = " ".join(str(value or "").split())
    match = _PLAIN.match(words)
    return words, (float(match.group(1).replace(",", ".")) if match else None)


def _hours_words(values: list[float]) -> str:
    return " and ".join(f"{value:g} h" for value in values)


def groups_figures(connection: Connection, term: str) -> dict[str, dict[str, dict[str, Any]]]:
    """What Groups & CRNs says of each course's CM, TD and TP in a portal term: its hours and
    one session's length, where they come from, the sections that say otherwise, or why there
    is no figure to take.

    Set at the course's level by default, and overridden on a section's card (user, 23 Nov
    2026): what the set asks of the course is the figure, and a section whose own figure
    differs is an exception — said, never blocking. A set that asks nothing falls back on its
    sections when they agree; when they don't, the course is asked to say. A section taught in
    two parts counts its parts' hours together.
    """
    rows = (
        connection.execute(
            text("""SELECT sc.id, upper(trim(sc.code)) AS code,
                           upper(trim(coalesce(nullif(trim(sc.component), ''), cs.code))) AS component,
                           sc.hours, sc.duration, cs.cohort_id, coalesce(sco.name, cs.cohort_id) AS cohort
                    FROM scope_courses sc JOIN cohort_scopes cs ON cs.id = sc.scope_id
                    LEFT JOIN student_cohorts sco ON sco.id = cs.cohort_id
                    WHERE cs.term_id = :plan
                       OR cs.term_id IN (SELECT term_id FROM term_links WHERE portal_term_code = :term)"""),
            {"plan": f"plan:{term}", "term": term},
        )
        .mappings()
        .all()
    )
    # The cohorts whose sets ask each course (9 Dec 2026): a period's shorter sessions are not made
    # up for a course every one of whose cohorts the period says needn't (Foundation Year).
    cohorts: dict[str, dict[str, str]] = defaultdict(dict)
    for row in rows:
        cohorts[row["code"]][row["cohort_id"]] = row["cohort"]
    courses = {row["id"]: row for row in rows if row["component"] in COMPONENTS}
    if not courses:
        return {}
    said: dict[tuple[str, str], dict[str, list[Any]]] = defaultdict(
        lambda: {"asks": [], "ask_lengths": [], "odd_hours": [], "odd_lengths": [], "sections": []}
    )
    for row in courses.values():
        entry = said[(row["code"], row["component"])]
        for kind, odd, value in (("asks", "odd_hours", row["hours"]), ("ask_lengths", "odd_lengths", row["duration"])):
            words, number = _said(value)
            if words and number is None:
                entry[odd].append(words)
            elif words:
                entry[kind].append(number)
    sections: dict[tuple[str, str], list[Any]] = defaultdict(list)
    for cell in connection.execute(
        # With the first day the registrar teaches each part, which puts a section's parts in the
        # order Groups & CRNs lists them: `in_taught_order`.
        text("""SELECT c.course_id, c.group_id, g.label, c.part, c.crn, c.teacher_id, c.teacher,
                       c.hours, c.duration, c.retired, c.not_taught,
                       (SELECT MIN(m.meets_on) FROM term_links t
                        JOIN facility_meetings m ON m.term_code = t.portal_term_code AND m.crn = c.crn
                        WHERE t.term_id = s.term_id) AS starts_on
                FROM group_crns c JOIN scope_groups g ON g.id = c.group_id
                JOIN cohort_scopes s ON s.id = g.scope_id
                WHERE c.course_id = ANY(:ids)"""),
        {"ids": list(courses)},
    ).mappings():
        sections[(cell["course_id"], cell["group_id"])].append(cell)
    split, taught = _sections_said(sections, courses, said)
    figures: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for (code, component), entry in said.items():
        figure = _figure_of(entry)
        counted = taught.get((code, component), {"whole": 0, "split": 0})
        # Whether its groups are taught in parts: every one, some, or none.
        figure["split"] = ("all" if not counted["whole"] else "some") if counted["split"] else ""
        if figure["hours"] or figure["issue"]:
            figures[code][component] = figure
    for (code, component, order), parts in split.items():
        figures[code].setdefault("parts", {})[f"{component}:{order}"] = _part_said(component, order, parts)
    for code, held in cohorts.items():
        figures[code]["cohorts"] = [{"id": key, "name": name} for key, name in sorted(held.items(), key=_by_name)]
    return figures


def _by_name(cohort: tuple[str, str]) -> str:
    return cohort[1]


def _sections_said(
    sections: dict[tuple[str, str], list[Any]],
    courses: dict[str, Any],
    said: dict[tuple[str, str], dict[str, list[Any]]],
) -> tuple[dict[tuple[str, str, int], list[Any]], dict[tuple[str, str], dict[str, int]]]:
    """Each section's word, into what its course's component says; and, of a group taught in
    parts, its parts in order — the Nth of every such group on one row — with how many of a
    component's groups are taught whole and how many in parts.

    A group taught in one stretch beside groups taught in parts follows the part whose hours it
    has (user, 9 Dec 2026): MATH-177's TD 3 is 35 h where TD 1 and TD 2 are 35 h then 30 h, and
    it sat on a row of the whole TD's 65 h, which it doesn't teach, so the lead laid out a TD row
    nobody follows. It is laid out with part 1 instead, its CRN among part 1's — the Semester
    plan reads its classes against those weeks — and is no exception to the whole TD's figure.
    """
    split: dict[tuple[str, str, int], list[Any]] = defaultdict(list)
    taught: dict[tuple[str, str], dict[str, int]] = defaultdict(lambda: {"whole": 0, "split": 0})
    whole: dict[tuple[str, str], list[Any]] = defaultdict(list)
    for (course_id, _group), parts in sections.items():
        # In the order they are taught, as Groups & CRNs numbers them: a tutorial entered second
        # half first has the half taught first as its part 1 here too.
        live = [part for part in in_taught_order(parts) if not part["retired"]]
        if not live or any(part["not_taught"] for part in parts):
            continue
        course = courses[course_id]
        key = (course["code"], course["component"])
        if len(live) == 1:
            whole[key].append(live[0])
            continue
        said[key]["sections"].append(_section_said(course["component"], live))
        taught[key]["split"] += 1
        for order, part in enumerate(live, start=1):
            split[(course["code"], course["component"], order)].append(part)
    # What each part says, before any group taught in one stretch joins it.
    part_hours = {row: _part_said(row[1], row[2], parts)["hours"] for row, parts in split.items()}
    for key, cells in whole.items():
        for cell in cells:
            order = _part_followed(key, cell, part_hours)
            if order:
                split[(*key, order)].append(cell)
                taught[key]["split"] += 1
            else:
                said[key]["sections"].append(_section_said(key[1], [cell]))
                taught[key]["whole"] += 1
    return split, taught


def _part_followed(key: tuple[str, str], cell: Any, part_hours: dict[tuple[str, str, int], float | None]) -> int:
    """The part a group taught in one stretch is laid out with, when others of its course's
    component are taught in parts: the first whose hours are the group's own. 0 for a group
    that says no hours of its own, or the parts' whole — it teaches the whole course."""
    words, own = _said(cell["hours"])
    held = sorted((row[2], hours) for row, hours in part_hours.items() if row[:2] == key)
    if not words or own is None or not held:
        return 0
    figures = [hours for _, hours in held if hours is not None]
    if len(figures) == len(held) and abs(sum(figures) - own) <= SAME_LENGTH:
        return 0
    return next((order for order, hours in held if hours is not None and abs(hours - own) <= SAME_LENGTH), 0)


def _part_said(component: str, order: int, parts: list[Any]) -> dict[str, Any]:
    """The Nth part of a component's groups taught in parts: its hours, which those groups must
    agree on, its own session length where it says one, who teaches it and under which CRNs."""
    hours = [_said(part["hours"]) for part in parts]
    lengths = [_said(part["duration"]) for part in parts]
    agreed, said = _one_of([number for words, number in hours if words and number is not None])
    issue = ""
    if any(words and number is None for words, number in hours):
        agreed, issue = None, f"Part {order}'s hours aren't one number in Groups & CRNs"
    elif agreed is None and said:
        issue = f"The groups' part {order} say {_hours_words(said)}: they must agree"
    elif agreed is None:
        issue = f"Part {order} has no hours in Groups & CRNs yet"
    length, _ = _one_of([number for words, number in lengths if words and number is not None])
    return {
        "hours": agreed,
        # The part's own session length; else the component's, filled in when read.
        "length": length,
        "issue": issue,
        "teachers": [(str(part["teacher_id"] or ""), str(part["teacher"] or "").strip()) for part in parts],
        "groups": sorted({_section_said(component, [part])["label"] for part in parts}),
        "crns": sorted({str(part["crn"]).strip() for part in parts if str(part["crn"] or "").strip()}),
    }


def _section_said(component: str, live: list[Any]) -> dict[str, Any]:
    """A section's own word, its parts together: its hours (None where it says none, "?" where
    they aren't a number), and the session lengths it says."""
    hours = [_said(part["hours"]) for part in live]
    lengths = [_said(part["duration"]) for part in live]
    own: float | str | None = None
    if any(words and number is None for words, number in hours):
        own = "?"
    elif any(words for words, _ in hours):
        own = sum(number or 0.0 for _, number in hours)
    label = str(live[0]["label"] or "").strip()
    return {
        # "TD 3", whether the group is called "3" or "TD 3".
        "label": label if label.upper().startswith(component) else f"{component} {label}".strip(),
        "hours": own,
        "lengths": {number for words, number in lengths if words and number is not None},
        "odd_length": any(words and number is None for words, number in lengths),
    }


def _one_of(values: list[float]) -> tuple[float | None, list[float]]:
    """The one figure a list says, or None and the figures it says instead."""
    distinct = sorted({round(value, 3) for value in values if value})
    return (distinct[0] if len(distinct) == 1 else None), distinct


def _hours_of(entry: dict[str, list[Any]]) -> tuple[float | None, str, str]:
    """The hours: what the course asks, else what its sections agree on — with where they came
    from, or why there are none."""
    if entry["odd_hours"]:
        return None, "", f"What the course asks isn't one number: {', '.join(sorted(entry['odd_hours']))}"
    asked, asks = _one_of(entry["asks"])
    if len(asks) > 1:
        return None, "", f"The sets ask {_hours_words(asks)}: they must agree"
    if asked is not None:
        return asked, "asks", ""
    if any(section["hours"] == "?" for section in entry["sections"]):
        return None, "", "A section's hours aren't one number: set them on what the course asks"
    agreed, said = _one_of([section["hours"] for section in entry["sections"] if isinstance(section["hours"], float)])
    if agreed is None and said:
        return None, "", f"Its sections say {_hours_words(said)}: set the hours on what the course asks"
    return agreed, ("sections" if agreed else ""), ""


def _length_of(entry: dict[str, list[Any]]) -> tuple[float | None, str]:
    """One session's length, the same way: the course's, else the sections' when they agree."""
    if entry["odd_lengths"]:
        odd = ", ".join(sorted(entry["odd_lengths"]))
        return None, f"A session length that isn't one number in what the course asks: {odd}"
    length, lengths = _one_of(entry["ask_lengths"])
    if len(lengths) > 1:
        return None, f"The sets ask sessions of {_hours_words(lengths)}: they must agree"
    if length is not None:
        return length, ""
    length, lengths = _one_of([value for section in entry["sections"] for value in section["lengths"]])
    if length is None and lengths:
        return None, f"Its sections say sessions of {_hours_words(lengths)}: set the length on what the course asks"
    return length, ("" if length else "No session length in Groups & CRNs yet")


def _figure_of(entry: dict[str, list[Any]]) -> dict[str, Any]:
    """One component's figure: hours and length, where they come from, the sections that say
    otherwise (exceptions, never blocking), or why there is none."""
    hours, source, issue = _hours_of(entry)
    if not hours:
        return {"hours": None, "length": None, "issue": issue, "source": "", "exceptions": []}
    length, length_issue = _length_of(entry)
    exceptions = []
    for section in entry["sections"]:
        if section["hours"] == "?":
            exceptions.append(f"{section['label']}: hours that aren't one number")
        elif isinstance(section["hours"], float) and abs(section["hours"] - hours) > SAME_LENGTH:
            exceptions.append(f"{section['label']} says {section['hours']:g} h")
        if length and (section["odd_length"] or any(abs(value - length) > SAME_LENGTH for value in section["lengths"])):
            exceptions.append(f"{section['label']} has sessions of another length")
    return {"hours": hours, "length": length, "issue": length_issue, "source": source, "exceptions": sorted(exceptions)}


def _ordinal(day: object) -> int:
    try:
        return datetime.fromisoformat(str(day)).date().toordinal()
    except ValueError:
        return -1


def _layout(raw: object) -> dict[str, dict[str, int]]:
    """Weeks as kept: {"CM": {"1": 1}}; anything unreadable, none."""
    try:
        held = json.loads(raw or "{}") if isinstance(raw, str) else raw
    except ValueError:
        return {}
    if not isinstance(held, dict):
        return {}
    return {
        key: {str(week): int(count) for week, count in rows.items() if int(count) > 0}
        for key, rows in held.items()
        if ROW_KEY.match(str(key)) and isinstance(rows, dict)
    }


def _session_lengths(value: object) -> list[float]:
    """One week's session lengths as kept: a list, one per session; a single number (as first
    kept) is one length for the week."""
    if isinstance(value, list):
        return [float(hours) for hours in value]
    return [float(value)]  # type: ignore[arg-type]


def _lengths(raw: object) -> dict[str, dict[str, list[float]]]:
    """The weeks whose sessions last other than usual, as kept: {"CM": {"8": [1.5, 3.0]}}, each
    session's length in hours; anything unreadable, none."""
    try:
        held = json.loads(raw or "{}") if isinstance(raw, str) else raw
    except ValueError:
        return {}
    if not isinstance(held, dict):
        return {}
    return {
        key: {str(week): _session_lengths(hours) for week, hours in rows.items()}
        for key, rows in held.items()
        if ROW_KEY.match(str(key)) and isinstance(rows, dict) and rows
    }


def _exams(raw: object) -> dict[str, dict[str, list[int]]]:
    """The sessions that are exams, as kept: {"TD": {"8": [2]}}, each its place among its week's
    sessions from 1; anything unreadable, none."""
    try:
        held = json.loads(raw or "{}") if isinstance(raw, str) else raw
    except ValueError:
        return {}
    if not isinstance(held, dict):
        return {}
    kept: dict[str, dict[str, list[int]]] = {}
    for key, rows in held.items():
        if not ROW_KEY.match(str(key)) or not isinstance(rows, dict):
            continue
        weeks = {
            str(week): sorted({int(place) for place in places if int(place) > 0})
            for week, places in rows.items()
            if isinstance(places, list)
        }
        weeks = {week: places for week, places in weeks.items() if places}
        if weeks:
            kept[key] = weeks
    return kept


def _components(code: str, figures: dict[str, dict[str, dict[str, Any]]]) -> dict[str, dict[str, Any]]:
    """A course's CM, TD and TP as Groups & CRNs has them: hours and a session's length, and
    what stands in the way where it can't say ("No session length in Groups & CRNs yet")."""
    held = figures.get(code.upper(), {})
    return {
        component: {
            "hours": held.get(component, {}).get("hours"),
            "length": held.get(component, {}).get("length"),
            "issue": held.get(component, {}).get("issue", ""),
            # Where the figure comes from: "asks" (the course's row) or "sections" (they agree).
            "source": held.get(component, {}).get("source", ""),
            # The sections whose own figure differs from it: "TD 3 says 45 h".
            "exceptions": held.get(component, {}).get("exceptions", []),
            # Whether its groups are taught in parts, each part then a row of its own: "all", "some" or "".
            "split": held.get(component, {}).get("split", ""),
        }
        for component in COMPONENTS
    }


def _parts(
    code: str,
    figures: dict[str, dict[str, dict[str, Any]]],
    components: dict[str, dict[str, Any]],
    names: dict[str, str],
) -> dict[str, dict[str, Any]]:
    """The parts of a course's groups taught in parts, each a row of its weeks: "CM:1", "CM:2" —
    its hours, its session length (the component's where it says none), who teaches it, and
    the groups and CRNs it is."""
    shown: dict[str, dict[str, Any]] = {}
    for key, part in sorted(figures.get(code.upper(), {}).get("parts", {}).items()):
        component = key.split(":")[0]
        length = part["length"] or components[component]["length"]
        teachers = []
        for teacher_id, typed in part["teachers"]:
            name = names.get(teacher_id, "") if teacher_id else typed
            if name and name not in teachers:
                teachers.append(name)
        issue = part["issue"] or ("" if length else "No session length in Groups & CRNs yet")
        shown[key] = {
            "hours": part["hours"],
            "length": length,
            "issue": issue,
            "teachers": teachers,
            "groups": part["groups"],
            "crns": part["crns"],
        }
    return shown


def _plan(
    row: Any,
    names: dict[str, str],
    figures: dict[str, dict[str, dict[str, Any]]],
    weeks: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """A course's plan for a semester, as every page reads it: its hours from Groups & CRNs, and
    how long its sessions last in the weeks a period shortens them."""
    # The semester's teaching weeks are 1 to `count`; none set, and every week a plan holds is kept.
    count = len(weeks or [])
    return {
        "courseCode": row["course_code"],
        "title": row["title"] or "",
        "coefficient": row["coefficient"] or "",
        # Still on the semester's list of active courses; a plan outlives being taken off it.
        "active": bool(row["active"]),
        "components": (components := _components(row["course_code"], figures)),
        "parts": (parts := _parts(row["course_code"], figures, components, names)),
        # A row's usual session in the weeks a period shortens it (Ramadan, 7 Dec 2026): {"TD": {"3": 1.25}}.
        "shorter": _shortened_lengths(components, parts, weeks or []),
        # The cohorts whose sets ask the course, and the periods whose shorter sessions it needn't
        # make up because every one of them is excused (Foundation Year in Ramadan, 9 Dec 2026).
        "cohorts": (cohorts := figures.get(row["course_code"].upper(), {}).get("cohorts", [])),
        "notMadeUp": _not_made_up(cohorts, weeks or []),
        "hoursUpdatedAt": row["hours_updated_at"] or "",
        "hoursUpdatedBy": name_for(row["hours_updated_by"]) if row["hours_updated_by"] else "",
        "leadId": row["lead_id"] or "",
        "leadName": names.get(row["lead_id"] or "", ""),
        "leadSetAt": row["lead_set_at"] or "",
        "leadSetBy": name_for(row["lead_set_by"]) if row["lead_set_by"] else "",
        # Only the semester's weeks. S2 2026-27 had 17 when its leads laid it out (24 Nov 2026), then
        # 15 (30 Nov): the totals counted sessions the grid had no column for, and a save was refused
        # for them (user, 8 Dec 2026). Left out, unsaid (the user's wish): the next save lets them go.
        "weeks": _in_semester(_layout(row["weeks"]), count),
        # Only the weeks whose sessions last other than the component's usual length.
        "lengths": _in_semester(_lengths(row["lengths"]), count),
        "note": row["note"] or "",
        # Why the weeks run unevenly over the semester, when the lead's step asked.
        "paceReason": row["pace_reason"] or "",
        # In a week holding both, the CM before the TD and TP, and the TD before the TP.
        "cmFirst": bool(row["cm_first"]),
        "tdBeforeTp": bool(row["td_before_tp"]),
        # The sessions that are exams: {"TD": {"8": [2]}}, the second TD session of week 8.
        "exams": _in_semester(_exams(row["exams"]), count),
        "answeredAt": row["answered_at"] or "",
        "answeredBy": (
            names.get(row["lead_id"] or "", "")
            if row["answer_source"] == LEAD
            else (name_for(row["answered_by"]) if row["answered_by"] else "")
        ),
        "answerSource": row["answer_source"] or "",
    }


def _in_semester(by_row: dict[str, dict[str, Any]], count: int) -> dict[str, dict[str, Any]]:
    """A plan's weeks, lengths or exams in the semester's weeks 1 to `count` alone; all of them
    while the semester has no weeks set."""
    if not count:
        return by_row
    kept = {
        row: {week: held for week, held in by_week.items() if int(week) <= count} for row, by_week in by_row.items()
    }
    return {row: by_week for row, by_week in kept.items() if by_week}


_PLANS = """
    SELECT a.course_code, a.title, a.coefficient,
           EXISTS (SELECT 1 FROM active_course_terms t
                   WHERE t.course_code = a.course_code AND t.term_code = :term) AS active,
           p.cm_hours, p.td_hours, p.tp_hours, p.cm_length, p.td_length, p.tp_length,
           coalesce(p.hours_updated_at, '') AS hours_updated_at,
           coalesce(p.hours_updated_by, '') AS hours_updated_by,
           coalesce(p.lead_id, '') AS lead_id, coalesce(p.lead_set_at, '') AS lead_set_at,
           coalesce(p.lead_set_by, '') AS lead_set_by, coalesce(p.weeks, '{}') AS weeks,
           coalesce(p.lengths, '{}') AS lengths,
           coalesce(p.note, '') AS note, coalesce(p.pace_reason, '') AS pace_reason,
           coalesce(p.cm_first, false) AS cm_first, coalesce(p.td_before_tp, false) AS td_before_tp,
           coalesce(p.exams, '{}') AS exams,
           coalesce(p.answered_at, '') AS answered_at,
           coalesce(p.answered_by, '') AS answered_by, coalesce(p.answer_source, '') AS answer_source
    FROM active_courses a
    LEFT JOIN course_plans p ON p.course_code = a.course_code AND p.term_code = :term
    WHERE (EXISTS (SELECT 1 FROM active_course_terms t WHERE t.course_code = a.course_code AND t.term_code = :term)
           OR p.course_code IS NOT NULL)
"""


class CoursePlans:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    # ------------------------------------------------------------------ reading

    @staticmethod
    def _names(connection: Connection) -> dict[str, str]:
        """Every Active teacher's name, as the preferences list writes it."""
        return dict(
            connection.execute(
                text("""SELECT a.id,
                           coalesce(nullif(p.full_name, ''), nullif(a.full_name, ''), a.email, a.id)
                        FROM active_teachers a LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id""")
            ).all()
        )

    def semester(self, term_code: str) -> dict[str, Any]:
        """Every course active in the semester, with its plan — empty for one nobody has
        planned — and the semester's teaching weeks."""
        term = _term(term_code)
        with self.engine.connect() as connection:
            names = self._names(connection)
            rows = connection.execute(text(_PLANS + " ORDER BY a.course_code"), {"term": term}).mappings().all()
            weeks = teaching_weeks(connection, term)
            figures = groups_figures(connection, term)
        return {"termCode": term, "weeks": weeks, "courses": [_plan(row, names, figures, weeks) for row in rows]}

    def course(self, term_code: str, course_code: str, connection: Connection | None = None) -> dict[str, Any]:
        term, code = _term(term_code), _code(course_code)
        if connection is None:
            with self.engine.connect() as fresh:
                return self.course(term, code, fresh)
        row = (
            connection.execute(text(_PLANS + " AND a.course_code = :code"), {"term": term, "code": code})
            .mappings()
            .first()
        )
        if row is None:
            raise UnknownCourse(code)
        return _plan(row, self._names(connection), groups_figures(connection, term), teaching_weeks(connection, term))

    def led_by(self, term_code: str, teacher_id: str) -> dict[str, Any] | None:
        """What a lead's step shows: the courses they lead in the semester and its teaching
        weeks; None for somebody who leads nothing, who never sees the step."""
        term = _term(term_code)
        if not teacher_id:
            return None
        with self.engine.connect() as connection:
            names = self._names(connection)
            rows = (
                connection.execute(
                    text(_PLANS + " AND p.lead_id = :lead ORDER BY a.course_code"), {"term": term, "lead": teacher_id}
                )
                .mappings()
                .all()
            )
            if not rows:
                return None
            weeks = teaching_weeks(connection, term)
            figures = groups_figures(connection, term)
        return {"termCode": term, "weeks": weeks, "courses": [_plan(row, names, figures, weeks) for row in rows]}

    # ------------------------------------------------------------------ writing

    @staticmethod
    def _active(connection: Connection, term: str, code: str) -> None:
        held = connection.execute(
            text("SELECT 1 FROM active_course_terms WHERE course_code = :code AND term_code = :term"),
            {"code": code, "term": term},
        ).first()
        if held is None:
            raise UnknownCourse(code)

    @staticmethod
    def _ensure(connection: Connection, term: str, code: str) -> None:
        connection.execute(
            text("""INSERT INTO course_plans (term_code, course_code) VALUES (:term, :code)
                    ON CONFLICT DO NOTHING"""),
            {"term": term, "code": code},
        )

    def set_hours(self, term_code: str, course_code: str, given: dict[str, Any], actor: str = "") -> dict[str, Any]:
        """Kept for an older page: hours and session lengths are Groups & CRNs' now (23 Nov
        2026), set on the course's rows and sections there, and nothing is taken here."""
        if any(given.get(component) is not None for component in COMPONENTS):
            raise InvalidCoursePlan(
                "A course's hours and session lengths are set in Groups & CRNs: change them on its rows there."
            )
        term, code = _term(term_code), _code(course_code)
        values: dict[str, float | None] = {}
        for component in COMPONENTS:
            if component not in given:
                continue
            entry = given[component] or {}
            hours = _figure(entry.get("hours"), f"{component} hours", MOST_HOURS)
            length = _figure(entry.get("length"), f"A {component} session", LONGEST_SESSION)
            if hours and not length:
                raise InvalidCoursePlan(
                    f"Say how long one {component} session lasts, so its {hours:g} h can be laid out."
                )
            values[f"{component.lower()}_hours"] = hours
            values[f"{component.lower()}_length"] = length if hours else None
        with self.engine.begin() as connection:
            self._active(connection, term, code)
            self._ensure(connection, term, code)
            if values:
                assignments = ", ".join(f"{column} = :{column}" for column in values)
                connection.execute(
                    text(
                        f"UPDATE course_plans SET {assignments}, hours_updated_at = :at, hours_updated_by = :by "  # noqa: S608 - fixed columns
                        "WHERE term_code = :term AND course_code = :code"
                    ),
                    {**values, "at": _now(), "by": actor, "term": term, "code": code},
                )
            return self.course(term, code, connection)

    def set_lead(self, term_code: str, course_code: str, lead_id: str, actor: str = "") -> dict[str, Any]:
        """The teacher who leads the course this semester, picked by a coordinator; "" for nobody."""
        term, code, lead = _term(term_code), _code(course_code), str(lead_id or "").strip()
        with self.engine.begin() as connection:
            self._active(connection, term, code)
            known = connection.execute(text("SELECT 1 FROM active_teachers WHERE id = :id"), {"id": lead}).first()
            if lead and known is None:
                raise InvalidCoursePlan("A course lead is one of the department's Active teachers.")
            self._ensure(connection, term, code)
            connection.execute(
                text("""UPDATE course_plans SET lead_id = :lead, lead_set_at = :at, lead_set_by = :by
                        WHERE term_code = :term AND course_code = :code"""),
                {"lead": lead, "at": _now(), "by": actor, "term": term, "code": code},
            )
            return self.course(term, code, connection)

    def lay_out(  # noqa: PLR0913 - which course, its weeks and note, and who laid them out how
        self,
        term_code: str,
        course_code: str,
        weeks: dict[str, Any],
        note: str | None = None,
        *,
        actor: str = "",
        source: str = COORDINATOR,
        lead_id: str = "",
        lengths: dict[str, Any] | None = None,
        pace_reason: str | None = None,
        exams: dict[str, Any] | None = None,
        cm_first: bool | None = None,
        td_before_tp: bool | None = None,
    ) -> dict[str, Any]:
        """How many sessions of each component fall in each teaching week, and the lead's note.

        By the lead (`source` "lead", with their `lead_id`) only for a course they lead; by a
        coordinator for anybody's. Only the components the course has hours for are kept: the
        lead lays out the coordinators' totals, never one of their own. A week's sessions may
        last other than the usual length (`lengths`, hours by week), which the totals count, and
        some may be exams (`exams`); the order of a week's kinds is `cm_first` and `td_before_tp`.
        Left out (None), the exams and the order stay as they were.
        """
        return self.lay_out_all(
            term_code,
            [
                {
                    "courseCode": course_code,
                    "weeks": weeks,
                    "note": note,
                    "lengths": lengths or {},
                    "paceReason": pace_reason,
                    "exams": exams,
                    "cmFirst": cm_first,
                    "tdBeforeTp": td_before_tp,
                }
            ],
            actor=actor,
            source=source,
            lead_id=lead_id,
        )[0]

    def lay_out_all(
        self,
        term_code: str,
        layouts: list[dict[str, Any]],
        *,
        actor: str = "",
        source: str = COORDINATOR,
        lead_id: str = "",
    ) -> list[dict[str, Any]]:
        """Several courses laid out at once, all or none: a lead's step saves every course they lead."""
        term = _term(term_code)
        saved = []
        with self.engine.begin() as connection:
            count = len(teaching_weeks(connection, term))
            for given in layouts:
                code = _code(given.get("courseCode", ""))
                self._active(connection, term, code)
                current = self.course(term, code, connection)
                if source == LEAD and (not lead_id or current["leadId"] != lead_id):
                    raise NotTheLead(code)
                try:
                    layout = self._checked_layout(given.get("weeks") or {}, current, count)
                    lengths = self._checked_lengths(given.get("lengths") or {}, current, layout)
                    # Left out, the exams stay as they were, as far as their weeks keep their sessions.
                    said = given.get("exams")
                    exams = self._checked_exams(
                        current["exams"] if said is None else said, current, layout, strict=said is not None
                    )
                except InvalidCoursePlan as exc:
                    # Said with the course's code when the lead's step sends several.
                    if len(layouts) > 1:
                        raise InvalidCoursePlan(f"{code}: {exc}") from exc
                    raise
                note = given.get("note")
                # Why the weeks run unevenly: the lead's step asks for it then, and sends "" once
                # they are even again. Left out, it stays as it was.
                reason = given.get("paceReason")
                cm_first, td_before_tp = given.get("cmFirst"), given.get("tdBeforeTp")
                self._ensure(connection, term, code)
                connection.execute(
                    text("""UPDATE course_plans SET weeks = :weeks, lengths = :lengths, note = :note,
                                pace_reason = :reason, exams = :exams, cm_first = :cm_first,
                                td_before_tp = :td_before_tp, answered_at = :at, answered_by = :by,
                                answer_source = :source
                            WHERE term_code = :term AND course_code = :code"""),
                    {
                        "weeks": json.dumps(layout),
                        "lengths": json.dumps(lengths),
                        "note": current["note"] if note is None else _words(note, NOTE_LENGTH),
                        "reason": current["paceReason"] if reason is None else _words(reason, NOTE_LENGTH),
                        "exams": json.dumps(exams),
                        "cm_first": current["cmFirst"] if cm_first is None else bool(cm_first),
                        "td_before_tp": current["tdBeforeTp"] if td_before_tp is None else bool(td_before_tp),
                        "at": _now(),
                        "by": actor,
                        "source": source,
                        "term": term,
                        "code": code,
                    },
                )
                saved.append(self.course(term, code, connection))
        return saved

    @staticmethod
    def _held(current: dict[str, Any], key: str) -> dict[str, Any] | None:
        """A row's hours and session length: a component's, or a part's of it; None for neither."""
        match = ROW_KEY.match(str(key))
        if not match:
            raise InvalidCoursePlan(f"A course's sessions are CM, TD or TP, or a part of one, not {key}.")
        return current["components"][key] if not match.group(2) else current.get("parts", {}).get(key)

    @staticmethod
    def _checked_layout(weeks: dict[str, Any], current: dict[str, Any], count: int) -> dict[str, dict[str, int]]:
        layout: dict[str, dict[str, int]] = {}
        for component, by_week in (weeks or {}).items():
            held = CoursePlans._held(current, component)
            if not held or not held["hours"]:
                # Not the course's: Groups & CRNs gives it no hours.
                continue
            kept: dict[str, int] = {}
            for week, sessions in (by_week or {}).items():
                try:
                    number, many = int(str(week)), int(sessions)
                except (TypeError, ValueError) as exc:
                    raise InvalidCoursePlan("Each week holds a whole number of sessions.") from exc
                if many == 0:
                    continue
                if not count:
                    raise InvalidCoursePlan("The semester's teaching weeks are not set yet: nothing can be laid out.")
                if not 1 <= number <= count:
                    raise InvalidCoursePlan(f"The semester's teaching weeks are 1 to {count}.")
                if not 0 < many <= MOST_SESSIONS:
                    raise InvalidCoursePlan(f"A week holds between 0 and {MOST_SESSIONS} {component} sessions.")
                kept[str(number)] = many
            if kept and not held["length"]:
                raise InvalidCoursePlan(
                    f"The {_row_words(component)} has no session length in Groups & CRNs yet, so it can't be laid out."
                )
            if kept:
                layout[component] = dict(sorted(kept.items(), key=lambda item: int(item[0])))
        return layout

    @staticmethod
    def _checked_lengths(
        lengths: dict[str, Any], current: dict[str, Any], layout: dict[str, dict[str, int]]
    ) -> dict[str, dict[str, list[float]]]:
        """The weeks whose sessions last other than usual, each session its own length: only weeks
        that have sessions, a length for each of them (one number stands for all), and only where
        one differs from the component's usual length."""
        kept: dict[str, dict[str, list[float]]] = {}
        for component, by_week in (lengths or {}).items():
            held = CoursePlans._held(current, component)
            usual = held["length"] if held else None
            for week, given in (by_week or {}).items():
                count = layout.get(component, {}).get(str(week), 0)
                if not count:
                    continue
                said = given if isinstance(given, list) else [given] * count
                if len(said) != count:
                    raise InvalidCoursePlan(
                        f"Week {week} has {count} {component} session{'s' if count != 1 else ''}: "
                        "say how long each one lasts."
                    )
                session_lengths = []
                for hours in said:
                    length = _figure(hours, f"A {component} session in week {week}", LONGEST_SESSION)
                    if length is None:
                        raise InvalidCoursePlan(
                            f"A {component} session in week {week} lasts some hours, like 3 or 1.5."
                        )
                    session_lengths.append(length)
                if usual is not None and all(abs(length - usual) < SAME_LENGTH for length in session_lengths):
                    continue
                kept.setdefault(component, {})[str(int(str(week)))] = session_lengths
        return {
            component: dict(sorted(weeks.items(), key=lambda item: int(item[0]))) for component, weeks in kept.items()
        }


    @staticmethod
    def _checked_exams(
        exams: dict[str, Any], current: dict[str, Any], layout: dict[str, dict[str, int]], *, strict: bool
    ) -> dict[str, dict[str, list[int]]]:
        """The sessions that are exams, each its place among its week's sessions from 1. Said by
        the page (`strict`), an exam must be one of its week's sessions; kept from before, an
        exam whose week lost that session goes with it, as a week's own lengths do."""
        kept: dict[str, dict[str, list[int]]] = {}
        for key, by_week in (exams or {}).items():
            CoursePlans._held(current, key)
            for week, places in (by_week or {}).items():
                try:
                    number = int(str(week))
                    said = sorted({int(place) for place in (places or [])})
                except (TypeError, ValueError) as exc:
                    raise InvalidCoursePlan("An exam is one of its week's sessions: the first, the second…") from exc
                count = layout.get(key, {}).get(str(number), 0)
                fitting = [place for place in said if 1 <= place <= count]
                if strict and len(fitting) != len(said):
                    raise InvalidCoursePlan(
                        f"Week {number} has {count} {_row_words(key)} session{'s' if count != 1 else ''}: "
                        "an exam is one of them."
                    )
                if fitting:
                    kept.setdefault(key, {})[str(number)] = fitting
        return {key: dict(sorted(weeks.items(), key=lambda item: int(item[0]))) for key, weeks in kept.items()}


def _row_words(key: str) -> str:
    """"CM", or "CM part 2" for a part's row."""
    return key.replace(":", " part ")
