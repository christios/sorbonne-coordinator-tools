"""A semester planned on a calendar before the registrar books it."""

from __future__ import annotations

from collections.abc import Iterator
import json

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import text

from sorbonne.api import semester_plans as api
from sorbonne.main import app
from sorbonne.services import auth_gate
from sorbonne.services.engine import engine_for
from sorbonne.services.semester_plans import PlanStore, teaching_mondays
from sorbonne.services.student_database import StudentDatabase
from sorbonne.services.staff_auth import StaffUser
from tests.conftest import TEST_DATABASE_URL

AT = "/api/v1/plans"
TERM = "262720"


SEMESTER = f"plan:{TERM}"


class Groups:
    """Groups & CRNs for the plan's semester, written the way that page keeps it."""

    def __init__(self, store: PlanStore) -> None:
        self.engine = store.engine

    def _insert(self, table: str, **values: object) -> str:
        columns = ", ".join(values)
        marks = ", ".join(f":{key}" for key in values)
        with self.engine.begin() as connection:
            connection.execute(text(f"INSERT INTO {table} ({columns}) VALUES ({marks})"), values)  # noqa: S608
        return str(values.get("id", ""))

    def cohort(self, name: str) -> str:
        return self._insert(
            "student_cohorts", id=f"plan-test-{name}", name=name, created_at="2026-11-05", updated_at="2026-11-05"
        )

    def set(self, cohort: str, code: str, **fields: object) -> str:
        return self._insert(
            "cohort_scopes", id=f"{cohort}-{code}", cohort_id=cohort, code=code, term_id=SEMESTER, **fields
        )

    def course(self, scope: str, code: str, name: str = "", component: str = "", **fields: object) -> str:
        return self._insert(
            "scope_courses", id=f"{scope}-{code}", scope_id=scope, code=code, name=name, component=component, **fields
        )

    def group(self, scope: str, label: str, **fields: object) -> str:
        return self._insert("scope_groups", id=f"{scope}-g{label}", scope_id=scope, label=label, **fields)

    def major(self, group: str, program: str) -> str:
        return self._insert("group_majors", id=f"{group}-{program}", group_id=group, program=program)

    def cell(self, group: str, course: str, crn: str = "", **fields: object) -> None:
        self._insert("group_crns", group_id=group, course_id=course, crn=crn, **fields)

    def change(self, sql: str, **values: object) -> None:
        with self.engine.begin() as connection:
            connection.execute(text(sql), values)


@pytest.fixture
def plans() -> Iterator[PlanStore]:
    store = PlanStore(engine_for(TEST_DATABASE_URL))

    def clear() -> None:
        with store.engine.begin() as connection:
            connection.execute(text("DELETE FROM plan_terms"))
            connection.execute(text("DELETE FROM term_links WHERE term_id LIKE 'plan:%'"))
            connection.execute(text("DELETE FROM term_weeks WHERE term_id LIKE 'plan:%'"))
            connection.execute(text("DELETE FROM student_cohorts WHERE id LIKE 'plan-test-%'"))

    clear()
    # Cleared after too: a semester left dated here would be another test file's calendar.
    yield store
    clear()


@pytest.fixture
def groups(plans: PlanStore) -> Groups:
    return Groups(plans)


@pytest.fixture
def client(plans: PlanStore) -> TestClient:
    app.dependency_overrides[api.get_plans] = lambda: plans
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(api.get_plans, None)


@pytest.fixture
def section(client: TestClient, groups: Groups) -> dict:
    """Second semester 2026-27: Week 1 is 11 January 2027, the week of 15 February is a break.

    Foundation Year's lecture group A is taught Elements of Calculus, CRN 22229, by Bilal Maaz.
    """
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    settled = client.put(
        f"{AT}/{TERM}/settings",
        json={
            "name": "Semester 2 2026-27",
            "weekOne": "2027-01-13",
            "weeks": 14,
            "without": ["2027-02-17"],
            "holidays": [{"date": "2027-01-19", "label": "A holiday"}],
        },
    )
    assert settled.status_code == 200, settled.text
    fys = groups.cohort("FYS-S2")
    lectures = groups.set(fys, "CM")
    calculus = groups.course(lectures, "math-002", "Elements of Calculus", "CM")
    groups.cell(groups.group(lectures, "A"), calculus, "22229", teacher="Bilal Maaz", hours="60", duration="1.5")
    return next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "22229")


def place(client: TestClient, section: dict, **fields) -> dict:
    body = {
        "sectionId": section["id"],
        "weekday": 2,
        "startsAt": "08:30",
        "endsAt": "10:00",
        "room": "5.111",
        "weeks": [1, 2, 3],
        **fields,
    }
    made = client.post(f"{AT}/{TERM}/series", json=body)
    assert made.status_code == 201, made.text
    return made.json()


def classes(client: TestClient) -> list[tuple[str, str, str]]:
    plan = client.get(f"{AT}/{TERM}").json()
    return [(entry["meetsOn"], entry["startsAt"], entry["room"]) for entry in plan["classes"]]


def test_teaching_weeks_count_from_the_week_of_week_one_and_skip_the_breaks():
    mondays = teaching_mondays("2027-01-13", ["2027-02-15"], 14)
    assert mondays[1].isoformat() == "2027-01-11"
    assert mondays[5].isoformat() == "2027-02-08"
    # The break week takes no number: Week 6 is the week after it.
    assert mondays[6].isoformat() == "2027-02-22"


def test_a_series_is_dated_from_the_semesters_weeks_and_a_holiday_takes_its_class_away(client, section):
    place(client, section)
    plan = client.get(f"{AT}/{TERM}").json()
    assert [entry["meetsOn"] for entry in plan["classes"]] == ["2027-01-12", "2027-01-26"]
    assert [(entry["meetsOn"], entry["holiday"]) for entry in plan["skipped"]] == [("2027-01-19", "A holiday")]
    # The section's own teacher, since the series names nobody else.
    assert {entry["teacherName"] for entry in plan["classes"]} == {"Bilal Maaz"}
    assert plan["sections"][0]["courseCode"] == "MATH-002"


def test_moving_week_one_moves_every_class(client, section):
    place(client, section, weeks=[1])
    settled = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "weekOne": "2027-01-20", "weeks": 14})
    assert settled.json()["classes"][0]["meetsOn"] == "2027-01-19"


def test_one_class_of_a_series_moves_on_its_own_and_moving_it_back_undoes_it(client, section):
    series = place(client, section)
    moved = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "one", "week": 3, "revision": series["revision"], "changes": {"weekday": 4, "room": "5.104"}},
    )
    assert moved.status_code == 200, moved.text
    assert classes(client) == [("2027-01-12", "08:30", "5.111"), ("2027-01-28", "08:30", "5.104")]
    assert client.get(f"{AT}/{TERM}").json()["classes"][1]["moved"] is True

    back = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={
            "scope": "one",
            "week": 3,
            "revision": moved.json()["revision"],
            "changes": {"weekday": 2, "room": "5.111"},
        },
    )
    assert back.json()["moves"] == []


