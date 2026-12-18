"""A semester plan's versions: the plan and its Groups & CRNs kept together, viewed read-only (18 Dec 2026)."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from sorbonne.api import semester_plans as api
from sorbonne.api import student_database as database_api
from sorbonne.main import app
from sorbonne.services import auth_gate, plan_versions
from sorbonne.services.engine import engine_for
from sorbonne.services.plan_versions import PlanVersions
from sorbonne.services.semester_plans import PlanStore
from sorbonne.services.staff_auth import StaffUser
from sorbonne.services.student_database import StudentDatabase
from tests.conftest import TEST_DATABASE_URL
from tests.test_semester_plans import AT, TERM, Groups, place

ME = "coordinator@sorbonne.ae"


@pytest.fixture
def plans() -> Iterator[PlanStore]:
    store = PlanStore(engine_for(TEST_DATABASE_URL))

    def clear() -> None:
        with store.engine.begin() as connection:
            # A plan's versions go with it.
            connection.execute(text("DELETE FROM plan_terms"))
            connection.execute(text("DELETE FROM term_links WHERE term_id LIKE 'plan:%'"))
            # Another test file's semester on the same portal term would refuse this one.
            connection.execute(text("DELETE FROM term_links WHERE portal_term_code = :term"), {"term": TERM})
            connection.execute(text("DELETE FROM term_weeks WHERE term_id LIKE 'plan:%'"))
            connection.execute(text("DELETE FROM student_cohorts WHERE id LIKE 'plan-test-%'"))

    clear()
    yield store
    clear()


@pytest.fixture
def groups(plans: PlanStore) -> Groups:
    return Groups(plans)


@pytest.fixture
def database() -> StudentDatabase:
    return StudentDatabase(TEST_DATABASE_URL)


@pytest.fixture
def client(plans: PlanStore, database: StudentDatabase) -> Iterator[TestClient]:
    app.dependency_overrides[api.get_plans] = lambda: plans
    app.dependency_overrides[api.get_versions] = lambda: PlanVersions(plans.engine)
    app.dependency_overrides[database_api.get_database] = lambda: database
    try:
        yield TestClient(app)
    finally:
        for dependency in (api.get_plans, api.get_versions, database_api.get_database):
            app.dependency_overrides.pop(dependency, None)


@pytest.fixture
def semester(client: TestClient, groups: Groups) -> dict:
    """Semester 2 2026-27 from 11 January 2027: Foundation Year's lecture group A taught Elements of
    Calculus, CRN 22229, by Bilal Maaz, and its group B taught it as CRN 22230."""
    assert client.post(AT, json={"termCode": TERM, "name": "Semester 2 2026-27"}).status_code == 201
    settings = {"name": "Semester 2 2026-27", "weekOne": "2027-01-11", "weeks": 14}
    settled = client.put(f"{AT}/{TERM}/settings", json=settings)
    assert settled.status_code == 200, settled.text
    fys = groups.cohort("FYS-S2")
    lectures = groups.set(fys, "CM")
    calculus = groups.course(lectures, "MATH-002", "Elements of Calculus", "CM")
    group_a = groups.group(lectures, "A")
    group_b = groups.group(lectures, "B")
    groups.cell(group_a, calculus, "22229", teacher="Bilal Maaz", hours="60", duration="1.5")
    groups.cell(group_b, calculus, "22230", teacher="Safaa Elsayed", hours="60", duration="1.5")
    sections = {each["crn"]: each for each in client.get(f"{AT}/{TERM}").json()["sections"]}
    return {"a": sections["22229"], "b": sections["22230"], "group_a": group_a, "group_b": group_b, "course": calculus}


def forget_versions(plans: PlanStore) -> None:
    """As on a morning with nothing kept yet: building the semester above already kept the day's."""
    with plans.engine.begin() as connection:
        connection.execute(text("DELETE FROM plan_versions"))


def versions(client: TestClient) -> list[dict]:
    listed = client.get(f"{AT}/{TERM}/versions")
    assert listed.status_code == 200, listed.text
    return listed.json()["versions"]


