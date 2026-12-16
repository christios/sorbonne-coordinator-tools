"""A semester's part-time requisitions, drafted from the planning, saved together, and approved.

The drafting is the browser's (it reads Groups & CRNs as Teaching loads does). What is tested
here is what the server owes it: saving many at once or none, a zip of any teachers' forms,
the Head of Department's approval, and an approval that does not survive a change to what was
approved (user, 16 Dec 2026).
"""

from io import BytesIO
from urllib.parse import unquote
from uuid import uuid4
from zipfile import ZipFile

import pytest
from docx import Document
from docx.oxml.ns import qn
from fastapi import status
from fastapi.testclient import TestClient

from sorbonne.api import teachers as api
from sorbonne.main import app
from sorbonne.services.requisition_export import approval_day, build_requisition_docx
from sorbonne.services.teacher_store import RevisionConflict, TeacherStore, approval_lapses
from tests.conftest import TEST_DATABASE_URL

BASE = "/api/v1/teacher-requisitions"


class Access:
    """Students and Timetables' role for whoever is signed in, as a test says it is."""

    def __init__(self, role: str = "") -> None:
        self.role = role

    def apps_for(self, _email: str) -> dict[str, str]:
        return {"database": self.role} if self.role else {}


@pytest.fixture
def store() -> TeacherStore:
    return TeacherStore(TEST_DATABASE_URL)


@pytest.fixture
def access() -> Access:
    return Access()


@pytest.fixture
def client(store: TeacherStore, access: Access) -> TestClient:
    app.dependency_overrides[api.get_store] = lambda: store
    app.dependency_overrides[api.get_account_access] = lambda: access
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(api.get_store, None)
        app.dependency_overrides.pop(api.get_account_access, None)


def a_teacher(store: TeacherStore, name: str = "") -> dict:
    return store.create_teacher(full_name=name or f"Dr Semester {uuid4()}")


def new(teacher_id: str, body: dict, label: str = "Semester 2") -> dict:
    return {"teacherId": teacher_id, "label": label, "academicYear": "2026-2027", "content": body}


def content(*hours: str, contract: tuple[str, str] = ("2027-01-25", "2027-05-31")) -> dict:
    return {
        "department": "Department of Sciences and Engineering",
        "program": "Foundation year in Sciences",
        "jobTitle": "Part Time Lecturer",
        "classType": "TD",
        "employeeType": "PT",
        "contractFrom": contract[0],
        "contractTo": contract[1],
        "courses": [
            {
                "id": f"line-{index}",
                "crn": f"2400{index}",
                "courseCode": "MATH-001",
                "subjectCode": "MATH",
                "courseNumber": "001",
                "level": "Foundation Year",
                "title": f"Pre-Calculus 1 G.{index}-TD",
                "hours": value,
                "classType": "TD",
            }
            for index, value in enumerate(hours, start=1)
        ],
        "admin": [],
    }


def test_new_requisitions_for_several_teachers_are_saved_in_one_go(client: TestClient, store: TeacherStore):
    first, second = a_teacher(store), a_teacher(store)

    answer = client.post(
        f"{BASE}/batch",
        json={
            "creates": [
                new(first["id"], content("50")),
                new(second["id"], content("21")),
            ]
        },
    )

    assert answer.status_code == status.HTTP_200_OK, answer.text
    saved = answer.json()["items"]
    assert [entry["teacherId"] for entry in saved] == [first["id"], second["id"]]
    assert store.list_requisitions(first["id"])[0]["label"] == "Semester 2"
    assert store.get_requisition(saved[1]["id"])["content"]["courses"][0]["hours"] == "21"
    assert saved[0]["approvedAt"] == ""


def test_a_stale_rewrite_saves_nothing_at_all(client: TestClient, store: TeacherStore):
    """One requisition changed since the list was read refuses the whole save: no half-written semester."""
    teacher, other = a_teacher(store), a_teacher(store)
    filed = store.create_requisition(teacher["id"], label="Semester 2", academic_year="2026-2027")

    answer = client.post(
        f"{BASE}/batch",
        json={
            "creates": [
                {"teacherId": other["id"], "label": "Semester 2", "academicYear": "2026-2027", "content": content("9")}
            ],
            "updates": [{"id": filed["id"], "expectedRevision": filed["revision"] + 5, "content": content("30")}],
        },
    )

    assert answer.status_code == status.HTTP_409_CONFLICT
    assert store.list_requisitions(other["id"]) == []
    assert store.get_requisition(filed["id"])["revision"] == filed["revision"]


