from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from typing import Any
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from pydantic import BaseModel, Field
from starlette.responses import FileResponse

from sorbonne.config import config
from sorbonne.api.timesheets import get_closures, get_intake
from sorbonne.services import coordinator_directory
from sorbonne.services.time_sheet_closures import TimeSheetClosures
from sorbonne.services.time_sheet_intake import TimeSheetIntake
from sorbonne.services.account_access import HOD, AccountAccess, account_access
from sorbonne.services.department_roles import DepartmentRoles
from sorbonne.services.requisition_export import build_requisition_docx
from sorbonne.services.pay_rates import with_pay
from sorbonne.services.teacher_store import (
    KEEP,
    CommentNotFound,
    NotTheAuthor,
    FolderNameConflict,
    FolderNotEmpty,
    FolderNotFound,
    InvalidPeriod,
    InvalidTimeSheetLink,
    RequisitionNotFound,
    RevisionConflict,
    TeacherNotFound,
    DEFAULT_PERIOD_OPENS_ON,
    TeacherStore,
    TimeSheetNotFound,
)

router = APIRouter(prefix="/teachers", tags=["teachers"])
requisition_router = APIRouter(prefix="/teacher-requisitions", tags=["teacher requisitions"])


class TeacherInput(BaseModel):
    fullName: str = Field(min_length=1, max_length=200)
    email: str = Field(default="", max_length=320)
    phone: str = Field(default="", max_length=80)
    notes: str = Field(default="", max_length=5000)
    taskTemplateIds: list[str] = Field(default_factory=list, max_length=20)
    # "phd", "masters" or "bachelors": which of the department's pay rates they are paid at.
    # Left out, it is left as it was; "" clears it.
    highestDegree: str = Field(default="", max_length=20)


class CreateFolderRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parentId: str | None = None


class MoveTeacherRequest(BaseModel):
    folderId: str | None = None


class CreateTeacherRequisitionRequest(BaseModel):
    label: str = Field(min_length=1, max_length=160)
    academicYear: str = Field(min_length=1, max_length=20)
    sourceRequisitionId: str | None = None


class TimeSheetRequest(BaseModel):
    """A labelled link to the teacher's time sheet, wherever it is kept."""

    label: str = Field(min_length=1, max_length=160)
    academicYear: str = Field(default="", max_length=20)
    url: str = Field(min_length=1, max_length=2000)
    #: The day the pay period starts, as a date. Empty where nobody has said.
    periodStart: str = Field(default="", max_length=10)
    #: On adding: this workbook is the period's record instead of the app's sheet.
    chosenOverApp: bool = False


class RecordChoice(BaseModel):
    """Which sheet is a period's record: one of the teacher's linked workbooks, or "" for the app's."""

    periodStart: str = Field(min_length=10, max_length=10)
    timeSheetId: str = Field(default="", max_length=64)


class RequisitionExportRequest(BaseModel):
    """Which of a teacher's requisitions to put in the zip."""

    ids: list[str] = Field(min_length=1, max_length=50)


class BulkRequisitionExportRequest(BaseModel):
    """Whose requisitions to put in the zip: everything each of these teachers has."""

    teacherIds: list[str] = Field(min_length=1, max_length=200)


class NewRequisitionInput(BaseModel):
    """A requisition drafted for a teacher, saved as it stands."""

    teacherId: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=160)
    academicYear: str = Field(min_length=1, max_length=20)
    content: dict[str, Any]


class RewrittenRequisitionInput(BaseModel):
    """A filed requisition's content rewritten from the planning; its label and year stay."""

    id: str = Field(min_length=1, max_length=80)
    expectedRevision: int = Field(ge=1)
    content: dict[str, Any]


class SaveRequisitionsRequest(BaseModel):
    creates: list[NewRequisitionInput] = Field(default_factory=list, max_length=300)
    updates: list[RewrittenRequisitionInput] = Field(default_factory=list, max_length=300)


class RequisitionIdsRequest(BaseModel):
    """Requisitions of any teachers, to put in one zip."""

    ids: list[str] = Field(min_length=1, max_length=300)
    name: str = Field(default="", max_length=120)