def viewed(client: TestClient, version_id: str) -> dict:
    seen = client.get(f"{AT}/{TERM}/versions/{version_id}")
    assert seen.status_code == 200, seen.text
    return seen.json()


def when(plan: dict) -> list[tuple[str, str, str, str]]:
    labels = {section["id"]: section["crn"] for section in plan["sections"]}
    return [
        (labels[entry["sectionId"]], entry["meetsOn"], entry["startsAt"], entry["teacherName"])
        for entry in plan["classes"]
    ]


def test_a_named_version_is_the_plan_and_its_groups_as_they_were_when_saved(client, semester, groups, plans):
    series = place(client, semester["a"], weeks=[1, 2])
    saved = client.post(f"{AT}/{TERM}/versions", json={"name": "  Sent to the TT team,   18 Dec "})
    assert saved.status_code == 201, saved.text
    version = saved.json()
    assert (version["kind"], version["name"], version["placed"], version["canDelete"]) == (
        "named",
        "Sent to the TT team, 18 Dec",
        2,
        True,
    )

    # Afterwards the class moves, its teacher changes on Groups & CRNs, and group B goes.
    moved = client.patch(
        f"{AT}/{TERM}/series/{series['id']}",
        json={"scope": "all", "revision": series["revision"], "changes": {"startsAt": "10:30", "endsAt": "12:00"}},
    )
    assert moved.status_code == 200, moved.text
    groups.change("UPDATE group_crns SET teacher = 'Nour Haddad' WHERE crn = '22229'")
    assert client.delete(f"/api/v1/student-database/groups/{semester['group_b']}").status_code == 204

    live = client.get(f"{AT}/{TERM}").json()
    assert when(live) == [
        ("22229", "2027-01-12", "10:30", "Nour Haddad"),
        ("22229", "2027-01-19", "10:30", "Nour Haddad"),
    ]
    assert {section["crn"] for section in live["sections"]} == {"22229"}

    seen = viewed(client, version["id"])
    # The calendar as it was, with the teacher Groups & CRNs had then, and group B's class still to place.
    assert when(seen) == [
        ("22229", "2027-01-12", "08:30", "Bilal Maaz"),
        ("22229", "2027-01-19", "08:30", "Bilal Maaz"),
    ]
    assert {section["crn"] for section in seen["sections"]} == {"22229", "22230"}
    assert seen["version"]["name"] == "Sent to the TT team, 18 Dec"
    assert (seen["termCode"], seen["weekOne"], seen["weeks"]) == (TERM, "2027-01-11", 14)
    # Its Groups & CRNs as the cards read them, for the brief and the workbook of that moment.
    (catalogue,) = seen["catalogues"]
    assert catalogue["cohort"]["name"] == "FYS-S2"
    (lectures,) = catalogue["scopes"]
    assert lectures["termId"] == f"plan:{TERM}"
    assert [group["label"] for group in lectures["groups"]] == ["A", "B"]
    assert lectures["groups"][0]["crns"][semester["course"]]["teacher"] == "Bilal Maaz"


def test_a_version_follows_its_own_groups_even_when_the_plan_was_not_opened_since(client, semester, groups):
    place(client, semester["a"], weeks=[1])
    # Changed on Groups & CRNs, and the plan not opened again before the version is saved.
    groups.change("UPDATE group_crns SET teacher = 'Nour Haddad' WHERE crn = '22229'")
    version = client.post(f"{AT}/{TERM}/versions", json={"name": "After the change"}).json()
    assert when(viewed(client, version["id"])) == [("22229", "2027-01-12", "08:30", "Nour Haddad")]


def test_the_first_change_of_the_day_keeps_the_plan_as_it_was_and_later_ones_keep_nothing(
    client, semester, groups, plans
):
    place(client, semester["a"], weeks=[1, 2, 3])
    forget_versions(plans)

    groups.change("UPDATE group_crns SET teacher = 'Nour Haddad' WHERE crn = '22229'")
    (day,) = versions(client)
    assert (day["kind"], day["why"], day["createdBy"], day["canDelete"]) == ("automatic", "", "", False)
    assert day["day"] and day["expiresAt"]
    assert day["placed"] == 3

    # Later changes the same day, to the plan or to Groups & CRNs, keep no other.
    place(client, semester["b"], weeks=[4])
    groups.change("UPDATE group_crns SET hours = '45' WHERE crn = '22230'")
    assert [each["id"] for each in versions(client)] == [day["id"]]
    assert when(viewed(client, day["id"]))[0] == ("22229", "2027-01-12", "08:30", "Bilal Maaz")