def test_this_and_following_cuts_the_series_in_two(client, section):
    series = place(client, section, weeks=[1, 2, 3, 4, 5])
    client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "one", "week": 4, "revision": 1, "changes": {"room": "4.021"}},
    )
    later = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "following", "week": 3, "revision": 2, "changes": {"startsAt": "10:15", "endsAt": "11:45"}},
    )
    assert later.status_code == 200, later.text
    assert later.json()["weeks"] == [3, 4, 5]
    plan = client.get(f"{AT}/{TERM}").json()
    assert sorted(each["weeks"] for each in plan["series"]) == [[1, 2], [3, 4, 5]]
    # The week moved on its own was in the part that changed, so it follows the change.
    assert [entry["room"] for entry in plan["classes"] if entry["week"] == 4] == ["5.111"]
    assert [entry["startsAt"] for entry in plan["classes"]] == ["08:30", "10:15", "10:15", "10:15"]


def test_changing_the_whole_series_puts_the_weeks_moved_on_their_own_back_in_line(client, section):
    series = place(client, section)
    client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "one", "week": 2, "revision": 1, "changes": {"weekday": 3}},
    )
    every = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "all", "revision": 2, "changes": {"weekday": 5}},
    )
    assert every.json()["moves"] == []
    assert {entry["weekday"] for entry in client.get(f"{AT}/{TERM}").json()["classes"]} == {5}


def test_a_change_made_against_an_old_revision_is_refused_and_says_so(client, section):
    series = place(client, section)
    first = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "all", "revision": 1, "changes": {"room": "5.104"}},
    )
    assert first.status_code == 200
    late = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "all", "revision": 1, "changes": {"room": "4.021"}},
    )
    assert late.status_code == status.HTTP_409_CONFLICT
    assert "since you opened it" in late.json()["detail"]


def test_deleting_one_the_following_or_all_classes(client, section):
    series = place(client, section, weeks=[1, 2, 3, 4])
    path = f"{AT}/{TERM}/series/{series['id']}"
    assert client.delete(path, params={"scope": "one", "week": 2, "revision": 1}).status_code == 204
    assert client.get(f"{AT}/{TERM}").json()["series"][0]["weeks"] == [1, 3, 4]
    assert client.delete(path, params={"scope": "following", "week": 3, "revision": 2}).status_code == 204
    assert client.get(f"{AT}/{TERM}").json()["series"][0]["weeks"] == [1]
    assert client.delete(path, params={"scope": "all", "revision": 3}).status_code == 204
    assert client.get(f"{AT}/{TERM}").json()["series"] == []


def test_a_class_is_checked_before_it_is_placed(client, section):
    refused = client.post(
        f"{AT}/{TERM}/series",
        json={"sectionId": section["id"], "weekday": 2, "startsAt": "10:00", "endsAt": "09:00", "weeks": [1]},
    )
    assert refused.status_code == 422
    assert "ends after it starts" in refused.json()["detail"]
    beyond = client.post(
        f"{AT}/{TERM}/series",
        json={"sectionId": section["id"], "weekday": 2, "startsAt": "08:30", "endsAt": "10:00", "weeks": [15]},
    )
    assert "teaching weeks are 1 to 14" in beyond.json()["detail"]


def test_the_classes_to_place_are_each_group_of_a_set_taught_each_of_its_courses(client, groups, section):
    l2 = groups.cohort("L2-S2")
    tutorials = groups.set(l2, "TD")
    algebra = groups.course(tutorials, "MATH-224", "Algebra 2", "TD", hours="30")
    waves = groups.course(tutorials, "PHYS-213", "Waves", "TD")
    maths = groups.group(tutorials, "Mathematics")
    physics = groups.group(tutorials, "Physics")
    # The mathematicians are not taught Waves; the physicists' Algebra is handed over halfway.
    groups.cell(maths, waves, not_taught=True, major_id=groups.major(maths, "MATH"))
    groups.cell(physics, algebra, "24001", teacher="Samar Ghantous", part=1)
    groups.cell(physics, algebra, "24002", teacher="Rana Shabaneh", part=2)
    groups.cell(physics, waves, "24003", retired=True)

    plan = client.get(f"{AT}/{TERM}").json()
    l2_classes = [
        (each["courseCode"], each["groupLabel"], each["crn"], each["teacherName"], each["hours"], each["programmes"])
        for each in plan["sections"]
        if each["programmes"] == ["L2-S2"]
    ]
    assert l2_classes == [
        # A class before it has a CRN, with the hours its course asks for.
        ("MATH-224", "TD Mathematics", "", "", 30.0, ["L2-S2"]),
        # Each half of a handed-over section, with its own CRN and teacher.
        ("MATH-224", "TD Physics", "24001", "Samar Ghantous", 30.0, ["L2-S2"]),
        ("MATH-224", "TD Physics", "24002", "Rana Shabaneh", 30.0, ["L2-S2"]),
    ]
    # Each class says whose majors it is for: the sub-rows it teaches.
    maths_algebra = next(each for each in plan["sections"] if each["groupLabel"] == "TD Mathematics")
    assert maths_algebra["places"][0]["majors"] == ["MATH"]
    # Each class names the Groups & CRNs cell it is, so a row there finds its class (17 Dec 2026).
    halves = {each["crn"]: each["cells"] for each in plan["sections"] if each["crn"] in ("24001", "24002")}
    assert halves == {"24001": [f"{physics}|{algebra}||1"], "24002": [f"{physics}|{algebra}||2"]}
    # Read again, nothing is added twice.
    assert len(client.get(f"{AT}/{TERM}").json()["sections"]) == len(plan["sections"])
    calculus = next(each for each in plan["sections"] if each["crn"] == "22229")
    assert (calculus["teacherName"], calculus["hours"], calculus["duration"]) == ("Bilal Maaz", 60.0, "1.5")


def test_one_crn_carried_by_two_cohorts_is_one_class_taught_to_both(client, groups, section):
    l1 = groups.cohort("L1-S2")
    lectures = groups.set(l1, "CM")
    calculus = groups.course(lectures, "MATH-002", "Elements of Calculus", "CM")
    groups.cell(groups.group(lectures, "1"), calculus, "22229")
    shared = [each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "22229"]
    assert len(shared) == 1
    assert shared[0]["programmes"] == ["FYS-S2", "L1-S2"]
    assert [place["cohort"] for place in shared[0]["places"]] == ["FYS-S2", "L1-S2"]