def test_a_rewrite_keeps_the_label_and_the_year(store: TeacherStore):
    teacher = a_teacher(store)
    filed = store.create_requisition(teacher["id"], label="Semester 2 (signed)", academic_year="2026-2027")

    [saved] = store.save_requisitions(
        creates=[], updates=[{"id": filed["id"], "expectedRevision": filed["revision"], "content": content("40")}]
    )

    assert saved["label"] == "Semester 2 (signed)"
    assert saved["academicYear"] == "2026-2027"
    assert saved["revision"] == filed["revision"] + 1
    assert store.get_requisition(filed["id"])["content"]["courses"][0]["hours"] == "40"


def test_every_requisition_comes_whole_with_whether_you_may_approve(
    client: TestClient, store: TeacherStore, access: Access
):
    teacher = a_teacher(store)
    [made] = store.save_requisitions(
        creates=[new(teacher["id"], content("50"))],
        updates=[],
    )

    listed = client.get(BASE).json()
    mine = next(entry for entry in listed["items"] if entry["id"] == made["id"])
    assert mine["content"]["courses"][0]["title"] == "Pre-Calculus 1 G.1-TD"
    assert listed["canApprove"] is False

    access.role = "hod"
    assert client.get(BASE).json()["canApprove"] is True


def test_only_the_head_of_department_approves(client: TestClient, store: TeacherStore, access: Access):
    teacher = a_teacher(store)
    made = store.create_requisition(teacher["id"], label="Semester 2", academic_year="2026-2027")

    # The coordinator signed in is an administrator, and that is not enough.
    refused = client.post(f"{BASE}/{made['id']}/approval")
    assert refused.status_code == status.HTTP_403_FORBIDDEN

    access.role = "hod"
    approved = client.post(f"{BASE}/{made['id']}/approval").json()
    assert approved["approvedAt"]
    assert approved["approvedBy"] == "coordinator@sorbonne.ae"
    stored = store.get_requisition(made["id"])
    assert stored["approvedAt"] == approved["approvedAt"]
    # An approval writes nothing anybody wrote: an editor open on it keeps saving.
    assert stored["revision"] == made["revision"]

    undone = client.delete(f"{BASE}/{made['id']}/approval").json()
    assert undone["approvedAt"] == ""
    assert undone["approvalLapsedAt"] == ""


def test_a_change_to_the_hours_takes_the_approval_away(store: TeacherStore):
    teacher = a_teacher(store)
    [made] = store.save_requisitions(
        creates=[new(teacher["id"], content("50"))],
        updates=[],
    )
    store.set_approval(made["id"], approved=True, actor="hod@sorbonne.ae")

    changed = store.update_requisition(
        made["id"], expected_revision=1, label="Semester 2", academic_year="2026-2027", content=content("45")
    )

    assert changed["approvedAt"] == ""
    assert changed["approvalLapsedAt"]
    assert store.get_requisition(made["id"])["approvalLapsedAt"] == changed["approvalLapsedAt"]


def test_renaming_keeps_the_approval(store: TeacherStore):
    teacher = a_teacher(store)
    [made] = store.save_requisitions(
        creates=[new(teacher["id"], content("50"))],
        updates=[],
    )
    store.set_approval(made["id"], approved=True, actor="hod@sorbonne.ae")
    # The editor saves its own ids and blank padding; neither is something the Head approved.
    same = content("50")
    same["courses"][0]["id"] = "another-id"
    same["courses"][0]["title"] += " "

    kept = store.update_requisition(
        made["id"], expected_revision=1, label="Semester 2 (signed)", academic_year="2026-2027", content=same
    )

    assert kept["approvedAt"]
    assert kept["approvalLapsedAt"] == ""


def test_what_the_approval_covers():
    assert approval_lapses(content("50"), content("50", "20"))
    assert approval_lapses(content("50"), content("50", contract=("2027-01-25", "2027-06-30")))
    with_admin = content("50")
    with_admin["admin"] = [{"id": "a", "title": "Invigilation", "hours": "6"}]
    assert approval_lapses(content("50"), with_admin)
    programme = content("50")
    programme["program"] = "Bachelor in Physics"
    assert not approval_lapses(content("50"), programme)


