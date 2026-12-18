"""Student records, the cohorts they belong to, and the CRNs a cohort assigns.

Everything here sits behind the staff gate, like the rest of the API. No route accepts a
student's name: a cohort member is an id, and that is all this application keeps.

A handler here is written `def`, not `async def`, wherever it has nothing to await. The
work it does is a sequence of blocking database calls, and a coroutine doing that holds
the event loop for its whole duration — one request at a time, for the entire server. A
plain `def` is run on a worker thread instead, so the page's other requests are answered
while this one waits on the database. Only a handler that genuinely awaits something —
the registrar's portal, a file being read — is a coroutine.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field

from sorbonne.api.team_rosters import get_rosters
from sorbonne.config import config
from sorbonne.services.group_assignment_import import AssignmentImportError, parse_group_assignments
from sorbonne.services.workbook_diff import (
    diff_assignments,
    diff_reference,
    summarize_assignments,
    summarize_reference,
)
from sorbonne.services.group_reference_import import ReferenceImportError, parse_group_reference
from sorbonne.services import coordinator_directory
from sorbonne.services.student_database import (
    ALL_COHORTS,
    CohortNotFound,
    CohortSpansSemesters,
    CommentNotFound,
    CourseNotFound,
    InvalidCohortMove,
    InvalidRule,
    DuplicateFilterName,
    DuplicateLabel,
    SharedSetTaken,
    FilterNotFound,
    GroupNotFound,
    InvalidFilter,
    MAX_PARTS,
    SavedSearch,
    NotTheAuthor,
    ScopeNotFound,
    StudentDatabase,
)
from sorbonne.services.team_rosters import TeamRosterStore, missing_from_channel

router = APIRouter(prefix="/student-database", tags=["student-database"])


def _email(request: Request) -> str:
    """Who is making the change, as the semester plan's versions name them."""
    return str(getattr(getattr(request.state, "staff_user", None), "email", "") or "")

MAX_UPLOAD_BYTES = 20 * 1024 * 1024


def get_database() -> StudentDatabase:
    return StudentDatabase(config.database_url)


class CohortInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    term: str = Field(default="", max_length=80)
    notes: str = Field(default="", max_length=2000)
    # What the cohort expects of its students, as the portal codes it: the majors and the
    # portal terms it spans, and a year level. Required (see `_expecting`): the Cohorts
    # page finds the students who belong to a cohort and are not in it by these, and a
    # cohort that stated none was never offered any — L2-S1 lost sixteen that way.
    majors: list[str] = Field(default_factory=list, max_length=20)
    terms: list[str] = Field(default_factory=list, max_length=20)
    yearLevel: str = Field(default="", max_length=40)
    # What this cohort's sheet is called in the timetable workbook — "BSc-L2" — and the
    # number that workbook gives its first semester, which for Licence 2 is 3.
    workbookTab: str = Field(default="", max_length=24)
    firstSemester: int = Field(default=0, ge=0, le=12)
    # What is always allowed outside our groups — "SPRT", "ENGL-101" — beyond which a
    # registration in no group of the student's is an *outside* verdict.
    allowedCodes: list[str] = Field(default_factory=list, max_length=100)
    # The Teams channels these students belong in, spelled as Teams spells them. None —
    # every cohort until somebody says otherwise — means no comparison is made. Left out,
    # they are left as they are.
    teamsChannels: list[str] | None = Field(default=None, max_length=20)


class MoveInput(BaseModel):
    """Which way along the order, and never further than one place at a time."""

    by: int = Field(ge=-1, le=1)


class RuleInput(BaseModel):
    """One thing that counts as a discrepancy — see services.student_database._clean_rule."""

    id: str = Field(default="", max_length=80)
    field: str = Field(min_length=1, max_length=64)
    kind: str = Field(min_length=1, max_length=20)
    values: list[str] = Field(default_factory=list, max_length=100)
    # The cohort the rule is for; empty for every cohort.
    cohortId: str = Field(default="", max_length=80)


class RulesInput(BaseModel):
    rules: list[RuleInput] = Field(default_factory=list, max_length=50)


class SyncInput(BaseModel):
    """What the portal returned for this view's population, as ids."""

    model_config = ConfigDict(populate_by_name=True)

    student_ids: list[str] = Field(default_factory=list, max_length=20_000, alias="studentIds")


class ViewInput(BaseModel):
    """A new view: a name, and the filter that fixes what it asks for ever after."""

    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    filter: dict[str, list[str]] = Field(default_factory=dict)


class CohortAssignment(BaseModel):
    """Move students into a cohort for one semester, or out of theirs when cohortId is null.

    A cohort holds its students semester by semester, and a student is in one cohort per
    semester: they leave their cohort of THAT semester only.
    """

    model_config = ConfigDict(populate_by_name=True)

    student_ids: list[str] = Field(default_factory=list, max_length=20_000, alias="studentIds")
    cohort_id: str | None = Field(default=None, alias="cohortId")
    #: The semester, as the app names it (the one a set names). Empty is "no semester".
    term_id: str = Field(default="", max_length=200, alias="termId")
    #: Keep the placements in sets open to EVERY cohort — the languages, which are not the
    #: leaving cohort's matrix. Defaults to false so every existing caller is unchanged.
    keep_shared: bool = Field(default=False, alias="keepShared")


class FilterInput(BaseModel):
    """A named registrar search: portal codes only, never anything about a student."""

    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    filter: dict[str, list[str]] = Field(default_factory=dict)
    expected_count: int = Field(default=0, ge=0, le=100_000, alias="expectedCount")