def test_a_class_says_the_groups_it_goes_with_two_links_up(client, groups, section):
    # Foundation Year (18 Dec 2026): TD linked to CM, TD-RDNS linked to TD.
    fys = groups.cohort("FYS-deep")
    cm = groups.set(fys, "CM")
    cm_a, cm_b = groups.group(cm, "A"), groups.group(cm, "B")
    td = groups.set(fys, "TD", kind="nested", parent_scope_id=cm)
    td_4 = groups.group(td, "4", parent_group_ids=json.dumps([cm_a]))
    groups.group(td, "3", parent_group_ids=json.dumps([cm_b]))
    rdns = groups.set(fys, "TD-RDNS", kind="nested", parent_scope_id=td)
    calculus = groups.course(rdns, "math-002", "Calculus", "TD")
    groups.cell(groups.group(rdns, "4", parent_group_ids=json.dumps([td_4])), calculus, "24600")
    place = next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "24600")["places"][0]
    assert place["ancestors"] == {td: [td_4], cm: [cm_a]}


def test_a_class_says_the_groups_its_group_is_never_at_the_same_time_as(client, groups, section):
    fys = groups.cohort("FYS-apart")
    tutorials = groups.set(fys, "TD")
    three = groups.group(tutorials, "3")
    readiness = groups.set(fys, "TD-RDNS")
    four = groups.group(readiness, "4", not_with=json.dumps([three]))
    groups.cell(four, groups.course(readiness, "scen-102", "Readiness", "TD"), "24131")
    place = next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "24131")["places"][0]
    assert place["notWith"] == [three]


def internship_classes(client: TestClient) -> list[dict]:
    return [each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["courseCode"] == "SCEN-301"]


def test_a_class_whose_course_needs_no_slot_is_marked_and_a_section_may_differ(client, groups, section):
    # An internship: no slot on the plan for any group of it, but group B's is timetabled after all.
    fys = groups.cohort("FYS-untimed")
    projects = groups.set(fys, "PRJ")
    internship = groups.course(projects, "scen-301", "Internship", "PRJ", timetabled="no")
    groups.cell(groups.group(projects, "A"), internship, "24500")
    groups.cell(groups.group(projects, "B"), internship, "24501", timetabled="yes")
    groups.group(projects, "C")
    found = {each["groupLabel"]: each["untimed"] for each in internship_classes(client)}
    assert found == {"PRJ A": True, "PRJ B": False, "PRJ C": True}
    # The course timetabled again: every class of it follows but B's, which says its own.
    groups.change("UPDATE scope_courses SET timetabled = '' WHERE id = :id", id=internship)
    groups.change("UPDATE group_crns SET timetabled = 'no' WHERE crn = '24501'")
    found = {each["groupLabel"]: each["untimed"] for each in internship_classes(client)}
    assert found == {"PRJ A": False, "PRJ B": True, "PRJ C": False}


def test_a_crn_entered_later_keeps_the_class_where_it_was_placed(client, groups, section):
    l3 = groups.cohort("L3-S2")
    lab = groups.set(l3, "TP")
    optics = groups.course(lab, "PHYS-310", "Optics", "TP")
    group = groups.group(lab, "1")
    waiting = next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["courseCode"] == "PHYS-310")
    place(client, waiting)
    groups.cell(group, optics, "24500", teacher="Ahmed Menaa")
    plan = client.get(f"{AT}/{TERM}").json()
    now = next(each for each in plan["sections"] if each["courseCode"] == "PHYS-310")
    assert (now["id"], now["crn"], now["teacherName"]) == (waiting["id"], "24500", "Ahmed Menaa")
    assert {entry["sectionId"] for entry in plan["classes"]} >= {waiting["id"]}


def _physics_in_td_4(client, groups) -> tuple[str, str, str, dict]:
    """FYS tutorials TD 1 and TD 4; PHYS-008 is CRN 23929 in TD 4, placed."""
    tutorials = groups.set("plan-test-FYS-S2", "TD")
    physics = groups.course(tutorials, "PHYS-008", "Physics tutorials", "TD")
    one, four = groups.group(tutorials, "1"), groups.group(tutorials, "4")
    groups.cell(four, physics, "23929", teacher="Ahmed Menaa")
    moving = next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "23929")
    place(client, moving)
    return physics, one, four, moving


def _physics(client) -> tuple[list[tuple], dict]:
    plan = client.get(f"{AT}/{TERM}").json()
    rows = [
        (each["id"], each["crn"], each["groupLabel"], each["gone"], each.get("crnKept", False))
        for each in plan["sections"]
        if each["courseCode"] == "PHYS-008"
    ]
    return rows, plan


def test_a_crn_cleared_on_its_way_to_another_group_keeps_its_placements_when_read_in_between(client, groups, section):
    """The order Christian was warned off (16 Dec 2026): TD 4's CRN cleared first, the plan read, then
    the CRN entered on TD 1. The placed class follows its CRN; TD 1's empty class never takes it."""
    physics, one, four, moving = _physics_in_td_4(client, groups)
    groups.change("UPDATE group_crns SET crn = '' WHERE group_id = :g", g=four)
    rows, _ = _physics(client)
    # TD 4 still taught: the placed class keeps CRN 23929, said to be no longer on Groups & CRNs.
    assert (moving["id"], "23929", "TD 4", False, True) in rows
    assert sorted(row[2] for row in rows) == ["TD 1", "TD 4"]

    groups.cell(one, physics, "23929", teacher="Ahmed Menaa")
    rows, plan = _physics(client)
    # The CRN on TD 1 takes the placed class along; TD 4, still taught, is a new class to place.
    assert (moving["id"], "23929", "TD 1", False, False) in rows
    assert [row[1:4] for row in rows if row[0] != moving["id"]] == [("", "TD 4", False)]
    assert {entry["sectionId"] for entry in plan["classes"]} >= {moving["id"]}

    groups.change("UPDATE group_crns SET not_taught = true WHERE group_id = :g", g=four)
    rows, _ = _physics(client)
    assert rows == [(moving["id"], "23929", "TD 1", False, False)]


def test_a_crn_moved_in_any_order_takes_its_placements_to_the_new_group(client, groups, section):
    """TD 4 marked not taught before the CRN reaches TD 1: the placed class waits, gone, with its CRN,
    and comes back on TD 1 when the CRN does."""
    physics, one, four, moving = _physics_in_td_4(client, groups)
    groups.change("UPDATE group_crns SET crn = '' WHERE group_id = :g", g=four)
    client.get(f"{AT}/{TERM}")
    groups.change("UPDATE group_crns SET not_taught = true WHERE group_id = :g", g=four)
    rows, _ = _physics(client)
    assert (moving["id"], "23929", "TD 4", True, False) in rows

    groups.cell(one, physics, "23929", teacher="Ahmed Menaa")
    rows, plan = _physics(client)
    assert rows == [(moving["id"], "23929", "TD 1", False, False)]
    teacher = next(each["teacherName"] for each in plan["sections"] if each["id"] == moving["id"])
    assert teacher == "Ahmed Menaa"