def test_deleting_a_group_keeps_a_version_first_and_a_run_of_deletions_keeps_one(client, semester, plans, monkeypatch):
    # Whoever made the change is named as the staff list names them, not by their address.
    monkeypatch.setattr(plan_versions, "name_for", lambda email: {ME: "Christian Khairallah"}.get(email, email))
    place(client, semester["b"], weeks=[1, 2])
    forget_versions(plans)
    plans_before = client.get(f"{AT}/{TERM}").json()
    assert len(plans_before["classes"]) == 2

    assert client.delete(f"/api/v1/student-database/groups/{semester['group_b']}").status_code == 204
    (before,) = versions(client)
    assert (before["kind"], before["why"], before["createdBy"]) == (
        "automatic",
        "Before group B of set CM of FYS-S2 was deleted",
        "Christian Khairallah",
    )
    assert before["placed"] == 2
    # The calendar before it: group B's two classes on it, and its class to place.
    assert [crn for crn, *_ in when(viewed(client, before["id"]))] == ["22230", "22230"]

    # The next deletion of the same person's rebuild keeps no other: the state before it all is kept.
    assert client.delete(f"/api/v1/student-database/groups/{semester['group_a']}").status_code == 204
    assert [each["id"] for each in versions(client)] == [before["id"]]


def test_deleting_placed_classes_keeps_a_version_first_and_one_week_does_not(client, semester, plans):
    series = place(client, semester["a"], weeks=[1, 2, 3, 4])
    forget_versions(plans)
    one = client.delete(f"{AT}/{TERM}/series/{series['id']}", params={"scope": "one", "week": 4, "revision": 1})
    assert one.status_code == 204, one.text
    # One week alone is the day's version's to hold.
    assert [each["why"] for each in versions(client)] == [""]

    forget_versions(plans)
    gone = client.delete(f"{AT}/{TERM}/series/{series['id']}", params={"scope": "all", "revision": 2})
    assert gone.status_code == 204, gone.text
    (before,) = versions(client)
    assert before["why"] == "Before 3 classes of MATH-002 CM A were deleted"
    assert len(viewed(client, before["id"])["classes"]) == 3
    assert client.get(f"{AT}/{TERM}").json()["classes"] == []


def test_saving_the_settings_keeps_a_version_first(client, semester, plans):
    place(client, semester["a"], weeks=[1])
    forget_versions(plans)
    later = {"name": "Semester 2 2026-27", "weekOne": "2027-01-18", "weeks": 14}
    moved = client.put(f"{AT}/{TERM}/settings", json=later)
    assert moved.status_code == 200, moved.text
    (before,) = versions(client)
    assert before["why"] == "Before the semester settings were saved"
    assert viewed(client, before["id"])["classes"][0]["meetsOn"] == "2027-01-12"


def test_nothing_is_kept_automatically_for_a_semester_with_nothing_in_it(client, plans):
    assert client.post(AT, json={"termCode": TERM, "name": "Empty"}).status_code == 201
    client.put(f"{AT}/{TERM}/settings", json={"name": "Empty", "weekOne": "2027-01-11", "weeks": 14})
    client.put(f"{AT}/{TERM}/settings", json={"name": "Still empty", "weekOne": "2027-01-11", "weeks": 14})
    assert versions(client) == []


