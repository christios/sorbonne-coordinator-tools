"""The Semester plan's slots, compactly: one row per weekly class, for reading rather than drawing.

The plan as the calendar reads it holds every dated class of every week, well over a million
characters for a semester, which Claude's connector cuts at 120,000: Lama's Claude found no slots at
all (18 Dec 2026). This says the same placements once per weekly class, with the weeks it meets,
the single weeks moved elsewhere, how many weekly classes start in each slot, and what is still to
place. It can be narrowed to a cohort, a course, a teacher, a day or a room.
"""

from __future__ import annotations

from collections import Counter
from typing import Any

DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
COLUMNS = (
    "day", "start", "end", "course", "type", "group", "crn", "teacher", "room", "weeks", "classes", "cohorts", "moved",
)


def weeks_said(weeks: list[int]) -> str:
    """1, 2, 3, 5 as "1–3, 5"."""
    runs: list[str] = []
    ordered = sorted(set(weeks))
    start = previous = None
    for week in [*ordered, None]:
        if week is not None and previous is not None and week == previous + 1:
            previous = week
            continue
        if start is not None:
            runs.append(str(start) if start == previous else f"{start}–{previous}")
        start = previous = week
    return ", ".join(runs)


def _day(weekday: Any) -> str:
    try:
        return DAYS[int(weekday) - 1]
    except (TypeError, ValueError, IndexError):
        return str(weekday)


def _has(value: str, wanted: str) -> bool:
    return not wanted or wanted.casefold() in value.casefold()


def slots_of(  # noqa: PLR0913 - one keyword per way of narrowing
    plan: dict[str, Any],
    *,
    cohort: str = "",
    course: str = "",
    teacher: str = "",
    day: str = "",
    room: str = "",
) -> dict[str, Any]:
    sections = {section["id"]: section for section in plan.get("sections", [])}
    classes_of: dict[str, list[dict[str, Any]]] = {}
    for one in plan.get("classes", []):
        classes_of.setdefault(one["seriesId"], []).append(one)

    def cohorts(section: dict[str, Any]) -> list[str]:
        named = sorted({place["cohort"] for place in section.get("places", []) if place.get("cohort")})
        return named or list(section.get("programmes", []))

    def wanted(section: dict[str, Any], *, teacher_name: str = "", room_name: str = "", day_name: str = "") -> bool:
        return (
            (not cohort or any(_has(name, cohort) for name in [*cohorts(section), *section.get("programmes", [])]))
            and (not course or _has(section.get("courseCode", ""), course) or _has(section.get("title", ""), course))
            and _has(teacher_name, teacher)
            and _has(room_name, room)
            and (not day or day_name.casefold().startswith(day.strip().casefold()[:3]))
        )

    rows: list[list[Any]] = []
    for series in plan.get("series", []):
        section = sections.get(series["sectionId"])
        if section is None:
            continue
        held = classes_of.get(series["id"], [])
        teacher_name = series.get("teacherName") or next(
            (one["teacherName"] for one in held if one.get("teacherName")), section.get("teacherName") or ""
        )
        room_name = series.get("room") or next((one["room"] for one in held if one.get("room")), "")
        day_name = _day(series.get("weekday"))
        if not wanted(section, teacher_name=teacher_name, room_name=room_name, day_name=day_name):
            continue
        moved = [
            f"week {one['week']}: {_day(one['weekday'])} {one['meetsOn']} {one['startsAt']}–{one['endsAt']}"
            for one in held
            if one.get("moved")
        ]
        rows.append([
            day_name,
            series["startsAt"],
            series["endsAt"],
            section.get("courseCode", ""),
            section.get("component", ""),
            section.get("groupLabel", ""),
            section.get("crn", ""),
            teacher_name,
            room_name,
            weeks_said(series.get("weeks", [])),
            len(held),
            ", ".join(cohorts(section)),
            "; ".join(moved),
        ])
    rows.sort(key=lambda row: (DAYS.index(row[0]) if row[0] in DAYS else 9, row[1], row[3], row[5]))

    placed = {series["sectionId"] for series in plan.get("series", [])}
    to_place = [
        [
            section.get("courseCode", ""),
            section.get("component", ""),
            section.get("groupLabel", ""),
            section.get("crn", ""),
            section.get("hoursSaid") or section.get("hours") or "",
        ]
        for section in plan.get("sections", [])
        # Narrowed by teacher, room or day, it names placed classes only: these have none of those yet.
        if not (teacher or room or day)
        and section["id"] not in placed
        and not section.get("gone")
        and not section.get("untimed")
        and wanted(section)
    ]
    return {
        "semester": plan.get("name", ""),
        "termCode": plan.get("termCode", ""),
        "weekOne": plan.get("weekOne", ""),
        "weeks": plan.get("weeks"),
        "columns": list(COLUMNS),
        "slots": rows,
        # How many weekly classes start at each day and hour: the spread across the week.
        "perSlot": dict(Counter(f"{row[0]} {row[1]}" for row in rows)),
        "perDay": dict(Counter(row[0] for row in rows)),
        "notYetPlaced": {"columns": ["course", "type", "group", "crn", "hours"], "rows": to_place},
    }