class UpdateTeacherRequisitionRequest(BaseModel):
    expectedRevision: int = Field(ge=1)
    label: str = Field(min_length=1, max_length=160)
    academicYear: str = Field(min_length=1, max_length=20)
    content: dict[str, Any]


def get_store() -> TeacherStore:
    return TeacherStore(config.database_url)


class PayCycleInput(BaseModel):
    """The day of the month this semester's pay periods open on."""

    opensOn: int = Field(ge=1, le=28)


@router.get("/pay-cycles")
def pay_cycles(store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    """Which day each semester's pay periods open on, and the day the rest are paid from.

    Only the semesters somebody has decided about are listed. The default is sent with
    them so the browser does not have to carry a second copy of the department's habit.
    """
    return {"cycles": store.pay_cycles(), "default": DEFAULT_PERIOD_OPENS_ON}


@router.put("/pay-cycles/{term_id}")
def set_pay_cycle(
    term_id: str,
    body: PayCycleInput,
    request: Request,
    store: TeacherStore = Depends(get_store),
) -> dict[str, int]:
    staff = getattr(request.state, "staff_user", None)
    try:
        opens_on = store.set_pay_cycle(term_id, body.opensOn, actor=getattr(staff, "email", "") or "")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"opensOn": opens_on}


@router.get("")
def list_teachers(
    includeArchived: bool = Query(default=False), store: TeacherStore = Depends(get_store)
) -> dict[str, list[dict[str, Any]]]:
    return {"items": store.list_teachers(include_archived=includeArchived)}