def test_a_rewrite_of_an_approved_requisition_takes_the_approval_away(store: TeacherStore):
    teacher = a_teacher(store)
    filed = store.create_requisition(teacher["id"], label="Semester 2", academic_year="2026-2027")
    store.set_approval(filed["id"], approved=True, actor="hod@sorbonne.ae")

    [saved] = store.save_requisitions(
        creates=[], updates=[{"id": filed["id"], "expectedRevision": filed["revision"], "content": content("12")}]
    )

    assert saved["approvedAt"] == ""
    assert saved["approvalLapsedAt"]


def test_a_rewrite_with_a_stale_revision_raises(store: TeacherStore):
    teacher = a_teacher(store)
    filed = store.create_requisition(teacher["id"], label="Semester 2", academic_year="2026-2027")
    with pytest.raises(RevisionConflict):
        store.save_requisitions(
            creates=[], updates=[{"id": filed["id"], "expectedRevision": 99, "content": content("12")}]
        )


def test_any_teachers_requisitions_come_back_as_one_flat_zip(client: TestClient, store: TeacherStore):
    first, second = a_teacher(store, "Jane Doe"), a_teacher(store, "Sam Lee")
    made = store.save_requisitions(
        creates=[
            {"teacherId": first["id"], "label": "Semester 2", "academicYear": "2026-2027", "content": content("50")},
            {"teacherId": second["id"], "label": "Semester 2", "academicYear": "2026-2027", "content": content("21")},
            {
                "teacherId": second["id"],
                "label": "Semester 2 - Extra hours",
                "academicYear": "2026-2027",
                "content": content("4"),
            },
        ],
        updates=[],
    )

    answer = client.post(f"{BASE}/export", json={"ids": [entry["id"] for entry in made], "name": "Semester 2 2026-27"})

    assert answer.status_code == status.HTTP_200_OK, answer.text
    assert "Semester 2 2026-27.zip" in unquote(answer.headers["content-disposition"])
    names = sorted(ZipFile(BytesIO(answer.content)).namelist())
    assert names == [
        "Jane Doe - Semester 2 2026-2027.docx",
        "Sam Lee - Semester 2 - Extra hours 2026-2027.docx",
        "Sam Lee - Semester 2 2026-2027.docx",
    ]


def test_the_same_name_twice_is_numbered(client: TestClient, store: TeacherStore):
    teacher = a_teacher(store, "Jane Doe")
    made = store.save_requisitions(
        creates=[
            {"teacherId": teacher["id"], "label": "Semester 2", "academicYear": "2026-2027", "content": content("5")},
            {"teacherId": teacher["id"], "label": "Semester 2", "academicYear": "2026-2027", "content": content("6")},
        ],
        updates=[],
    )

    answer = client.post(f"{BASE}/export", json={"ids": [entry["id"] for entry in made]})

    assert sorted(ZipFile(BytesIO(answer.content)).namelist()) == [
        "Jane Doe - Semester 2 2026-2027 (2).docx",
        "Jane Doe - Semester 2 2026-2027.docx",
    ]
    assert "requisitions.zip" in unquote(answer.headers["content-disposition"])


def _head_of_department_date(path) -> str:
    """The Head of Department's Date box: the second cell of the approval table's Date row."""
    body = Document(str(path)).element.body
    approvals = next(
        table
        for table in body.iter(qn("w:tbl"))
        if "Head of Department" in "".join(table.itertext()) and "Signature" in "".join(table.itertext())
    )
    date_row = next(row for row in approvals.findall(qn("w:tr")) if "".join(row.itertext()).startswith("Date"))
    return "".join(text.text or "" for text in date_row.findall(qn("w:tc"))[1].iter(qn("w:t"))).strip()


def test_an_approved_requisition_carries_the_day_in_the_head_of_departments_box(tmp_path):
    approved = tmp_path / "approved.docx"
    build_requisition_docx(
        {"employeeName": "Jane Doe", "content": content("50"), "approvedAt": "2026-12-16T21:30:00+00:00"}, approved
    )
    # Half past nine at night in London is the next morning in Abu Dhabi.
    assert _head_of_department_date(approved) == "12/17/2026"

    plain = tmp_path / "plain.docx"
    build_requisition_docx({"employeeName": "Jane Doe", "content": content("50"), "approvedAt": ""}, plain)
    assert _head_of_department_date(plain) == ""


def test_approval_day_reads_what_is_stored():
    assert approval_day("") == ""
    assert approval_day("2026-12-16T05:00:00+00:00") == "2026-12-16"
    assert approval_day("2026-12-16T05:00:00") == "2026-12-16"