def _ahmed(groups) -> None:
    groups.change("DELETE FROM active_teachers WHERE id = 'plan-test-ahmed'")
    groups.change(
        "INSERT INTO active_teachers (id, full_name, added_at) VALUES ('plan-test-ahmed', 'Ahmed Menaa', 'x')"
    )


def test_a_crn_entered_on_a_group_nobody_teaches_brings_its_teacher_along(client, groups, section):
    """"Carry the teacher" (16 Dec 2026): from the group the CRN is still on, in the safe order."""
    _ahmed(groups)
    tutorials = groups.set("plan-test-FYS-S2", "TD")
    physics = groups.course(tutorials, "PHYS-008", "Physics tutorials", "TD")
    one, four = groups.group(tutorials, "1"), groups.group(tutorials, "4")
    groups.cell(four, physics, "23929", teacher_id="plan-test-ahmed")
    database = StudentDatabase(TEST_DATABASE_URL)
    assert database.set_cell(group_id=one, course_id=physics, crn="23929") == "plan-test-ahmed"
    # Saved again as it is, it brings nothing; and a group with its own teacher keeps them.
    assert database.set_cell(group_id=one, course_id=physics, crn="23929") == ""
    two = groups.group(tutorials, "2")
    groups.cell(two, physics, "", teacher="Somebody Else")
    # The section dialog sends the name written on the row along with the CRN.
    assert database.set_cell(group_id=two, course_id=physics, crn="23929", teacher="Somebody Else") == ""
    with database.engine.connect() as connection:
        teachers = dict(
            connection.execute(
                text("SELECT group_id, coalesce(nullif(teacher_id, ''), teacher) FROM group_crns WHERE course_id = :c"),
                {"c": physics},
            ).all()
        )
    assert teachers == {four: "plan-test-ahmed", one: "plan-test-ahmed", two: "Somebody Else"}


def test_a_crn_cleared_before_it_reaches_its_new_group_brings_its_teacher_from_the_plan(client, groups, section):
    _ahmed(groups)
    tutorials = groups.set("plan-test-FYS-S2", "TD")
    physics = groups.course(tutorials, "PHYS-008", "Physics tutorials", "TD")
    one, four = groups.group(tutorials, "1"), groups.group(tutorials, "4")
    groups.cell(four, physics, "23929", teacher_id="plan-test-ahmed")
    moving = next(each for each in client.get(f"{AT}/{TERM}").json()["sections"] if each["crn"] == "23929")
    place(client, moving)
    groups.change("UPDATE group_crns SET crn = '', not_taught = true WHERE group_id = :g", g=four)
    client.get(f"{AT}/{TERM}")
    # Only the Semester plan still knows who taught CRN 23929.
    database = StudentDatabase(TEST_DATABASE_URL)
    assert database.set_cell(group_id=one, course_id=physics, crn="23929") == "plan-test-ahmed"
    rows, plan = _physics(client)
    assert rows == [(moving["id"], "23929", "TD 1", False, False)]
    teacher = next(each for each in plan["sections"] if each["id"] == moving["id"])
    assert (teacher["teacherName"], teacher["teacherId"]) == ("Ahmed Menaa", "plan-test-ahmed")


def test_an_unplaced_class_follows_its_cell_when_its_crn_is_cleared(client, groups, section):
    tutorials = groups.set("plan-test-FYS-S2", "TD")
    physics = groups.course(tutorials, "PHYS-008", "Physics tutorials", "TD")
    four = groups.group(tutorials, "4")
    groups.cell(four, physics, "23929")
    assert ("23929", "TD 4") in [row[1:3] for row in _physics(client)[0]]
    groups.change("UPDATE group_crns SET crn = '' WHERE group_id = :g", g=four)
    # Nothing placed: Groups & CRNs is all there is to it.
    assert [row[1:5] for row in _physics(client)[0]] == [("", "TD 4", False, False)]


def test_a_nested_group_with_no_sub_rows_is_for_the_majors_of_the_groups_it_goes_with(client, groups, section):
    """FYS TP, one group inside physics' TD-P 1, is physics' — not the whole cohort's (16 Dec 2026)."""
    groups.change("UPDATE student_cohorts SET major_codes = :m WHERE id = 'plan-test-FYS-S2'", m='["MATH", "PHYS"]')
    physics_tds = groups.set("plan-test-FYS-S2", "TD-P")
    one = groups.group(physics_tds, "1")
    groups.major(one, "PHYS - Physics")
    groups.course(physics_tds, "PHYS-008", "Physics tutorials", "TD")
    labs = groups.set("plan-test-FYS-S2", "TP", parent_scope_id=physics_tds)
    groups.group(labs, "1", parent_group_ids=json.dumps([one]))
    groups.course(labs, "PHYS-008", "Physics labs", "TP")
    # A group nested in nothing, with no sub-rows: the cohort's majors.
    everyone = groups.set("plan-test-FYS-S2", "ALL")
    groups.group(everyone, "1")
    groups.course(everyone, "PHYS-008", "Physics for all", "CM")
    sections = client.get(f"{AT}/{TERM}").json()["sections"]
    majors = {each["groupLabel"]: each["places"][0]["majors"] for each in sections}
    assert majors["TP 1"] == ["PHYS - Physics"]
    assert majors["ALL 1"] == ["MATH", "PHYS"]


def test_the_slots_say_each_weekly_class_once_and_how_many_start_in_each_slot(client, section):
    """Lama's Claude found no slots in the plan, which is far too large to read whole (18 Dec 2026)."""
    place(client, section, weeks=[1, 2, 3, 5, 6])
    slots = client.get(f"{AT}/{TERM}/slots").json()
    assert slots["semester"] == "Semester 2 2026-27"
    row = dict(zip(slots["columns"], slots["slots"][0], strict=True))
    assert row["day"] == "Tue"
    assert (row["start"], row["end"], row["course"], row["crn"]) == ("08:30", "10:00", "MATH-002", "22229")
    assert (row["group"], row["teacher"], row["room"], row["weeks"]) == ("CM A", "Bilal Maaz", "5.111", "1–3, 5–6")
    assert row["cohorts"] == "FYS-S2"
    assert slots["perSlot"] == {"Tue 08:30": 1}
    assert slots["notYetPlaced"]["rows"] == []
    # Narrowed: by day, as "tuesday" or "Tue"; nothing on Wednesday.
    assert len(client.get(f"{AT}/{TERM}/slots", params={"day": "tuesday"}).json()["slots"]) == 1
    assert client.get(f"{AT}/{TERM}/slots", params={"day": "Wed"}).json()["slots"] == []
    assert client.get(f"{AT}/{TERM}/slots", params={"teacher": "maaz"}).json()["perDay"] == {"Tue": 1}