def test_a_big_change_keeps_no_version_when_nothing_changed_since_the_last(client, semester, groups, plans):
    place(client, semester["a"], weeks=[1])
    forget_versions(plans)
    groups.change("UPDATE group_crns SET hours = '45' WHERE crn = '22230'")
    client.post(f"{AT}/{TERM}/versions", json={"name": "Just now"})
    client.put(f"{AT}/{TERM}/settings", json={"name": "Semester 2 2026-27", "weekOne": "2027-01-11", "weeks": 14})
    # The day's, and the one just saved: the settings found nothing new to keep.
    assert [(each["kind"], each["name"]) for each in versions(client)] == [("named", "Just now"), ("automatic", "")]


def test_the_days_first_change_being_a_big_one_is_kept_with_what_it_was(client, semester, plans):
    """Saved under a name, then the day's first change deletes classes: kept as the deletion, not as a bare
    start of the day, though nothing changed in between."""
    series = place(client, semester["a"], weeks=[1, 2, 3])
    forget_versions(plans)
    client.post(f"{AT}/{TERM}/versions", json={"name": "Sent to the TT team"})
    deleted = client.delete(f"{AT}/{TERM}/series/{series['id']}", params={"scope": "all", "revision": 1})
    assert deleted.status_code == 204
    assert [(each["kind"], each["name"] or each["why"]) for each in versions(client)] == [
        ("automatic", "Before 3 classes of MATH-002 CM A were deleted"),
        ("named", "Sent to the TT team"),
    ]


def test_automatic_versions_go_after_30_days_and_named_ones_stay(client, semester, plans):
    place(client, semester["a"], weeks=[1])
    client.post(f"{AT}/{TERM}/versions", json={"name": "Kept"})
    assert {each["kind"] for each in versions(client)} == {"automatic", "named"}
    with plans.engine.begin() as connection:
        connection.execute(text("UPDATE plan_versions SET created_at = now() - interval '31 days'"))
    assert [each["name"] for each in versions(client)] == ["Kept"]


def test_a_named_version_is_deleted_by_whoever_saved_it_or_an_administrator(client, semester, plans, monkeypatch):
    place(client, semester["a"], weeks=[1])
    mine = client.post(f"{AT}/{TERM}/versions", json={"name": "Mine"}).json()
    automatic = next(each for each in versions(client) if each["kind"] == "automatic")
    refused = client.delete(f"{AT}/{TERM}/versions/{automatic['id']}")
    assert refused.status_code == 422
    assert "30 days" in refused.json()["detail"]

    # Somebody else, not an administrator: theirs to view, not to delete.
    monkeypatch.setattr(
        auth_gate,
        "user_for_request",
        lambda *_args, **_kwargs: StaffUser(email="lama@sorbonne.ae", name="Lama", is_admin=False),
    )
    assert next(each for each in versions(client) if each["id"] == mine["id"])["canDelete"] is False
    assert client.get(f"{AT}/{TERM}/versions/{mine['id']}").status_code == 200
    assert client.delete(f"{AT}/{TERM}/versions/{mine['id']}").status_code == 403
    theirs = client.post(f"{AT}/{TERM}/versions", json={"name": "Lama's"}).json()
    assert theirs["canDelete"] is True
    assert client.delete(f"{AT}/{TERM}/versions/{theirs['id']}").status_code == 204

    # An administrator deletes anybody's.
    monkeypatch.setattr(
        auth_gate,
        "user_for_request",
        lambda *_args, **_kwargs: StaffUser(email="admin@sorbonne.ae", name="Admin", is_admin=True),
    )
    assert client.delete(f"{AT}/{TERM}/versions/{mine['id']}").status_code == 204
    assert client.get(f"{AT}/{TERM}/versions/{mine['id']}").status_code == 404


def test_a_version_needs_a_name(client, semester):
    refused = client.post(f"{AT}/{TERM}/versions", json={"name": "   "})
    assert refused.status_code == 422
    assert "needs a name" in refused.json()["detail"]


def test_a_semester_deleted_takes_its_versions_with_it(client, plans):
    assert client.post(AT, json={"termCode": TERM, "name": "Short-lived"}).status_code == 201
    client.post(f"{AT}/{TERM}/versions", json={"name": "Before going"})
    assert client.delete(f"{AT}/{TERM}").status_code == 204
    with plans.engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM plan_versions")).scalar() == 0