class ScopeInput(BaseModel):
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(default="", max_length=160)
    note: str = Field(default="", max_length=400)
    # Which semester the block belongs to. Blank means "not said yet", which is what the
    # rows migrated from before blocks had semesters carry.
    term_id: str = Field(default="", alias="termId", max_length=80)
    # shared across its courses, or nested inside another set.
    kind: str = Field(default="shared", max_length=20)
    # True for a set the whole department shares — the languages, where the level decides
    # the group and the degree does not.
    openToAll: bool = False
    parent_scope_id: str = Field(default="", alias="parentScopeId", max_length=80)
    # Where the block's column sits in the workbook: which sheet it is on, what its amber
    # column is headed, and which column that was. Set when a workbook is read, and
    # accepted here so a cohort rebuilt through this API — a copy of production into a
    # local database — writes itself back out as the same file rather than one sheet per
    # block. Blank is what a block made by hand has always carried.
    tab: str = Field(default="", max_length=120)
    group_column: str = Field(default="", alias="groupColumn", max_length=160)
    column_index: int = Field(default=0, alias="columnIndex", ge=0, le=16_384)


class CourseInput(BaseModel):
    code: str = Field(min_length=1, max_length=40)
    name: str = Field(default="", max_length=160)
    component: str = Field(default="", max_length=40)


class SectionInput(BaseModel):
    """What the timetabler's workbook says about one section, beyond its CRN."""

    #: Which stretch of the section this is about. 1 unless the course is handed from one
    #: professor to another mid-semester, in which case each half is a part of its own.
    part: int = Field(default=1, ge=1, le=MAX_PARTS)
    #: The sub-row this section belongs to; blank for the whole group's.
    majorId: str = Field(default="", max_length=80)
    teacherId: str = Field(default="", max_length=80)
    hours: str = Field(default="", max_length=40)
    # Free text from the workbook — "Weeks 2,5, 1-hour sessions; weeks 4,6,7,8,10,14, 2 2h-sessions; …"
    sessionsPerWeek: str = Field(default="", max_length=240)
    duration: str = Field(default="", max_length=40)
    weeks: str = Field(default="", max_length=240)
    anticipated: int = Field(default=0, ge=0, le=10_000)
    roomPref: str = Field(default="", max_length=200)
    dayPref: str = Field(default="", max_length=200)
    timePref: str = Field(default="", max_length=200)
    constraints: str = Field(default="", max_length=400)
    comments: str = Field(default="", max_length=400)
    retired: bool = False
    # Whether it is given a slot on the Semester plan (18 Dec 2026): "no", "yes" (a section's own),
    # or "" (a course timetabled, a section as its course). Left out, it stays as it is.
    timetabled: Literal["", "yes", "no"] | None = None