def test_an_unlinked_set_is_for_everybody_whatever_its_groups_went_with(client, groups, section):
    """FYS TD-RDNS unlinked from TD kept group 4's old TD 4, and read as physics' alone (18 Dec 2026)."""
    groups.change("UPDATE student_cohorts SET major_codes = :m WHERE id = 'plan-test-FYS-S2'", m='["MATH", "PHYS"]')
    tutorials = groups.set("plan-test-FYS-S2", "TD")
    four = groups.group(tutorials, "4")
    groups.major(four, "PHYS - Physics")
    groups.course(tutorials, "MATH-002", "Calculus", "TD")
    readiness = groups.set("plan-test-FYS-S2", "TD-RDNS")
    groups.group(readiness, "4", parent_group_ids=json.dumps([four]))
    groups.course(readiness, "SCEN-102", "Readiness", "TD")
    sections = client.get(f"{AT}/{TERM}").json()["sections"]
    majors = {each["groupLabel"]: each["places"][0]["majors"] for each in sections}
    assert majors["TD-RDNS 4"] == ["MATH", "PHYS"]


def test_the_semester_cannot_end_before_a_week_classes_are_planned_in(client, section):
    place(client, section, weeks=[12])
    shorter = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "weekOne": "2027-01-13", "weeks": 10})
    assert shorter.status_code == 422
    assert "week 12" in shorter.json()["detail"]


def test_a_class_no_longer_on_groups_and_crns_leaves_or_waits_to_be_taken_off(client, groups, section):
    fys = "plan-test-FYS-S2"
    tutorials = groups.set(fys, "TD")
    groups.course(tutorials, "MATH-006", "Calculus tutorials", "TD")
    groups.group(tutorials, "1")
    assert len(client.get(f"{AT}/{TERM}").json()["sections"]) == 2
    # Still on Groups & CRNs, it is not the plan's to take off.
    refused = client.delete(f"{AT}/{TERM}/sections/{section['id']}")
    assert refused.status_code == 422

    place(client, section)
    groups.change("DELETE FROM cohort_scopes WHERE cohort_id = :c", c=fys)
    plan = client.get(f"{AT}/{TERM}").json()
    # Never placed: gone with it. Placed: kept, said to be gone, and not placed again.
    assert [(each["crn"], each["gone"]) for each in plan["sections"]] == [("22229", True)]
    assert len(plan["classes"]) == 2
    again = client.post(
        f"{AT}/{TERM}/series",
        json={"sectionId": section["id"], "weekday": 3, "startsAt": "08:30", "endsAt": "10:00", "weeks": [4]},
    )
    assert "no longer on Groups & CRNs" in again.json()["detail"]
    assert client.delete(f"{AT}/{TERM}/sections/{section['id']}").status_code == 204
    plan = client.get(f"{AT}/{TERM}").json()
    assert plan["sections"] == [] and plan["series"] == [] and plan["classes"] == []


def test_a_plan_is_a_semester_of_the_app_linked_to_its_portal_term_with_its_weeks(client, plans, section):
    plan = client.get(f"{AT}/{TERM}").json()
    assert plan["semesterId"] == "plan:262720"
    with plans.engine.connect() as connection:
        link = connection.execute(
            text("SELECT portal_term_code FROM term_links WHERE term_id = 'plan:262720'")
        ).scalar()
        weeks = connection.execute(
            text("SELECT week_one, without FROM term_weeks WHERE term_id = 'plan:262720'")
        ).one()
    # Linked, so its cohorts' sets can be added and checked against the registrar…
    assert link == TERM
    # …and counted in the plan's weeks wherever the app says "Week 5".
    assert weeks[0] == "2027-01-13"
    assert weeks[1] == '["2027-02-15"]'

    client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "weekOne": "", "weeks": 14})
    with plans.engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM term_weeks WHERE term_id = 'plan:262720'")).scalar() == 0


def test_a_semester_made_here_is_deleted_with_its_classes_once_no_cohort_has_anything_in_it(client, plans, section):
    place(client, section)
    # The set FYS-S2 holds there keeps it.
    refused = client.delete(f"{AT}/{TERM}")
    assert refused.status_code == 422
    assert refused.json()["detail"] == (
        "Semester 2 2026-27 holds 1 set. Take them out of it on Group schema and Cohorts before deleting it."
    )

    with plans.engine.begin() as connection:
        connection.execute(text("DELETE FROM cohort_scopes WHERE term_id = :t"), {"t": SEMESTER})
        connection.execute(
            text("INSERT INTO semester_short_names (term_id, short_name) VALUES (:t, 'S2')"), {"t": SEMESTER}
        )
    assert client.delete(f"{AT}/{TERM}").status_code == 204

    assert client.get(f"{AT}/{TERM}").status_code == 404
    assert client.get(AT).json()["plans"] == []
    with plans.engine.connect() as connection:
        for table in ("term_links", "term_weeks", "semester_short_names", "plan_series"):
            column = "term_code" if table == "plan_series" else "term_id"
            held = connection.execute(
                text(f"SELECT count(*) FROM {table} WHERE {column} = :t"),  # noqa: S608 - fixed names
                {"t": TERM if table == "plan_series" else SEMESTER},
            ).scalar()
            assert held == 0, table


HUB = "plan-test-hub-s1"
AUTUMN = "262710"


@pytest.fixture
def hub_semester(plans: PlanStore, groups: Groups):
    """Semester 1 as the Student Hub held it: linked to 262710, its weeks, pay day, short name, a set and a student."""
    with plans.engine.begin() as connection:
        for table in ("term_links", "term_weeks", "term_pay_cycles", "semester_short_names"):
            connection.execute(
                text(f"DELETE FROM {table} WHERE term_id IN (:hub, :new)"),  # noqa: S608 - fixed names
                {"hub": HUB, "new": f"plan:{AUTUMN}"},
            )
        connection.execute(
            text("INSERT INTO term_links (term_id, portal_term_code) VALUES (:t, :c)"), {"t": HUB, "c": AUTUMN}
        )
        connection.execute(
            text("""INSERT INTO term_weeks (term_id, week_one, without) VALUES (:t, '2026-08-31', '["2026-10-12"]')"""),
            {"t": HUB},
        )
        connection.execute(
            text("INSERT INTO term_pay_cycles (term_id, opens_on, updated_at) VALUES (:t, 20, now())"), {"t": HUB}
        )
        connection.execute(text("INSERT INTO semester_short_names (term_id, short_name) VALUES (:t, 'S1')"), {"t": HUB})
    l1 = groups.cohort("L1")
    groups._insert("cohort_scopes", id=f"{l1}-TD", cohort_id=l1, code="TD", term_id=HUB)
    with plans.engine.begin() as connection:
        connection.execute(
            text("""INSERT INTO students (student_id, status, first_seen_at, last_seen_at, updated_at)
                    VALUES ('PLANTEST1', 'in_portal', 'now', 'now', 'now') ON CONFLICT (student_id) DO NOTHING""")
        )
        connection.execute(
            text("INSERT INTO cohort_members (cohort_id, term_id, student_id) VALUES (:c, :t, 'PLANTEST1')"),
            {"c": l1, "t": HUB},
        )
    yield HUB
    with plans.engine.begin() as connection:
        for table in ("term_links", "term_weeks", "term_pay_cycles", "semester_short_names"):
            connection.execute(
                text(f"DELETE FROM {table} WHERE term_id IN (:hub, :new)"),  # noqa: S608 - fixed names
                {"hub": HUB, "new": f"plan:{AUTUMN}"},
            )
        connection.execute(text("DELETE FROM student_cohorts WHERE id LIKE 'plan-test-%'"))
        connection.execute(text("DELETE FROM students WHERE student_id = 'PLANTEST1'"))


