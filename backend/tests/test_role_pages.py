"""Which pages of Students and Timetables each role sees (9 Dec 2026).

A Head of Department sees every page and a Head of Programme the Semester plan alone, until an
administrator chooses otherwise in Settings → Roles; an admin of the app always sees them all.
"""

from __future__ import annotations

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import text

from sorbonne.api import auth as auth_api
from sorbonne.api import role_pages as role_pages_api
from sorbonne.main import app
from sorbonne.services import auth_gate
from sorbonne.services.account_access import AccountAccess
from sorbonne.services.engine import engine_for
from sorbonne.services.role_pages import RolePages, pages_seen
from sorbonne.services.staff_auth import StaffUser
from tests.conftest import TEST_DATABASE_URL

AT = "/api/v1/role-pages"
PERSON = "role-pages-test@example.com"


@pytest.fixture
def store() -> RolePages:
    engine = engine_for(TEST_DATABASE_URL)
    with engine.begin() as connection:
        # As migration 0106 leaves it.
        connection.execute(text("DELETE FROM role_pages"))
        connection.execute(text("""INSERT INTO role_pages (role, pages) VALUES ('hop', '["plan"]')"""))
        connection.execute(text("DELETE FROM account_apps WHERE email = :email"), {"email": PERSON})
    yield RolePages(engine)
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM role_pages"))
        connection.execute(text("""INSERT INTO role_pages (role, pages) VALUES ('hop', '["plan"]')"""))
        connection.execute(text("DELETE FROM account_apps WHERE email = :email"), {"email": PERSON})


@pytest.fixture
def client(store: RolePages, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    app.dependency_overrides[role_pages_api.get_role_pages] = lambda: store
    monkeypatch.setattr(auth_api, "role_pages", lambda: store)
    monkeypatch.setattr(auth_api, "AccountAccess", lambda _url: AccountAccess(TEST_DATABASE_URL))
    try:
        yield TestClient(app, base_url="https://testserver")
    finally:
        app.dependency_overrides.pop(role_pages_api.get_role_pages, None)


def _as(monkeypatch: pytest.MonkeyPatch, *, admin: bool) -> None:
    person = StaffUser(email=PERSON, name="P", is_admin=admin)
    # The gate lets the request in; the profile reads the session again for itself.
    monkeypatch.setattr(auth_gate, "user_for_request", lambda *_a, **_k: person)
    monkeypatch.setattr(auth_api, "user_for_request", lambda *_a, **_k: person)


def test_a_head_of_programme_starts_with_the_semester_plan_alone(client: TestClient):
    assert client.get(AT).json()["roles"] == {"member": None, "hod": None, "hop": ["plan"]}


def test_an_administrator_chooses_what_a_role_sees(client: TestClient, monkeypatch: pytest.MonkeyPatch):
    chosen = client.put(f"{AT}/hop", json={"pages": ["plan", "course-plans", "plan"]})
    assert chosen.status_code == status.HTTP_200_OK, chosen.text
    assert chosen.json()["roles"]["hop"] == ["plan", "course-plans"]
    # Every page again, the ones added later included.
    assert client.put(f"{AT}/hod", json={"pages": ["plan"]}).json()["roles"]["hod"] == ["plan"]
    assert client.put(f"{AT}/hod", json={"pages": None}).json()["roles"]["hod"] is None

    assert client.put(f"{AT}/admin", json={"pages": []}).status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert client.put(f"{AT}/hop", json={"pages": ["../x"]}).status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    _as(monkeypatch, admin=False)
    assert client.put(f"{AT}/hop", json={"pages": []}).status_code == status.HTTP_403_FORBIDDEN


def test_the_profile_says_which_pages_the_role_sees(
    client: TestClient, store: RolePages, monkeypatch: pytest.MonkeyPatch
):
    access = AccountAccess(TEST_DATABASE_URL)
    _as(monkeypatch, admin=False)
    for role, pages in (("hop", ["plan"]), ("hod", None), ("member", None), ("admin", None)):
        access.set_apps(PERSON, {"database": role})
        me = client.get("/api/v1/auth/me").json()
        assert (me["apps"]["database"], me["pages"]) == (role, pages), role

    # An administrator sees every page, whatever role the app gives them.
    access.set_apps(PERSON, {"database": "hop"})
    _as(monkeypatch, admin=True)
    assert client.get("/api/v1/auth/me").json()["pages"] is None
    assert pages_seen(store, {"database": "hop"}, platform_admin=False) == ["plan"]


def test_the_head_roles_are_students_and_timetables_alone(store: RolePages):  # noqa: ARG001 - clears the rows
    access = AccountAccess(TEST_DATABASE_URL)
    kept = access.set_apps(PERSON, {"database": "HoP", "syllabus": "hod", "handbook": "admin"})
    assert kept == {"database": "hop", "syllabus": "member", "handbook": "admin"}