class GroupInput(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    capacity: int = Field(default=0, ge=0, le=10_000)
    note: str = Field(default="", max_length=400)
    # For a group of a nested set: the group of the parent set it sits inside.
    parent_group_id: str = Field(default="", alias="parentGroupId", max_length=80)
    # Every group of that set it goes with; when given, it wins over the single one.
    parent_group_ids: list[str] | None = Field(default=None, alias="parentGroupIds", max_length=60)
    # The major the group takes first, in the registrar's words; blank for nobody's.
    first_for: str = Field(default="", alias="firstFor", max_length=160)
    # The groups this one must be scheduled at the same hour as, for the timetabler.
    parallel_with: list[str] = Field(default_factory=list, alias="parallelWith", max_length=40)
    # A shared group's level for part-time requisitions ("L1"); left out, it stays as it was.
    level: str | None = Field(default=None, max_length=40)
    # The groups it must never meet at the same time as (18 Dec 2026); left out, as it was.
    not_with: list[str] | None = Field(default=None, alias="notWith", max_length=60)


class CellInput(BaseModel):
    """An empty CRN clears the part, which is how a group drops a course or undoes a split.

    `majorId` names the sub-row the cell belongs to; blank is the whole group. `notTaught`
    is a sub-row's word that it is not taught this course at all, CRN or no CRN.
    """

    crn: str = Field(default="", max_length=20)
    teacher: str = Field(default="", max_length=160)
    part: int = Field(default=1, ge=1, le=MAX_PARTS)
    major_id: str = Field(default="", alias="majorId", max_length=80)
    not_taught: bool = Field(default=False, alias="notTaught")


def _refused(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def _expecting(body: CohortInput) -> None:
    """A cohort states what its students are, or the check that finds them cannot run."""
    missing = [
        label
        for label, value in (
            ("its majors", [code for code in body.majors if code.strip()]),
            ("the portal term its students are in", [code for code in body.terms if code.strip()]),
            ("its year level", body.yearLevel.strip()),
        )
        if not value
    ]
    if missing:
        raise _refused(
            f"Say {', '.join(missing[:-1]) + ' and ' + missing[-1] if len(missing) > 1 else missing[0]}. "
            "The Cohorts page reads them to find the students who belong to this cohort and are not in it."
        )


def _linked(database: StudentDatabase, term_id: str) -> None:
    """Sets and sections belong to a semester the registration check can read.

    A set that names no semester at all is not one the pages make — every set is made in a
    semester — and is left to the routes that predate semesters.
    """
    if term_id and not database.semester_is_linked(term_id):
        raise _refused(
            "Link this semester to a portal term on the Semesters page first. "
            "The registration check reads its sets and sections through that link."
        )


def _seated(database: StudentDatabase, placements: dict[str, list[str]], majors: dict[str, str]) -> None:
    """Nobody is placed where there are no seats to measure them against."""
    try:
        unseated = database.unseated(placements, majors)
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc
    if unseated:
        raise _refused(
            f"Give {', '.join(unseated)} seats first, on Groups & CRNs. "
            "Nobody is placed in a group with no seats: there would be nothing to check it against."
        )


def _missing(exc: Exception, what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"That {what} no longer exists.")


def _duplicate(exc: DuplicateLabel, what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"There is already a {what} called {exc}.")


# ----------------------------------------------------------------- cohorts


@router.get("/cohorts")
def list_cohorts(with_all: bool = False, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """The cohorts of students, and All cohorts after them with `?with_all=true`."""
    return {"cohorts": database.list_cohorts(with_all=with_all)}


@router.post("/cohorts", status_code=status.HTTP_201_CREATED)
def create_cohort(body: CohortInput, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    _expecting(body)
    return database.create_cohort(
        name=body.name,
        term=body.term,
        notes=body.notes,
        majors=body.majors,
        terms=body.terms,
        year_level=body.yearLevel,
        allowed_codes=body.allowedCodes,
    )


@router.patch("/cohorts/{cohort_id}")
def update_cohort(
    cohort_id: str, body: CohortInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    _expecting(body)
    try:
        return database.update_cohort(
            cohort_id,
            name=body.name,
            term=body.term,
            notes=body.notes,
            majors=body.majors,
            terms=body.terms,
            year_level=body.yearLevel,
            workbook_tab=body.workbookTab,
            first_semester=body.firstSemester,
            allowed_codes=body.allowedCodes,
            teams_channels=body.teamsChannels,
        )
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


@router.delete("/cohorts/{cohort_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_cohort(cohort_id: str, database: StudentDatabase = Depends(get_database)) -> None:
    try:
        database.delete_cohort(cohort_id)
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    except CohortSpansSemesters as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.get("/cohorts/{cohort_id}/semester-reach")
def semester_reach(cohort_id: str, termId: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:  # noqa: N803 - the query's own name
    """What removing the cohort from that semester would take with it."""
    try:
        return database.semester_reach(cohort_id, termId)
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


class SemesterInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    term_id: str = Field(alias="termId", min_length=1, max_length=200)


@router.post("/cohorts/{cohort_id}/remove-from-semester")
def remove_from_semester(
    cohort_id: str, body: SemesterInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """The cohort out of one semester — its students, its sets — and no other."""
    staff = getattr(request.state, "staff_user", None)
    try:
        return database.remove_from_semester(cohort_id, body.term_id, actor=getattr(staff, "email", "") or "")
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


# ----------------------------------------------------------- discrepancies


@router.get("/discrepancy-rules")
def list_discrepancy_rules(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    return {"rules": database.list_discrepancy_rules()}


@router.put("/discrepancy-rules")
def replace_discrepancy_rules(
    body: RulesInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    try:
        return {"rules": database.replace_discrepancy_rules([rule.model_dump() for rule in body.rules])}
    except InvalidRule as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


# ---------------------------------------------------------------- students


@router.get("/students")
def list_students(view: str = "", database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """One view's students, or everyone we hold when no view is named."""
    return {"students": database.list_students(view)}


# -------------------------------------------------------------------- views


def _may_define_views(request: Request) -> None:
    """A view's filter is fixed at creation, so creating one is what decides a population.

    That is the moment worth guarding, and an administrator is who may decide it: deleting
    one throws away the record of who it returned. Re-syncing an existing view asks the
    same question it has always asked, and is open to any coordinator.
    """
    staff = getattr(request.state, "staff_user", None)
    if not getattr(staff, "is_admin", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an administrator can create or delete a view.",
        )


@router.get("/views")
def list_views(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    return {"views": [_synced_by(view) for view in database.list_views()]}


def _synced_by(row: dict[str, Any]) -> dict[str, Any]:
    """Who last synced it, by the name Settings gives them — the address is what was stored."""
    email = row.get("lastSyncedBy", "")
    return {**row, "lastSyncedByName": coordinator_directory.name_for(email, "") if email else ""}


@router.post("/views", status_code=status.HTTP_201_CREATED)
def create_view(
    body: ViewInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    _may_define_views(request)
    staff = getattr(request.state, "staff_user", None)
    search = SavedSearch(name=body.name, description=body.description, criteria=body.filter)
    try:
        return database.save_filter(search, filter_id=None, actor=getattr(staff, "email", "") or "")
    except InvalidFilter as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except DuplicateFilterName as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=f"There is already a view called {exc}."
        ) from exc


@router.delete("/views/{view_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_view(view_id: str, request: Request, database: StudentDatabase = Depends(get_database)) -> None:
    _may_define_views(request)
    try:
        database.delete_filter(view_id)
    except FilterNotFound as exc:
        raise _missing(exc, "view") from exc


@router.post("/views/{view_id}/sync")
def sync_view(
    view_id: str, body: SyncInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    staff = getattr(request.state, "staff_user", None)
    try:
        return database.sync_view(view_id, body.student_ids, actor=getattr(staff, "email", "") or "")
    except FilterNotFound as exc:
        raise _missing(exc, "view") from exc


@router.post("/students/cohort")
def set_cohort(
    body: CohortAssignment, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, int]:
    staff = getattr(request.state, "staff_user", None)
    actor = getattr(staff, "email", "") or ""
    try:
        return {
            "moved": database.set_cohort(
                body.student_ids, body.cohort_id, body.keep_shared, term_id=body.term_id, actor=actor
            )
        }
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    except InvalidCohortMove as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


class RollOverInput(BaseModel):
    """The semester a cohort's students come from, and the one they are carried into."""

    model_config = ConfigDict(populate_by_name=True)

    from_term_id: str = Field(alias="fromTermId", max_length=200)
    to_term_id: str = Field(alias="toTermId", min_length=1, max_length=200)


@router.post("/cohorts/{cohort_id}/roll-over")
def roll_over(
    cohort_id: str, body: RollOverInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """L1's Semester 1 students into its Semester 2; nobody leaves Semester 1."""
    staff = getattr(request.state, "staff_user", None)
    try:
        return database.roll_over(
            cohort_id, body.from_term_id, body.to_term_id, actor=getattr(staff, "email", "") or ""
        )
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    except InvalidCohortMove as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.get("/cohorts/{cohort_id}/members")
def list_members(
    cohort_id: str, term: str | None = None, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """A cohort's students — in one semester (`?term=`), or in any."""
    try:
        return {"members": database.list_members(cohort_id, term)}
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


@router.get("/cohorts/{cohort_id}/teams-check")
def teams_check(
    cohort_id: str,
    term: str | None = None,
    database: StudentDatabase = Depends(get_database),
    rosters: TeamRosterStore = Depends(get_rosters),
) -> dict[str, Any]:
    """Which of this cohort's members the roster sync's last reading did not list, channel
    by channel, and which channels that reading holds — the ones a cohort can be given.

    The members are the ones `/members` lists, read only when there is a channel to hold
    them against — in one semester when `term` is said. Read across every semester, a
    student who moved from L1 to L2 in Semester 2 was still an L1 member and showed as
    missing from "L1 Students".
    """
    try:
        cohort = database.get_cohort(cohort_id)
        channels = [channel for channel in cohort["teamsChannels"] if channel.strip()]
        members = database.list_members(cohort_id, term) if channels else []
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    reading = rosters.latest()
    student_ids = [member["studentId"] for member in members]
    return {
        "syncedAt": (reading or {}).get("syncedAt", ""),
        "offered": sorted((reading or {}).get("channels") or {}),
        "channels": [
            missing_from_channel(channel=channel, student_ids=student_ids, reading=reading) for channel in channels
        ],
    }


# --------------------------------------------------------------- catalogue


@router.get("/cohorts/{cohort_id}/catalogue")
def read_catalogue(
    cohort_id: str,
    term_id: str | None = None,
    own_only: bool = False,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """One cohort's blocks, for one semester when asked — they differ between them.

    The sets open to every cohort — the languages — are included by default, because a
    reader that forgets them reports a cohort as though its students took no language at
    all. `own_only=true` leaves them out, for the two callers that mean this cohort's own
    paperwork: the course cards and the timetable workbook.
    """
    try:
        return database.read_catalogue(cohort_id, term_id, own_only=own_only)
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


class WorkbookApplyInput(BaseModel):
    term_id: str = Field(default="", alias="termId", max_length=80)
    operations: list[dict[str, Any]] = Field(default_factory=list)


async def _read_workbook(workbook: UploadFile) -> bytes:
    content = await workbook.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That file is empty.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That file is larger than 20 MB.")
    return content


@router.post("/cohorts/{cohort_id}/workbook/preview")
async def preview_workbook(
    cohort_id: str,
    term_id: str = Form(default=""),
    workbook: UploadFile = File(...),
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """What one workbook would change, in both halves, without writing any of it.

    One file carries both: the Reference sheet says what the blocks are, the student tabs
    say who is in them. They were two uploads and are one, because they were always one
    document and asking for it twice only invited the two halves to disagree.
    """
    content = await _read_workbook(workbook)
    try:
        reference = parse_group_reference(content, workbook.filename or "")
    except ReferenceImportError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    # Placements are optional: an unfilled template is a perfectly good source of blocks.
    try:
        read = parse_group_assignments(content, workbook.filename or "")
        placements, placement_note = read.students, ""
        # The student tabs are the only place that says which column a block's group sits
        # in, and that is what orders two blocks sharing a tab when the file is written out.
        for scope in reference.scopes:
            scope.column_index = read.columns.get(scope.code.upper(), 0)
    except AssignmentImportError as exc:
        placements, placement_note = {}, str(exc)

    # A cohort's workbook still carrying the languages (FYS's did, while LANG was its) leaves
    # them alone: they are All cohorts' now, and made or placed there. Read as this cohort's,
    # LANG would be offered as a new set of its own and its students placed in that.
    if cohort_id != ALL_COHORTS:
        theirs = database.all_cohorts_codes(term_id)
        dropped = sorted({scope.code for scope in reference.scopes if scope.code.upper() in theirs})
        if dropped:
            reference.scopes = [scope for scope in reference.scopes if scope.code.upper() not in theirs]
            placements = {
                student: {code: label for code, label in held.items() if code.upper() not in theirs}
                for student, held in placements.items()
            }
            one = len(dropped) == 1
            left_alone = (
                f"{', '.join(dropped)} left alone: {'it is' if one else 'they are'} set up on All cohorts, "
                f"so import {'it' if one else 'them'} there."
            )
            placement_note = f"{placement_note} {left_alone}".strip()

    try:
        held = database.catalogue_for_diff(cohort_id, term_id)
        groups = database.group_ids_by_label(cohort_id, term_id)
        assigned = database.assignments_of(cohort_id)
        known_students = database.student_ids_of(cohort_id, term_id)
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc

    # Placements are compared by block code, which is how the workbook names them.
    scope_code_of = {group_id: code for code, labels in groups.items() for group_id in labels.values()}
    held_placements: dict[str, dict[str, str]] = {}
    for student, by_scope in assigned.items():
        for _, group_id in by_scope.items():
            code = scope_code_of.get(group_id)
            if code:
                held_placements.setdefault(student, {})[code] = _label_of(groups, code, group_id)

    blocks = diff_reference(held=held, incoming=reference)
    placement_diff = diff_assignments(
        held=held_placements, incoming=placements, groups=groups, known_students=known_students
    )
    return {
        "filename": workbook.filename or "",
        "sheet": reference.sheet,
        "style": reference.style,
        "reference": {"blocks": blocks, "summary": summarize_reference(blocks)},
        "placements": {
            **placement_diff,
            "summary": summarize_assignments(placement_diff),
            "note": placement_note,
        },
    }


def _label_of(groups: dict[str, dict[str, str]], scope_code: str, group_id: str) -> str:
    for label, identifier in groups.get(scope_code, {}).items():
        if identifier == group_id:
            return label
    return ""


@router.post("/cohorts/{cohort_id}/workbook/apply")
def apply_workbook(
    cohort_id: str,
    body: WorkbookApplyInput,
    request: Request,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Carry out only the rows the coordinator ticked."""
    if not body.operations:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nothing was approved, so nothing was applied.",
        )
    staff = getattr(request.state, "staff_user", None)
    try:
        return database.apply_workbook_changes(
            cohort_id, body.term_id, body.operations, actor=getattr(staff, "email", "") or ""
        )
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc


@router.post("/cohorts/{cohort_id}/scopes", status_code=status.HTTP_201_CREATED)
def add_scope(
    cohort_id: str, body: ScopeInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, str]:
    _linked(database, body.term_id)
    try:
        return {
            "id": database.add_scope(
                cohort_id,
                code=body.code,
                name=body.name,
                note=body.note,
                term_id=body.term_id,
                kind=body.kind,
                parent_scope_id=body.parent_scope_id,
                open_to_all=body.openToAll,
                tab=body.tab,
                group_column=body.group_column,
                column_index=body.column_index,
            )
        }
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc
    except DuplicateLabel as exc:
        raise _duplicate(exc, "block") from exc
    except SharedSetTaken as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.patch("/scopes/{scope_id}")
def update_scope(
    scope_id: str, body: ScopeInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    try:
        database.update_scope(
            scope_id,
            code=body.code,
            name=body.name,
            note=body.note,
            kind=body.kind,
            parent_scope_id=body.parent_scope_id,
            open_to_all=body.openToAll,
        )
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    except DuplicateLabel as exc:
        raise _duplicate(exc, "block") from exc
    except SharedSetTaken as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return {"saved": True}


class CarryInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    term_id: str = Field(alias="termId", min_length=1, max_length=200)
    #: Bring the exemptions of students still held there. A reason is a judgement made again.
    exemptions: bool = True


@router.get("/scopes/{scope_id}/carry-preview")
def carry_preview(scope_id: str, termId: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:  # noqa: N803
    """The exemptions carrying the set into `termId` would bring, by reason, and how many stay behind."""
    try:
        return database.carry_preview(scope_id, termId)
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc


@router.post("/scopes/{scope_id}/carry", status_code=status.HTTP_201_CREATED)
def carry_scope(
    scope_id: str, body: CarryInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """The set made again in another semester — its courses, groups and, when asked, its
    exemptions; not its CRNs or placements. Semester 2's LANG from Semester 1's."""
    try:
        return database.carry_scope(scope_id, body.term_id, exemptions=body.exemptions)
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    except DuplicateLabel as exc:
        raise _duplicate(exc, "block in that semester") from exc
    except (SharedSetTaken, InvalidCohortMove) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.delete("/scopes/{scope_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_scope(scope_id: str, request: Request, database: StudentDatabase = Depends(get_database)) -> None:
    try:
        database.delete_scope(scope_id, actor=_email(request))
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc


@router.post("/scopes/{scope_id}/courses", status_code=status.HTTP_201_CREATED)
def add_course(
    scope_id: str, body: CourseInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, str]:
    try:
        return {
            "id": database.add_course(
                scope_id, code=body.code, name=body.name, component=body.component
            )
        }
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc


@router.patch("/courses/{course_id}")
def update_course(
    course_id: str, body: CourseInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    try:
        database.update_course(
            course_id, code=body.code, name=body.name, component=body.component
        )
    except CourseNotFound as exc:
        raise _missing(exc, "course") from exc
    return {"saved": True}


@router.post("/scopes/{scope_id}/move")
def move_scope(
    scope_id: str, body: MoveInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    """One place up or down the order its cohort's sets are read in."""
    try:
        database.move_scope(scope_id, body.by)
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    return {"saved": True}


@router.patch("/courses/{course_id}/request")
def update_course_request(
    course_id: str, body: SectionInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    """What the course asks of the timetable, which its sections may each answer differently."""
    try:
        database.update_course_request(
            course_id,
            teacher_id=body.teacherId,
            hours=body.hours,
            sessions_per_week=body.sessionsPerWeek,
            duration=body.duration,
            weeks=body.weeks,
            anticipated=body.anticipated,
            room_pref=body.roomPref,
            day_pref=body.dayPref,
            time_pref=body.timePref,
            constraints=body.constraints,
            comments=body.comments,
            timetabled=body.timetabled,
        )
    except CourseNotFound as exc:
        raise _missing(exc, "course") from exc
    return {"saved": True}


@router.delete("/courses/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_course(course_id: str, request: Request, database: StudentDatabase = Depends(get_database)) -> None:
    database.delete_course(course_id, actor=_email(request))


class AssignmentInput(BaseModel):
    """`groupId: null` means "not decided yet", which readiness keeps reporting."""

    student_ids: list[str] = Field(default_factory=list, max_length=20_000, alias="studentIds")
    group_id: str | None = Field(default=None, alias="groupId")
    #: The sub-row they all take, when the group has sub-rows and they share one.
    major_id: str = Field(default="", alias="majorId", max_length=80)
    #: Or one per student, which wins over `majorId` where it names them.
    majors: dict[str, str] = Field(default_factory=dict, max_length=20_000)


@router.put("/scopes/{scope_id}/assignments")
def assign_students(
    scope_id: str,
    body: AssignmentInput,
    request: Request,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Put students in a group of this scope, or take them out of it.

    One group per student per scope: their enrolment is the union of the groups they hold,
    so assigning replaces whatever they had for this scope rather than adding to it. An id
    the block's cohort does not hold comes back under `skipped` rather than being placed.
    """
    if body.group_id:
        _seated(
            database,
            {body.group_id: body.student_ids},
            {student: body.majors.get(student) or body.major_id for student in body.student_ids},
        )
    staff = getattr(request.state, "staff_user", None)
    actor = getattr(staff, "email", "") or ""
    try:
        return database.assign_many(
            scope_id=scope_id,
            student_ids=body.student_ids,
            group_id=body.group_id,
            major_id=body.major_id,
            majors=body.majors,
            actor=actor,
        )
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc


MAX_PLACEMENTS = 20_000


class PlacementsInput(BaseModel):
    """A whole fill: which students go in which group of the block, and on which sub-row."""

    placements: dict[str, list[str]] = Field(default_factory=dict)
    #: student id -> the sub-row they take in the group they were put in.
    majors: dict[str, str] = Field(default_factory=dict, max_length=20_000)


@router.put("/scopes/{scope_id}/placements")
def place_students(
    scope_id: str,
    body: PlacementsInput,
    request: Request,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """Write a previewed fill, all of it or none of it.

    The fill itself is worked out in the browser, which is where the names and programmes
    it orders by are held; only `id -> group` arrives here.
    """
    if sum(len(students) for students in body.placements.values()) > MAX_PLACEMENTS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That is too many students at once.")
    _seated(database, body.placements, body.majors)
    staff = getattr(request.state, "staff_user", None)
    actor = getattr(staff, "email", "") or ""
    try:
        return database.place_many(scope_id=scope_id, placements=body.placements, majors=body.majors, actor=actor)
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc


@router.get("/cohorts/{cohort_id}/assignments")
def read_assignments(cohort_id: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    try:
        return {"assignments": database.assignments_of(cohort_id), "majors": database.assignment_majors_of(cohort_id)}
    except CohortNotFound as exc:
        raise _missing(exc, "cohort") from exc


@router.post("/scopes/{scope_id}/groups", status_code=status.HTTP_201_CREATED)
def add_group(
    scope_id: str, body: GroupInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, str]:
    try:
        return {
            "id": database.add_group(
                scope_id,
                label=body.label,
                capacity=body.capacity,
                note=body.note,
                parent_group_id=body.parent_group_id,
                parallel_with=body.parallel_with,
                parent_group_ids=body.parent_group_ids,
                first_for=body.first_for,
            )
        }
    except ScopeNotFound as exc:
        raise _missing(exc, "block") from exc
    except DuplicateLabel as exc:
        raise _duplicate(exc, "group") from exc


class MajorInput(BaseModel):
    """One sub-row of a group: a major it holds, as the registrar spells it, and its seats."""

    program: str = Field(min_length=1, max_length=160)
    seats: int = Field(default=0, ge=0, le=10_000)


@router.post("/groups/{group_id}/majors", status_code=status.HTTP_201_CREATED)
def add_major(
    group_id: str, body: MajorInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, str]:
    try:
        return {"id": database.add_major(group_id, program=body.program, seats=body.seats)}
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc
    except DuplicateLabel as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="This group already holds that programme.") from exc


@router.patch("/majors/{major_id}")
def update_major(
    major_id: str, body: MajorInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    try:
        database.update_major(major_id, program=body.program, seats=body.seats)
    except GroupNotFound as exc:
        raise _missing(exc, "sub-row") from exc
    except DuplicateLabel as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="This group already holds that programme.") from exc
    return {"saved": True}


@router.delete("/majors/{major_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_major(major_id: str, database: StudentDatabase = Depends(get_database)) -> None:
    try:
        database.remove_major(major_id)
    except GroupNotFound as exc:
        raise _missing(exc, "sub-row") from exc


@router.patch("/groups/{group_id}")
def update_group(
    group_id: str, body: GroupInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    try:
        database.update_group(
            group_id,
            label=body.label,
            capacity=body.capacity,
            note=body.note,
            parent_group_id=body.parent_group_id,
            parallel_with=body.parallel_with,
            parent_group_ids=body.parent_group_ids,
            first_for=body.first_for,
            level=body.level,
            not_with=body.not_with,
        )
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc
    except DuplicateLabel as exc:
        raise _duplicate(exc, "group") from exc
    return {"saved": True}


@router.delete("/groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_group(group_id: str, request: Request, database: StudentDatabase = Depends(get_database)) -> None:
    database.delete_group(group_id, actor=_email(request))


@router.patch("/groups/{group_id}/courses/{course_id}")
def update_section(
    group_id: str, course_id: str, body: SectionInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool]:
    """Everything the workbook says about a section but its CRN, which `PUT` sets."""
    try:
        database.update_section(
            group_id=group_id,
            course_id=course_id,
            part=body.part,
            major_id=body.majorId,
            teacher_id=body.teacherId,
            hours=body.hours,
            sessions_per_week=body.sessionsPerWeek,
            duration=body.duration,
            weeks=body.weeks,
            anticipated=body.anticipated,
            room_pref=body.roomPref,
            day_pref=body.dayPref,
            time_pref=body.timePref,
            constraints=body.constraints,
            comments=body.comments,
            retired=body.retired,
            timetabled=body.timetabled,
        )
    except GroupNotFound as exc:
        raise _missing(exc, "group") from exc
    except CourseNotFound as exc:
        raise _missing(exc, "course") from exc
    return {"saved": True}


@router.get("/course-cards")
def course_cards(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """Every cohort's blocks, every semester: the one list the cards page shows."""
    return {"cohorts": database.list_catalogues()}


class ExemptionInput(BaseModel):
    """Why this student does not take this course of their set, in the coordinator's words."""

    reason: str = Field(default="", max_length=400)


class CommentInput(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


@router.get("/students/{student_id}/comments")
def list_comments(student_id: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """The student's thread, oldest first.

    Each line is signed with what Settings calls its author TODAY, falling back to the
    name stamped when it was written — so a name corrected in Settings corrects every
    line, and somebody since removed from the list keeps the signature they had.
    """
    names: dict[str, str] = {}
    comments = database.comments_of(student_id)
    for comment in comments:
        email = comment["authorEmail"]
        if email and email not in names:
            names[email] = coordinator_directory.name_for(email, comment["authorName"])
        comment["authorName"] = names.get(email) or comment["authorName"]
    return {"comments": comments}


@router.post("/students/{student_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(
    student_id: str, body: CommentInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """One line on the thread, signed by whoever is signed in and dated by the server."""
    if not body.body.strip():
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="A comment has to say something.")
    staff = getattr(request.state, "staff_user", None)
    email = getattr(staff, "email", "") or ""
    return database.add_comment(
        student_id=student_id,
        body=body.body,
        author_email=email,
        # The name Settings gives them, not the one the session happens to carry.
        author_name=coordinator_directory.name_for(email, getattr(staff, "name", "") or "") if email else "",
    )


@router.patch("/comments/{comment_id}")
def edit_comment(
    comment_id: str, body: CommentInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """A line rewritten by whoever wrote it."""
    staff = getattr(request.state, "staff_user", None)
    try:
        return database.edit_comment(comment_id, body=body.body, author_email=getattr(staff, "email", "") or "")
    except CommentNotFound as exc:
        raise _missing(exc, "comment") from exc
    except NotTheAuthor as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Only the person who wrote a comment can change it."
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc


@router.delete("/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_comment(comment_id: str, request: Request, database: StudentDatabase = Depends(get_database)) -> None:
    staff = getattr(request.state, "staff_user", None)
    try:
        database.remove_comment(comment_id, author_email=getattr(staff, "email", "") or "")
    except CommentNotFound as exc:
        raise _missing(exc, "comment") from exc
    except NotTheAuthor as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Only the person who wrote a comment can remove it."
        ) from exc


@router.get("/comments/summary")
def comment_summary(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """How many comments each student carries — what the rows show before anyone opens one."""
    return {"counts": database.comment_counts()}


class DismissalInput(BaseModel):
    """Which warning, and whether it is being dismissed or brought back.

    The key travels in the body rather than in the path. A warning's key is built from
    student ids, portal codes and CRNs joined by whatever punctuation reads best — bars,
    colons, arrows — and some of it comes from the portal, so it is not something to put
    through a URL and hope.
    """

    key: str = Field(min_length=1, max_length=600)
    dismissed: bool


@router.get("/warning-dismissals")
def list_dismissals(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """Every warning the department has decided to live with, and who decided it.

    Signed with what Settings calls that person today, falling back to the name stamped
    when it was dismissed — the same way a comment is signed, so one person reads as one
    person across the application.
    """
    names: dict[str, str] = {}
    dismissals = database.dismissals()
    for dismissal in dismissals:
        email = dismissal["byEmail"]
        if email and email not in names:
            names[email] = coordinator_directory.name_for(email, dismissal["byName"])
        dismissal["byName"] = names.get(email) or dismissal["byName"]
    return {"dismissals": dismissals}


@router.put("/warning-dismissals")
def set_dismissal(
    body: DismissalInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, Any]:
    """Dismiss a warning for everybody, or bring it back for everybody."""
    if not body.dismissed:
        database.restore_warning(body.key)
        return {"dismissal": None}
    staff = getattr(request.state, "staff_user", None)
    email = getattr(staff, "email", "") or ""
    return {
        "dismissal": database.dismiss_warning(
            key=body.key,
            by_email=email,
            # The name Settings gives them, not the one the session happens to carry.
            by_name=coordinator_directory.name_for(email, getattr(staff, "name", "") or "") if email else "",
        )
    }


class MoveDismissalsInput(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    from_term_id: str = Field(alias="fromTermId", min_length=1, max_length=200)
    to_term_id: str = Field(alias="toTermId", min_length=1, max_length=200)


@router.post("/warning-dismissals/move-semester")
def move_dismissals(
    body: MoveDismissalsInput, request: Request, database: StudentDatabase = Depends(get_database)
) -> dict[str, int]:
    """Refile one semester's dismissals under another semester's id, keeping who made each.

    For an administrator: it rewrites decisions every coordinator made, once, when a
    semester has moved to a new id.
    """
    staff = getattr(request.state, "staff_user", None)
    if not getattr(staff, "is_admin", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only an administrator can move dismissals.")
    return {"moved": database.move_dismissals(body.from_term_id, body.to_term_id)}


@router.get("/exemptions")
def list_every_exemption(database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """Every student's exemptions, for the Students table's "Exempt from" column."""
    return {"exemptions": database.every_exemption()}


@router.get("/cohorts/{cohort_id}/exemptions")
def list_exemptions(cohort_id: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """Who, in this cohort's sets, does not take one of the courses their group teaches."""
    return {"exemptions": database.exemptions_of(cohort_id)}


@router.put("/students/{student_id}/exemptions/{course_id}")
def set_exemption(
    student_id: str,
    course_id: str,
    body: ExemptionInput,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, bool]:
    """Record that a student in the group does not take this course of its set.

    A fact on the server rather than a dismissal in a browser: the register stops expecting
    that section of them for everybody who looks, not only on the laptop that said so.
    """
    try:
        database.set_exemption(student_id=student_id, course_id=course_id, reason=body.reason)
    except CourseNotFound as exc:
        raise _missing(exc, "course") from exc
    return {"saved": True}


@router.delete("/students/{student_id}/exemptions/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
def clear_exemption(
    student_id: str, course_id: str, database: StudentDatabase = Depends(get_database)
) -> None:
    database.clear_exemption(student_id=student_id, course_id=course_id)


class ApprovalInput(BaseModel):
    note: str = Field(default="", max_length=400)


def _signed(request: Request) -> tuple[str, str]:
    """Who is signed in: their email, and the name Settings gives them."""
    staff = getattr(request.state, "staff_user", None)
    email = getattr(staff, "email", "") or ""
    return email, coordinator_directory.name_for(email, getattr(staff, "name", "") or "") if email else ""


@router.get("/students/{student_id}/approvals")
def list_approvals(student_id: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """The electives a coordinator has approved for this student, by portal term."""
    return {"approvals": [_named(entry, "approvedBy") for entry in database.approvals_of(student_id)]}


@router.put("/students/{student_id}/approvals/{term_code}/{course_code}")
def set_approval(  # noqa: PLR0913 - the path names the approval, the body its note
    student_id: str,
    term_code: str,
    course_code: str,
    body: ApprovalInput,
    request: Request,
    database: StudentDatabase = Depends(get_database),
) -> dict[str, Any]:
    """This student may take this course outside our groups, this term.

    A decision on the server, signed by whoever made it: the register stops warning about
    it for everybody who looks, and the History card says whose call it was.
    """
    email, _name = _signed(request)
    try:
        saved = database.set_approval(
            student_id=student_id, term_code=term_code, course_code=course_code, note=body.note, actor=email
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    return _named(saved, "approvedBy")


@router.delete("/students/{student_id}/approvals/{term_code}/{course_code}", status_code=status.HTTP_204_NO_CONTENT)
def clear_approval(
    student_id: str,
    term_code: str,
    course_code: str,
    request: Request,
    database: StudentDatabase = Depends(get_database),
) -> None:
    email, _name = _signed(request)
    database.clear_approval(student_id=student_id, term_code=term_code, course_code=course_code, actor=email)


@router.get("/students/{student_id}/history")
def student_history(student_id: str, database: StudentDatabase = Depends(get_database)) -> dict[str, Any]:
    """Everything the server has seen happen to one student: cohort moves, placements and
    removals, registrations that appeared or went, approvals — newest first, each signed."""
    return {"entries": [_named(entry, "author") for entry in database.history_of(student_id)]}


def _named(entry: dict[str, Any], key: str) -> dict[str, Any]:
    """The signer's name beside their email, from Settings — the email is what was stored."""
    email = entry.get(key, "")
    return {**entry, f"{key}Name": coordinator_directory.name_for(email, "") if email else ""}


@router.put("/groups/{group_id}/courses/{course_id}")
def set_cell(
    group_id: str, course_id: str, body: CellInput, database: StudentDatabase = Depends(get_database)
) -> dict[str, bool | str]:
    # A CRN is what the registration check compares; clearing one, or "not taught", needs no link.
    if body.crn.strip() and not body.not_taught:
        try:
            _linked(database, database.semester_of_group(group_id))
        except GroupNotFound as exc:
            raise _missing(exc, "group") from exc
    carried = database.set_cell(
        group_id=group_id,
        course_id=course_id,
        crn=body.crn,
        teacher=body.teacher,
        part=body.part,
        major_id=body.major_id,
        not_taught=body.not_taught,
    )
    # The teacher the CRN brought from its old group, for the page to keep when it saves the rest.
    return {"saved": True, "teacherId": carried}