def test_a_semester_from_the_student_hub_is_moved_into_coordinator_tools_with_everything_kept_about_it(
    client, plans, hub_semester
):
    moved = client.post(f"{AT}/adopt", json={"termId": hub_semester, "name": "Semester 1 2026-27"})
    assert moved.status_code == 201, moved.text
    plan = moved.json()
    assert (plan["semesterId"], plan["name"]) == ("plan:262710", "Semester 1 2026-27")
    # Week 1 and its breaks come with it; how many teaching weeks it has is left to be said.
    assert (plan["weekOne"], plan["without"], plan["weeks"]) == ("2026-08-31", ["2026-10-12"], 0)

    with plans.engine.connect() as connection:
        for table in PlanStore._FILED_BY_SEMESTER:
            count = f"SELECT count(*) FROM {table} WHERE term_id = :t"  # noqa: S608 - fixed names
            left = connection.execute(text(count), {"t": hub_semester}).scalar()
            here = connection.execute(text(count), {"t": "plan:262710"}).scalar()
            assert (table, left, here) == (table, 0, 1)
        link = "SELECT portal_term_code FROM term_links WHERE term_id = 'plan:262710'"
        assert connection.execute(text(link)).scalar() == AUTUMN

    # Once moved it is made here, and is not moved twice.
    again = client.post(f"{AT}/adopt", json={"termId": hub_semester, "name": "Semester 1 2026-27"})
    assert again.status_code == 422
    assert client.post(f"{AT}/adopt", json={"termId": "plan:262710"}).status_code == 422


def test_a_new_semester_is_refused_a_portal_term_a_hub_semester_goes_by(client, hub_semester):
    refused = client.post(AT, json={"termCode": AUTUMN, "name": "Semester 1 again"})
    assert refused.status_code == 422
    assert refused.json()["detail"] == "Another semester is 262710 already."


def test_only_an_administrator_moves_a_semester_into_coordinator_tools(client, hub_semester, monkeypatch):
    monkeypatch.setattr(
        auth_gate,
        "user_for_request",
        lambda *_args, **_kwargs: StaffUser(email="coordinator@sorbonne.ae", name="Coordinator", is_admin=False),
    )
    assert client.post(f"{AT}/adopt", json={"termId": hub_semester, "name": "S1"}).status_code == 403


def test_a_class_names_its_teacher_by_record_when_one_was_chosen(client: TestClient, groups: Groups):
    """What a teacher's wishes follow: the Active teachers record, not a name that may be spelled twice."""
    groups.change("DELETE FROM active_teachers WHERE id IN ('plan-test-lama', 'plan-test-omar')")
    groups.change(
        """INSERT INTO active_teachers (id, full_name, added_at)
           VALUES ('plan-test-lama', 'Lama Tarsissi', 'x'), ('plan-test-omar', 'Omar ElDakkak', 'x')"""
    )
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    lectures = groups.set(groups.cohort("L1-T"), "CM")
    analysis = groups.course(lectures, "math-160", "Analysis", "CM")
    groups.cell(groups.group(lectures, "1"), analysis, "30001", teacher_id="plan-test-lama")
    groups.cell(groups.group(lectures, "2"), analysis, "30002", teacher="Somebody Typed")
    # The registrar's spelling beside the record of the same person.
    groups.cell(groups.group(lectures, "3"), analysis, "30003", teacher="Omar El Dakkak", teacher_id="plan-test-omar")
    # One person written, another chosen: the chosen teacher wins, as on Groups & CRNs (16 Dec
    # 2026: the plan showed the written Grace Younes where Sudarshan Shinde was chosen).
    groups.cell(groups.group(lectures, "4"), analysis, "30004", teacher="Lama Tarsissi", teacher_id="plan-test-omar")
    # "TBD" written and nobody chosen: nobody, not a teacher called TBD.
    groups.cell(groups.group(lectures, "5"), analysis, "30005", teacher="TBD")

    sections = {each["crn"]: each for each in client.get(f"{AT}/{TERM}").json()["sections"]}
    assert (sections["30001"]["teacherName"], sections["30001"]["teacherId"]) == ("Lama Tarsissi", "plan-test-lama")
    # Typed on the row, and nobody in Active teachers goes by it: a name, nobody's record.
    assert (sections["30002"]["teacherName"], sections["30002"]["teacherId"]) == ("Somebody Typed", "")
    assert (sections["30003"]["teacherName"], sections["30003"]["teacherId"]) == ("Omar ElDakkak", "plan-test-omar")
    assert (sections["30004"]["teacherName"], sections["30004"]["teacherId"]) == ("Omar ElDakkak", "plan-test-omar")
    assert (sections["30005"]["teacherName"], sections["30005"]["teacherId"]) == ("", "")
    groups.change("DELETE FROM active_teachers WHERE id IN ('plan-test-lama', 'plan-test-omar')")