@router.post("", status_code=201)
def create_teacher(request: TeacherInput, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.create_teacher(
            full_name=request.fullName.strip(),
            email=request.email.strip(),
            phone=request.phone.strip(),
            notes=request.notes.strip(),
            task_template_ids=request.taskTemplateIds,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/folders")
def list_folders(store: TeacherStore = Depends(get_store)) -> dict[str, list[dict[str, Any]]]:
    return {"items": store.list_folders()}


@router.post("/folders", status_code=201)
def create_folder(request: CreateFolderRequest, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.create_folder(request.name, parent_id=request.parentId)
    except FolderNotFound as exc:
        raise HTTPException(status_code=404, detail="The parent folder was not found.") from exc
    except FolderNameConflict as exc:
        raise HTTPException(status_code=409, detail="A folder with that name already exists.") from exc


@router.delete("/folders/{folder_id}", status_code=204)
def delete_folder(folder_id: str, store: TeacherStore = Depends(get_store)) -> Response:
    try:
        store.delete_folder(folder_id)
    except FolderNotFound as exc:
        raise HTTPException(status_code=404, detail="Folder not found.") from exc
    except FolderNotEmpty as exc:
        raise HTTPException(
            status_code=409, detail="Move all teachers and subfolders before deleting this folder."
        ) from exc
    return Response(status_code=204)


@router.get("/courses/academic-years")
def list_academic_years(store: TeacherStore = Depends(get_store)) -> dict[str, list[str]]:
    """The academic years a syllabus may be written for, read from the imported terms."""
    return {"items": store.list_academic_years()}


@router.get("/courses/by-code")
def list_courses_by_code(
    query: str = Query(default="", max_length=200),
    store: TeacherStore = Depends(get_store),
) -> dict[str, list[dict[str, Any]]]:
    """The course list a syllabus binds to: one entry per course, not per section."""
    return {"items": store.list_courses_by_code(query=query)}


@router.get("/courses")
def list_course_catalogue(
    query: str = Query(default="", max_length=200),
    includeObsolete: bool = Query(default=False),
    store: TeacherStore = Depends(get_store),
) -> dict[str, list[dict[str, Any]]]:
    return {"items": store.list_course_catalogue(query=query, include_obsolete=includeObsolete)}



@router.post("/export/requisitions")
def export_many_teachers_requisitions(
    request: BulkRequisitionExportRequest,
    background_tasks: BackgroundTasks,
    store: TeacherStore = Depends(get_store),
) -> FileResponse:
    """Every requisition of every teacher named, as one zip with a folder each.

    A folder per teacher rather than one flat heap: the names inside already carry the
    teacher, but a payroll run of twenty people unpacked into one directory is a wall of
    files, and the folder is what makes it a set of people again.

    A teacher with no requisitions is not an error — they are simply somebody there was
    nothing to fetch for, and a selection of twelve should not fail because one of them
    has not been contracted yet. The answer says who those were.
    """
    wanted = list(dict.fromkeys(request.teacherIds))
    try:
        teachers = {identifier: store.get_teacher(identifier) for identifier in wanted}
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc

    with NamedTemporaryFile(prefix="scen-requisitions-", suffix=".zip", delete=False) as file:
        bundle_path = Path(file.name)
    background_tasks.add_task(bundle_path.unlink, missing_ok=True)
    written = 0
    empty: list[str] = []
    with TemporaryDirectory() as workspace, ZipFile(bundle_path, "w", ZIP_DEFLATED) as bundle:
        for identifier in wanted:
            teacher = teachers[identifier]
            folder = _safe_stem(teacher["fullName"])
            used: set[str] = set()
            requisitions = store.list_requisitions(identifier)
            if not requisitions:
                empty.append(teacher["fullName"])
                continue
            for summary in requisitions:
                requisition = store.get_requisition(summary["id"])
                document = Path(workspace) / f"{uuid4()}.docx"
                build_requisition_docx({**requisition, "employeeName": teacher["fullName"]}, document)
                name = _export_filename(teacher["fullName"], requisition["academicYear"])
                if name in used:
                    stem, suffix = name.rsplit(".", 1)
                    name = f"{stem}-{requisition['label'] or len(used)}.{suffix}".replace(" ", "-")
                used.add(name)
                bundle.write(document, arcname=f"{folder}/{name}")
                written += 1
    if not written:
        raise HTTPException(
            status_code=404, detail="None of the teachers you chose has a requisition to download."
        )
    return FileResponse(
        bundle_path,
        media_type="application/zip",
        filename="part-time-requisitions.zip",
        headers={"X-Teachers-Without-Requisitions": str(len(empty))},
        background=background_tasks,
    )


# Ahead of "/{teacher_id}" deliberately: routes match in the order they are declared,
# and below this line "summary" would be read as somebody's id.
@router.get("/summary")
def teacher_library_summary(store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    """What every teacher's row shows, in one answer instead of one request per teacher."""
    return {"summary": store.library_summary()}


class CommentInput(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


@router.get("/comment-counts")
def teacher_comment_counts(store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    """How many lines each teacher carries, for the mark on the row."""
    return {"counts": store.comment_counts()}


@router.patch("/comments/{comment_id}")
def edit_teacher_comment(
    comment_id: str, body: CommentInput, request: Request, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    """A line rewritten by whoever wrote it, and nobody else."""
    staff = getattr(request.state, "staff_user", None)
    try:
        return store.edit_comment(comment_id, body=body.body, author_email=getattr(staff, "email", "") or "")
    except CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="That comment is not there any more.") from exc
    except NotTheAuthor as exc:
        raise HTTPException(status_code=403, detail="A comment can only be changed by whoever wrote it.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.delete("/comments/{comment_id}", status_code=204)
def delete_teacher_comment(comment_id: str, request: Request, store: TeacherStore = Depends(get_store)) -> Response:
    """A line is its author's to take back, and nobody else's."""
    staff = getattr(request.state, "staff_user", None)
    try:
        store.remove_comment(comment_id, author_email=getattr(staff, "email", "") or "")
    except CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="That comment is not there any more.") from exc
    except NotTheAuthor as exc:
        raise HTTPException(status_code=403, detail="A comment can only be removed by whoever wrote it.") from exc
    return Response(status_code=204)


@router.get("/{teacher_id}/comments")
def list_teacher_comments(teacher_id: str, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    """Everything said about one teacher, oldest first — a thread reads down."""
    return {"comments": store.comments_of(teacher_id)}


@router.post("/{teacher_id}/comments", status_code=201)
def add_teacher_comment(
    teacher_id: str, body: CommentInput, request: Request, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    """One line on the teacher's thread, signed by whoever is signed in."""
    staff = getattr(request.state, "staff_user", None)
    email = getattr(staff, "email", "") or ""
    return store.add_comment(
        teacher_id=teacher_id,
        body=body.body,
        author_email=email,
        # The name Settings gives them, so one person reads as one person across the app.
        author_name=coordinator_directory.name_for(email, getattr(staff, "name", "") or "") if email else "",
    )


@router.get("/{teacher_id}")
def get_teacher(teacher_id: str, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.get_teacher(teacher_id)
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc


@router.patch("/{teacher_id}")
def update_teacher(teacher_id: str, request: TeacherInput, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.update_teacher(
            teacher_id,
            full_name=request.fullName.strip(),
            email=request.email.strip(),
            phone=request.phone.strip(),
            notes=request.notes.strip(),
            highest_degree=(
                request.highestDegree.strip().lower() if "highestDegree" in request.model_fields_set else KEEP
            ),
        )
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{teacher_id}/archive")
def archive_teacher(teacher_id: str, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.archive_teacher(teacher_id)
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc


@router.post("/{teacher_id}/restore")
def restore_teacher(teacher_id: str, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.restore_teacher(teacher_id)
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc


@router.patch("/{teacher_id}/folder")
def move_teacher_to_folder(
    teacher_id: str, request: MoveTeacherRequest, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    try:
        return store.move_teacher_to_folder(teacher_id, request.folderId)
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc
    except FolderNotFound as exc:
        raise HTTPException(status_code=404, detail="Folder not found.") from exc


@router.get("/{teacher_id}/requisitions")
def list_teacher_requisitions(
    teacher_id: str, store: TeacherStore = Depends(get_store)
) -> dict[str, list[dict[str, Any]]]:
    try:
        return {"items": store.list_requisitions(teacher_id)}
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc


@router.post("/{teacher_id}/requisitions", status_code=201)
def create_teacher_requisition(
    teacher_id: str, request: CreateTeacherRequisitionRequest, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    try:
        return store.create_requisition(
            teacher_id,
            label=request.label.strip(),
            academic_year=request.academicYear.strip(),
            source_requisition_id=request.sourceRequisitionId,
        )
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc
    except RequisitionNotFound as exc:
        raise HTTPException(
            status_code=404, detail="The source requisition was not found on this teacher profile."
        ) from exc


def _bad_link() -> HTTPException:
    return HTTPException(
        status_code=422,
        detail="That is not a web address. Paste the link OneDrive gives you, starting with https://.",
    )


def _bad_period() -> HTTPException:
    return HTTPException(status_code=422, detail="A pay period is named by the day it starts, as a date.")


@router.get("/{teacher_id}/time-sheet-closures")
def list_time_sheet_closures(
    teacher_id: str, closures: TimeSheetClosures = Depends(get_closures)
) -> dict[str, list[dict[str, Any]]]:
    """What the Part-Time Timesheets app last said of each of this teacher's periods it closed:
    closed with nothing to pay, and why — or reopened since."""
    return {"items": closures.for_teacher(teacher_id)}


@router.get("/{teacher_id}/submitted-time-sheets")
def list_submitted_time_sheets(
    teacher_id: str, intake: TimeSheetIntake = Depends(get_intake)
) -> dict[str, list[dict[str, Any]]]:
    """The periods this teacher has had approved in the Part-Time Timesheets app.

    A different thing from the sheets above, which are links to workbooks somebody typed
    in. These arrived whole — the hours claimed, the days worked, who approved them — and
    the record shows them against the period they are for, with what each of its Part Time
    Sheets is paid at.
    """
    return {"items": with_pay(intake.engine, intake.for_teacher(teacher_id))}


@router.get("/{teacher_id}/time-sheets")
def list_teacher_time_sheets(
    teacher_id: str, store: TeacherStore = Depends(get_store)
) -> dict[str, list[dict[str, Any]]]:
    try:
        return {"items": store.list_time_sheets(teacher_id)}
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc


@router.post("/{teacher_id}/time-sheets", status_code=201)
def create_teacher_time_sheet(
    teacher_id: str, request: TimeSheetRequest, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    try:
        return store.create_time_sheet(
            teacher_id,
            label=request.label,
            academic_year=request.academicYear,
            url=request.url,
            period_start=request.periodStart,
            chosen_over_app=request.chosenOverApp,
        )
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc
    except InvalidTimeSheetLink as exc:
        raise _bad_link() from exc
    except InvalidPeriod as exc:
        raise _bad_period() from exc


@router.put("/{teacher_id}/time-sheet-record")
def choose_time_sheet_record(
    teacher_id: str, request: RecordChoice, store: TeacherStore = Depends(get_store)
) -> dict[str, list[dict[str, Any]]]:
    """Which of a period's sheets goes to HR: a workbook linked here, or the app's.

    Only one may, or the month is paid twice. The other stays on the record for reference.
    """
    try:
        return {"items": store.choose_record(teacher_id, request.periodStart, request.timeSheetId)}
    except TeacherNotFound as exc:
        raise HTTPException(status_code=404, detail="Teacher not found.") from exc
    except TimeSheetNotFound as exc:
        raise HTTPException(status_code=404, detail="That workbook is not linked for this period.") from exc
    except InvalidPeriod as exc:
        raise _bad_period() from exc


@router.patch("/{teacher_id}/time-sheets/{time_sheet_id}")
def update_teacher_time_sheet(
    teacher_id: str, time_sheet_id: str, request: TimeSheetRequest, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    try:
        if store.get_time_sheet(time_sheet_id)["teacherId"] != teacher_id:
            raise TimeSheetNotFound
        return store.update_time_sheet(
            time_sheet_id,
            label=request.label,
            academic_year=request.academicYear,
            url=request.url,
            period_start=request.periodStart,
        )
    except TimeSheetNotFound as exc:
        raise HTTPException(status_code=404, detail="Time sheet not found on this teacher profile.") from exc
    except InvalidTimeSheetLink as exc:
        raise _bad_link() from exc
    except InvalidPeriod as exc:
        raise _bad_period() from exc


@router.delete("/{teacher_id}/time-sheets/{time_sheet_id}", status_code=204)
def delete_teacher_time_sheet(
    teacher_id: str, time_sheet_id: str, store: TeacherStore = Depends(get_store)
) -> Response:
    try:
        if store.get_time_sheet(time_sheet_id)["teacherId"] != teacher_id:
            raise TimeSheetNotFound
        store.delete_time_sheet(time_sheet_id)
    except TimeSheetNotFound as exc:
        raise HTTPException(status_code=404, detail="Time sheet not found on this teacher profile.") from exc
    return Response(status_code=204)


def get_account_access() -> AccountAccess:
    return account_access()


def can_approve(request: Request, access: AccountAccess, store: TeacherStore) -> bool:
    """Whether the person signed in may mark requisitions approved: the Head of Department.

    An account given the Head of Department's role in Students and Timetables, or the person
    named Head of Department in Settings, by the address they sign in with. Not every
    administrator: the mark says the Head of Department saw it (user, 16 Dec 2026).
    """
    email = str(getattr(getattr(request.state, "staff_user", None), "email", "") or "").strip().casefold()
    if not email:
        return False
    if access.apps_for(email).get("database") == HOD:
        return True
    head = DepartmentRoles(store.engine).head()
    return email == str(head.get("email") or "").strip().casefold()


@requisition_router.get("")
def list_every_requisition(
    request: Request,
    store: TeacherStore = Depends(get_store),
    access: AccountAccess = Depends(get_account_access),
) -> dict[str, Any]:
    """Every teacher's requisitions, whole: what a semester's are drafted beside."""
    return {"items": store.list_all_requisitions(), "canApprove": can_approve(request, access, store)}


@requisition_router.post("/batch")
def save_requisitions(request: SaveRequisitionsRequest, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    """New requisitions and rewritten ones for several teachers, saved together or not at all."""
    try:
        saved = store.save_requisitions(
            creates=[
                {
                    "teacherId": entry.teacherId,
                    "label": entry.label.strip(),
                    "academicYear": entry.academicYear.strip(),
                    "content": entry.content,
                }
                for entry in request.creates
            ],
            updates=[
                {"id": entry.id, "expectedRevision": entry.expectedRevision, "content": entry.content}
                for entry in request.updates
            ],
        )
    except TeacherNotFound as exc:
        raise HTTPException(
            status_code=404, detail="One of these teachers is no longer in Part-time Teachers."
        ) from exc
    except RequisitionNotFound as exc:
        raise HTTPException(status_code=404, detail="One of these requisitions was deleted.") from exc
    except RevisionConflict as exc:
        raise HTTPException(
            status_code=409,
            detail=(
                "One of these requisitions changed since you opened the list. Nothing was saved; reload and try again."
            ),
        ) from exc
    return {"items": saved}


@requisition_router.post("/export")
def export_requisitions_by_id(
    request: RequisitionIdsRequest,
    background_tasks: BackgroundTasks,
    store: TeacherStore = Depends(get_store),
) -> FileResponse:
    """Requisitions of any teachers, one zip, a form each at its top: "Jane Doe - Semester 2 2026-2027.docx"."""
    wanted = list(dict.fromkeys(request.ids))
    try:
        chosen = [store.get_requisition(identifier) for identifier in wanted]
        teachers = {entry["teacherId"]: store.get_teacher(entry["teacherId"]) for entry in chosen}
    except (RequisitionNotFound, TeacherNotFound) as exc:
        raise HTTPException(status_code=404, detail="One of these requisitions was deleted.") from exc
    with NamedTemporaryFile(prefix="scen-requisitions-", suffix=".zip", delete=False) as file:
        bundle_path = Path(file.name)
    background_tasks.add_task(bundle_path.unlink, missing_ok=True)
    used: set[str] = set()
    with TemporaryDirectory() as workspace, ZipFile(bundle_path, "w", ZIP_DEFLATED) as bundle:
        for requisition in chosen:
            teacher = teachers[requisition["teacherId"]]
            document = Path(workspace) / f"{uuid4()}.docx"
            build_requisition_docx({**requisition, "employeeName": teacher["fullName"]}, document)
            stem = _plain_name(f"{teacher['fullName']} - {requisition['label']} {requisition['academicYear']}")
            name, count = f"{stem}.docx", 1
            while name in used:
                count += 1
                name = f"{stem} ({count}).docx"
            used.add(name)
            bundle.write(document, arcname=name)
    return FileResponse(
        bundle_path,
        media_type="application/zip",
        filename=f"{_plain_name(request.name) or 'requisitions'}.zip",
        background=background_tasks,
    )


@requisition_router.post("/{requisition_id}/approval")
def approve_requisition(
    requisition_id: str,
    request: Request,
    store: TeacherStore = Depends(get_store),
    access: AccountAccess = Depends(get_account_access),
) -> dict[str, Any]:
    return _set_approval(requisition_id, request, store, access, approved=True)


@requisition_router.delete("/{requisition_id}/approval")
def unapprove_requisition(
    requisition_id: str,
    request: Request,
    store: TeacherStore = Depends(get_store),
    access: AccountAccess = Depends(get_account_access),
) -> dict[str, Any]:
    return _set_approval(requisition_id, request, store, access, approved=False)


def _set_approval(
    requisition_id: str, request: Request, store: TeacherStore, access: AccountAccess, *, approved: bool
) -> dict[str, Any]:
    if not can_approve(request, access, store):
        raise HTTPException(status_code=403, detail="Only the Head of Department can approve requisitions.")
    actor = str(getattr(getattr(request.state, "staff_user", None), "email", "") or "")
    try:
        return store.set_approval(requisition_id, approved=approved, actor=actor)
    except RequisitionNotFound as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc


@requisition_router.get("/{requisition_id}")
def get_requisition(requisition_id: str, store: TeacherStore = Depends(get_store)) -> dict[str, Any]:
    try:
        return store.get_requisition(requisition_id)
    except RequisitionNotFound as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc


@requisition_router.patch("/{requisition_id}")
def update_requisition(
    requisition_id: str, request: UpdateTeacherRequisitionRequest, store: TeacherStore = Depends(get_store)
) -> dict[str, Any]:
    try:
        return store.update_requisition(
            requisition_id,
            expected_revision=request.expectedRevision,
            label=request.label.strip(),
            academic_year=request.academicYear.strip(),
            content=request.content,
        )
    except RequisitionNotFound as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc
    except RevisionConflict as exc:
        raise HTTPException(
            status_code=409, detail="This requisition changed elsewhere. Reload it before saving again."
        ) from exc


@requisition_router.delete("/{requisition_id}", status_code=204)
def delete_requisition(requisition_id: str, store: TeacherStore = Depends(get_store)) -> Response:
    try:
        store.delete_requisition(requisition_id)
    except RequisitionNotFound as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc
    return Response(status_code=204)


@requisition_router.get("/{requisition_id}/export")
def export_requisition(
    requisition_id: str, background_tasks: BackgroundTasks, store: TeacherStore = Depends(get_store)
) -> FileResponse:
    try:
        requisition = store.get_requisition(requisition_id)
        teacher = store.get_teacher(requisition["teacherId"])
    except (RequisitionNotFound, TeacherNotFound) as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc
    with NamedTemporaryFile(prefix="scen-requisition-", suffix=".docx", delete=False) as file:
        output_path = Path(file.name)
    build_requisition_docx({**requisition, "employeeName": teacher["fullName"]}, output_path)
    background_tasks.add_task(output_path.unlink, missing_ok=True)
    return FileResponse(
        output_path,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename=_export_filename(teacher["fullName"], requisition["academicYear"]),
        background=background_tasks,
    )


@router.post("/{teacher_id}/requisitions/export")
def export_teacher_requisitions(
    teacher_id: str,
    request: RequisitionExportRequest,
    background_tasks: BackgroundTasks,
    store: TeacherStore = Depends(get_store),
) -> FileResponse:
    """Several of one teacher's requisitions, as one zip of the same documents.

    The single export is unchanged and is what the browser asks for when only one is
    chosen; this exists so that choosing three does not mean three trips to the
    downloads folder. A requisition belonging to somebody else is refused rather than
    quietly dropped, because a zip that is missing one of the things you ticked is
    worse than an error.
    """
    try:
        teacher = store.get_teacher(teacher_id)
        chosen = [store.get_requisition(identifier) for identifier in dict.fromkeys(request.ids)]
    except (RequisitionNotFound, TeacherNotFound) as exc:
        raise HTTPException(status_code=404, detail="Requisition not found.") from exc
    if any(item["teacherId"] != teacher_id for item in chosen):
        raise HTTPException(status_code=404, detail="Those requisitions are not all on this teacher profile.")

    with NamedTemporaryFile(prefix="scen-requisitions-", suffix=".zip", delete=False) as file:
        bundle_path = Path(file.name)
    background_tasks.add_task(bundle_path.unlink, missing_ok=True)
    with TemporaryDirectory() as workspace, ZipFile(bundle_path, "w", ZIP_DEFLATED) as bundle:
        used: set[str] = set()
        for requisition in chosen:
            document = Path(workspace) / f"{uuid4()}.docx"
            build_requisition_docx({**requisition, "employeeName": teacher["fullName"]}, document)
            name = _export_filename(teacher["fullName"], requisition["academicYear"])
            # Two requisitions for one year would otherwise be one name twice in the zip,
            # and the second would replace the first on unpacking.
            if name in used:
                stem, suffix = name.rsplit(".", 1)
                name = f"{stem}-{requisition['label'] or len(used)}.{suffix}".replace(" ", "-")
            used.add(name)
            bundle.write(document, arcname=name)
    return FileResponse(
        bundle_path,
        media_type="application/zip",
        filename=f"{_safe_stem(teacher['fullName'])}-requisitions.zip",
        background=background_tasks,
    )


def _plain_name(name: str) -> str:
    """A name as a file can carry it: its spaces and accents kept, what a file system refuses taken out."""
    kept = "".join("-" if character in '\\/:*?"<>|' or not character.isprintable() else character for character in name)
    return " ".join(kept.split()).strip(" .-")


def _safe_stem(name: str) -> str:
    return "".join(character if character.isalnum() else "-" for character in name).strip("-") or "teacher"


def _export_filename(name: str, academic_year: str) -> str:
    safe_name = "".join(character if character.isalnum() else "-" for character in name).strip("-")
    safe_year = "".join(character if character.isalnum() else "-" for character in academic_year).strip("-")
    return f"Recruitment-Request-{safe_name or 'teacher'}-{safe_year or 'export'}.docx"