def test_a_period_binding_everybody_is_kept_beside_the_holidays(client: TestClient):
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    ramadan = {"label": "Ramadan", "from": "2027-02-08", "to": "2027-03-09", "blockFrom": "15:00", "blockTo": "19:00"}
    settled = client.put(f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "periods": [ramadan]})
    assert settled.status_code == 200, settled.text
    assert settled.json()["periods"] == [
        {**ramadan, "days": [1, 2, 3, 4, 5, 6, 7], "endsBy": "", "longest": None, "dailyMax": None}
    ]
    # A page that does not edit periods leaves them be.
    again = client.put(f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "weeks": 14}).json()
    assert [period["label"] for period in again["periods"]] == ["Ramadan"]
    # Hours with no classes are a stretch of the day, earliest first.
    backwards = client.put(
        f"{AT}/{TERM}/settings",
        json={"name": "Semester 2 2026-27", "periods": [{**ramadan, "blockFrom": "19:00", "blockTo": "15:00"}]},
    )
    assert backwards.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_a_period_keeps_the_teachers_it_is_not_for(client: TestClient):
    # The department meeting binds the full-time teachers, not the French teachers whose groups
    # meet at that hour (user, 2 Dec 2026).
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    meeting = {"label": "Department meeting 1", "from": "2027-01-27", "to": "2027-01-27", "days": [3]}
    meeting |= {"blockFrom": "15:30", "blockTo": "17:00"}
    sara, hani = {"id": "t-sara", "name": "Sara Zaki"}, {"id": "t-hani", "name": " Hani  Sayes "}

    def settle(not_for: list[dict[str, str]]):
        given = {"name": "Semester 2 2026-27", "periods": [{**meeting, "notFor": not_for}]}
        return client.put(f"{AT}/{TERM}/settings", json=given)

    settled = settle([sara, hani, sara])
    assert settled.status_code == 200, settled.text
    kept = settled.json()["periods"][0]
    assert kept["notFor"] == [sara, {"id": "t-hani", "name": "Hani Sayes"}]
    # Not for nobody: nothing kept, so a period from before reads as it always did.
    assert "notFor" not in settle([]).json()["periods"][0]
    assert settle([{"id": "t-x", "name": " "}]).status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_a_semester_keeps_plenty_of_periods_and_a_holiday_of_many_days(client: TestClient):
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    exam_days = [
        {"label": f"Exam day {at}", "from": f"2027-05-{at:02d}", "to": f"2027-05-{at:02d}", "endsBy": "15:00"} for at in range(1, 31)
    ]
    # A three-week closure, sent a day each as the settings page sends a holiday of several days.
    closure = [{"date": f"2027-03-{at:02d}", "label": "Spring closure"} for at in range(1, 22)]
    settled = client.put(
        f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "periods": exam_days, "holidays": closure}
    )
    assert settled.status_code == 200, settled.text
    assert len(settled.json()["periods"]) == 30
    assert [entry["date"] for entry in settled.json()["holidays"]][:2] == ["2027-03-01", "2027-03-02"]
    assert len(settled.json()["holidays"]) == 21


def test_a_period_carries_any_of_four_rules_but_at_least_one(client: TestClient):
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    ramadan = {"label": "Ramadan", "from": "2027-02-08", "to": "2027-03-09", "days": [1, 2, 3, 4, 5]}
    ruled = {**ramadan, "endsBy": "15:00", "longest": 90, "blockFrom": "12:15", "blockTo": "12:45", "dailyMax": 240}
    settled = client.put(f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "periods": [ruled]})
    assert settled.status_code == 200, settled.text
    assert settled.json()["periods"] == [ruled]
    # Only the day's end: the rest are off.
    short = client.put(
        f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "periods": [{**ramadan, "endsBy": "15:00"}]}
    ).json()
    off = {"longest": None, "blockFrom": "", "blockTo": "", "dailyMax": None}
    assert short["periods"][0] == {**ramadan, "endsBy": "15:00", **off}
    for wrong in ({}, {"longest": 5}, {"endsBy": "3pm"}, {"blockFrom": "12:15"}):
        given = {"name": "Semester 2 2026-27", "periods": [{**ramadan, **wrong}]}
        refused = client.put(f"{AT}/{TERM}/settings", json=given)
        assert refused.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, wrong


RAMADAN = {"label": "Ramadan", "from": "2027-01-25", "to": "2027-02-05", "days": [1, 2, 3, 4, 5]}


def test_a_period_shortens_sessions_a_fixed_cut_per_length(client: TestClient):
    # A fixed cut per session length (user, 7 Dec 2026): 15 minutes off a 1h30, 30 off a 3h.
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    shorter = [{"length": 180, "cut": 30}, {"length": 90, "cut": 15}]
    settled = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [{**RAMADAN, "shorter": shorter}]})
    assert settled.status_code == 200, settled.text
    kept = settled.json()["periods"][0]
    # A rule on its own: it needs no other.
    assert kept["shorter"] == [{"length": 90, "cut": 15}, {"length": 180, "cut": 30}]
    assert (kept["endsBy"], kept["longest"], kept["dailyMax"]) == ("", None, None)
    # Its icon, chosen on the page, is kept by name; none, nothing kept.
    marked = client.put(
        f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [{**RAMADAN, "shorter": shorter, "icon": "moon-star"}]}
    )
    assert marked.json()["periods"][0]["icon"] == "moon-star"
    assert "icon" not in kept
    wrong_icon = {**RAMADAN, "shorter": shorter, "icon": "<script>"}
    assert client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [wrong_icon]}).status_code == 422
    # The cohorts that needn't make up the time (9 Dec 2026): kept with the rule, each once; without it, not at all.
    fys = {"id": "fys", "name": "FYS"}
    excused = {**RAMADAN, "shorter": shorter, "noMakeUp": [fys, fys]}
    kept_too = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [excused]})
    assert kept_too.status_code == 200, kept_too.text
    assert kept_too.json()["periods"][0]["noMakeUp"] == [fys]
    assert "noMakeUp" not in kept
    alone = client.put(
        f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [{**RAMADAN, "endsBy": "15:00", "noMakeUp": [fys]}]}
    )
    assert "noMakeUp" not in alone.json()["periods"][0]
    for wrong in ("FYS", [{"id": "fys"}], ["fys"]):
        given = {"name": "S2", "periods": [{**RAMADAN, "shorter": shorter, "noMakeUp": wrong}]}
        assert client.put(f"{AT}/{TERM}/settings", json=given).status_code == 422, wrong
    # A period without it keeps no such rule, so one from before reads as it always did.
    plain = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [{**RAMADAN, "endsBy": "15:00"}]})
    assert "shorter" not in plain.json()["periods"][0]
    for wrong in (
        [{"length": 90, "cut": 7}],  # 5-minute steps
        [{"length": 92, "cut": 15}],
        [{"length": 90, "cut": 0}],
        [{"length": 30, "cut": 20}],  # under 15 minutes left
        [{"length": 90, "cut": 15}, {"length": 90, "cut": 20}],  # the same length twice
    ):
        refused = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "periods": [{**RAMADAN, "shorter": wrong}]})
        assert refused.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, wrong


def test_a_class_in_a_period_with_shorter_sessions_ends_earlier_by_its_lengths_cut(client, section):
    settled = client.put(
        f"{AT}/{TERM}/settings",
        json={
            "name": "Semester 2 2026-27",
            "weekOne": "2027-01-13",
            "weeks": 14,
            "without": ["2027-02-17"],
            "holidays": [{"date": "2027-01-19", "label": "A holiday"}],
            "periods": [{**RAMADAN, "shorter": [{"length": 90, "cut": 15}], "icon": "moon-star"}],
        },
    )
    assert settled.status_code == 200, settled.text
    series = place(client, section, weeks=[1, 3, 4])
    two_hours = place(client, section, weekday=3, startsAt="13:00", endsAt="15:00", weeks=[3])
    plan = client.get(f"{AT}/{TERM}").json()
    drawn = {(entry["meetsOn"], entry["startsAt"]): entry for entry in plan["classes"]}
    # Week 1 is before Ramadan: as the series has it.
    assert drawn[("2027-01-12", "08:30")]["endsAt"] == "10:00"
    assert "shortened" not in drawn[("2027-01-12", "08:30")]
    # Weeks 3 and 4 are in it: 15 minutes off the end, and when the series has it end.
    for day in ("2027-01-26", "2027-02-02"):
        assert drawn[(day, "08:30")]["endsAt"] == "09:45"
        shortened = {"label": "Ramadan", "minutes": 15, "endsAt": "10:00", "icon": "moon-star"}
        assert drawn[(day, "08:30")]["shortened"] == shortened
    # A length the period doesn't list is not cut.
    assert drawn[("2027-01-27", "13:00")]["endsAt"] == "15:00"
    # The series keeps its own times: only the dated classes are shortened.
    assert client.get(f"{AT}/{TERM}").json()["series"][0]["endsAt"] == "10:00"

    # A class moved on its own is shortened as its own length says: moved to Thursday, still 1h30.
    moved = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "one", "week": 3, "revision": series["revision"], "changes": {"weekday": 4}},
    )
    assert moved.status_code == 200, moved.text
    thursday = next(entry for entry in client.get(f"{AT}/{TERM}").json()["classes"] if entry["meetsOn"] == "2027-01-28")
    assert (thursday["startsAt"], thursday["endsAt"]) == ("08:30", "09:45")
    assert two_hours["endsAt"] == "15:00"


def test_a_class_shortened_by_hand_to_the_periods_length_is_read_as_shortened_by_it(client, section):
    """MATH-177, 9 Dec 2026: its lead saved each Ramadan week's 2 h CM on its own at 1h45, Ramadan's
    length for it. Read as a 1h45 class, which Ramadan doesn't cut, it had no mark and no dashed tail.
    A class moved on its own to its series' length less the period's cut is the period's shortened
    class: marked, ending as saved, and said to usually end at its series' length from where it starts."""
    settled = client.put(
        f"{AT}/{TERM}/settings",
        json={
            "name": "Semester 2 2026-27",
            "weekOne": "2027-01-13",
            "weeks": 14,
            "periods": [{**RAMADAN, "shorter": [{"length": 120, "cut": 15}], "icon": "moon-star"}],
        },
    )
    assert settled.status_code == 200, settled.text
    series = place(client, section, weekday=2, startsAt="10:30", endsAt="12:30", weeks=[1, 3, 4, 5])

    def by_hand(week: int, changes: dict) -> None:
        plan = client.get(f"{AT}/{TERM}").json()
        revision = next(one for one in plan["series"] if one["id"] == series["id"])["revision"]
        moved = client.patch(
            f"{AT}/{TERM}/series/{series['id']}",
            json={"scope": "one", "week": week, "revision": revision, "changes": changes},
        )
        assert moved.status_code == 200, moved.text

    by_hand(3, {"endsAt": "12:15"})  # 1h45 where it was: as Ramadan would have it
    by_hand(4, {"startsAt": "10:50", "endsAt": "12:35"})  # 1h45, 20 minutes later
    by_hand(5, {"endsAt": "12:00"})  # 1h30: not Ramadan's length, so not Ramadan's doing
    drawn = {entry["week"]: entry for entry in client.get(f"{AT}/{TERM}").json()["classes"]}
    shortened = {"label": "Ramadan", "minutes": 15, "icon": "moon-star"}
    assert (drawn[3]["startsAt"], drawn[3]["endsAt"]) == ("10:30", "12:15")
    assert drawn[3]["shortened"] == {**shortened, "endsAt": "12:30"}
    assert (drawn[4]["startsAt"], drawn[4]["endsAt"]) == ("10:50", "12:35")
    assert drawn[4]["shortened"] == {**shortened, "endsAt": "12:50"}
    assert drawn[5]["endsAt"] == "12:00"
    assert "shortened" not in drawn[5]
    # Were 1h45 a length the period cuts too, the class shortened by hand is not cut twice.
    client.put(
        f"{AT}/{TERM}/settings",
        json={
            **{key: settled.json()[key] for key in ("name", "weekOne", "weeks")},
            "periods": [{**RAMADAN, "shorter": [{"length": 120, "cut": 15}, {"length": 105, "cut": 15}]}],
        },
    )
    again = {entry["week"]: entry for entry in client.get(f"{AT}/{TERM}").json()["classes"]}
    assert again[3]["endsAt"] == "12:15"
    assert (again[3]["shortened"]["endsAt"], again[3]["shortened"]["minutes"]) == ("12:30", 15)
    # Before Ramadan, a class shortened by hand is just shorter.
    by_hand(1, {"endsAt": "12:15"})
    week_one = next(entry for entry in client.get(f"{AT}/{TERM}").json()["classes"] if entry["week"] == 1)
    assert week_one["endsAt"] == "12:15"
    assert "shortened" not in week_one


def test_a_semester_keeps_the_days_its_requisitions_run(client: TestClient):
    """Part-time teachers' requisitions take their contract dates from here (user, 16 Dec 2026)."""
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    settled = client.put(
        f"{AT}/{TERM}/settings",
        json={"name": "Semester 2 2026-27", "requisitionFrom": "2027-01-25", "requisitionTo": "2027-05-31"},
    )
    assert settled.status_code == 200, settled.text
    assert (settled.json()["requisitionFrom"], settled.json()["requisitionTo"]) == ("2027-01-25", "2027-05-31")
    listed = next(plan for plan in client.get(AT).json()["plans"] if plan["termCode"] == TERM)
    assert (listed["requisitionFrom"], listed["requisitionTo"]) == ("2027-01-25", "2027-05-31")
    # A page that does not edit it leaves it be.
    again = client.put(f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "weeks": 14}).json()
    assert again["requisitionTo"] == "2027-05-31"
    # Both days or neither, the first before the last.
    half = client.put(
        f"{AT}/{TERM}/settings", json={"name": "S2", "requisitionFrom": "2027-01-25", "requisitionTo": ""}
    )
    assert half.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    backwards = client.put(
        f"{AT}/{TERM}/settings", json={"name": "S2", "requisitionFrom": "2027-05-31", "requisitionTo": "2027-01-25"}
    )
    assert backwards.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    cleared = client.put(f"{AT}/{TERM}/settings", json={"name": "S2", "requisitionFrom": "", "requisitionTo": ""})
    assert (cleared.json()["requisitionFrom"], cleared.json()["requisitionTo"]) == ("", "")
