"""The semester plans: classes placed on a calendar before the registrar books them.

Read and edited by anybody signed in. The coordinators and the Head of Department plan a
semester together, with no approval step between them (decided 5 November 2026); what stops
two of them undoing each other is the revision every change names.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from sorbonne.config import config
from sorbonne.services.engine import engine_for
from sorbonne.services.plan_slots import slots_of
from sorbonne.services.plan_versions import NotYours, PlanVersions, VersionNotFound
from sorbonne.services.semester_plans import InvalidPlan, PlanConflict, PlanNotFound, PlanStore

router = APIRouter(prefix="/plans", tags=["plans"])


def get_plans() -> PlanStore:
    return PlanStore(engine_for(config.database_url))


def get_versions() -> PlanVersions:
    return PlanVersions(engine_for(config.database_url))


def _actor(request: Request) -> str:
    staff = getattr(request.state, "staff_user", None)
    return str(getattr(staff, "email", "") or "")


def _admin(request: Request) -> bool:
    return bool(getattr(getattr(request.state, "staff_user", None), "is_admin", False))


def _refused(exc: Exception) -> HTTPException:
    if isinstance(exc, InvalidPlan):
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    if isinstance(exc, PlanConflict):
        who = exc.by or "Somebody"
        return HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"{who} changed this class since you opened it. Look at it again before changing it.",
        )
    if isinstance(exc, NotYours):
        return HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Only whoever saved this version, or a platform administrator, can delete it.",
        )
    if isinstance(exc, VersionNotFound):
        return HTTPException(status.HTTP_404_NOT_FOUND, detail="This version is no longer kept.")
    return HTTPException(status.HTTP_404_NOT_FOUND, detail="Not in this plan.")


class PlanInput(BaseModel):
    termCode: str = Field(min_length=6, max_length=6)
    name: str = Field(default="", max_length=160)


class Holiday(BaseModel):
    date: str = Field(max_length=10)
    label: str = Field(default="", max_length=160)


class PeriodTeacher(BaseModel):
    """A teacher a period is not for: their Active teachers record, and the name shown."""

    id: str = Field(default="", max_length=160)
    name: str = Field(max_length=160)


class ShorterSession(BaseModel):
    """Sessions this long, in minutes, are this much shorter in the period: 90 and 15 (7 Dec 2026)."""

    length: int = Field(ge=0, le=24 * 60)
    cut: int = Field(ge=0, le=24 * 60)


class PeriodCohort(BaseModel):
    """A cohort whose courses needn't make up a period's shorter sessions: FYS (9 Dec 2026)."""

    id: str = Field(min_length=1, max_length=160)
    name: str = Field(min_length=1, max_length=160)


class Period(BaseModel):
    """Ramadan, 18 Feb to 19 Mar, for everybody: any of its rules, each optional."""

    model_config = {"populate_by_name": True}
    label: str = Field(max_length=160)
    start: str = Field(alias="from", max_length=10)
    end: str = Field(alias="to", max_length=10)
    days: list[int] = Field(default_factory=lambda: [1, 2, 3, 4, 5, 6, 7], max_length=7)
    endsBy: str = Field(default="", max_length=5)
    longest: int | None = None
    blockFrom: str = Field(default="", max_length=5)
    blockTo: str = Field(default="", max_length=5)
    dailyMax: int | None = None
    # The department meeting is not for the French teachers whose groups meet then (2 Dec 2026).
    notFor: list[PeriodTeacher] = Field(default_factory=list, max_length=200)
    # Ramadan's sessions a fixed cut shorter, per session length (7 Dec 2026).
    shorter: list[ShorterSession] = Field(default_factory=list, max_length=20)
    # The cohorts that needn't make up what they take: Foundation Year (9 Dec 2026).
    noMakeUp: list[PeriodCohort] = Field(default_factory=list, max_length=30)
    # The mark it is shown by, chosen on the settings page: "moon-star".
    icon: str = Field(default="", max_length=32)


class SettingsInput(BaseModel):
    name: str = Field(default="", max_length=160)
    weekOne: str = Field(default="", max_length=10)
    weeks: int = Field(default=0, ge=0, le=30)
    without: list[str] = Field(default_factory=list, max_length=30)
    # A holiday of several days is a day each (27 Nov 2026), so room for long ones.
    holidays: list[Holiday] = Field(default_factory=list, max_length=400)
    # Absent from a page that does not edit them: the periods there are stay.
    periods: list[Period] | None = Field(default=None, max_length=100)
    # The days part-time teachers' requisitions run; absent, the ones there are stay.
    requisitionFrom: str | None = Field(default=None, max_length=10)
    requisitionTo: str | None = Field(default=None, max_length=10)


class SeriesInput(BaseModel):
    sectionId: str = Field(min_length=1, max_length=60)
    weekday: int = Field(ge=1, le=7)
    startsAt: str = Field(max_length=5)
    endsAt: str = Field(max_length=5)
    room: str = Field(default="", max_length=160)
    teacherName: str = Field(default="", max_length=160)
    weeks: list[int] = Field(min_length=1, max_length=30)
    note: str = Field(default="", max_length=160)


class SeriesChanges(BaseModel):
    weekday: int | None = Field(default=None, ge=1, le=7)
    startsAt: str | None = Field(default=None, max_length=5)
    endsAt: str | None = Field(default=None, max_length=5)
    room: str | None = Field(default=None, max_length=160)
    teacherName: str | None = Field(default=None, max_length=160)
    weeks: list[int] | None = Field(default=None, min_length=1, max_length=30)
    note: str | None = Field(default=None, max_length=160)


class ChangeInput(BaseModel):
    scope: Literal["one", "following", "all"]
    # The teaching week of the class that was opened; not needed for the whole series.
    week: int | None = Field(default=None, ge=1, le=30)
    revision: int = Field(ge=1)
    changes: SeriesChanges


@router.get("")
def list_plans(plans: PlanStore = Depends(get_plans)) -> dict[str, Any]:
    """Semester plans, the department's own timetable of each semester: term codes and names.

    Made before the registrar books the semester. Read a semester's slots with /plans/{term_code}/slots."""
    return {"plans": plans.plans()}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_plan(body: PlanInput, request: Request, plans: PlanStore = Depends(get_plans)) -> dict[str, Any]:
    try:
        return plans.create(body.termCode, body.name, actor=_actor(request))
    except InvalidPlan as exc:
        raise _refused(exc) from exc


@router.get("/{term_code}")
def read_plan(term_code: str, plans: PlanStore = Depends(get_plans)) -> dict[str, Any]:
    """Semester plan in full, every dated class of every week: very large, read /plans/{term_code}/slots instead.

    As its calendar draws it, with the classes still to place and the semester's settings."""
    try:
        return plans.plan(term_code)
    except PlanNotFound as exc:
        raise _refused(exc) from exc


class AdoptInput(BaseModel):
    termId: str = Field(min_length=1, max_length=200)
    name: str = Field(default="", max_length=160)


@router.post("/adopt", status_code=status.HTTP_201_CREATED)
def adopt_semester(body: AdoptInput, request: Request, plans: PlanStore = Depends(get_plans)) -> dict[str, Any]:
    """A Student Hub semester made one of Coordinator Tools' own, with everything kept about it.

    An administrator's, as Week 1 of a Hub semester was: it changes what every page files the
    semester's sets and students under.
    """
    staff = getattr(request.state, "staff_user", None)
    if not getattr(staff, "is_admin", False):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Only an administrator can move a semester into Coordinator Tools."
        )
    try:
        return plans.adopt(body.termId, body.name, actor=_actor(request))
    except InvalidPlan as exc:
        raise _refused(exc) from exc


@router.delete("/{term_code}", status_code=status.HTTP_204_NO_CONTENT)
def delete_plan(term_code: str, plans: PlanStore = Depends(get_plans)) -> None:
    """The semester and the classes placed in it; refused while a cohort has sets or students in it."""
    try:
        plans.delete(term_code)
    except (InvalidPlan, PlanNotFound) as exc:
        raise _refused(exc) from exc


@router.put("/{term_code}/settings")
def settle_plan(
    term_code: str, body: SettingsInput, request: Request, plans: PlanStore = Depends(get_plans)
) -> dict[str, Any]:
    try:
        return plans.settle(term_code, body.model_dump(by_alias=True), actor=_actor(request))
    except (InvalidPlan, PlanNotFound) as exc:
        raise _refused(exc) from exc


# The classes themselves are Groups & CRNs': added, changed and removed there. All the plan
# takes off is one that is no longer there, once nobody needs its placements.
@router.delete("/{term_code}/sections/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_section(
    term_code: str, section_id: str, request: Request, plans: PlanStore = Depends(get_plans)
) -> None:
    try:
        plans.remove_section(term_code, section_id, actor=_actor(request))
    except (InvalidPlan, PlanNotFound) as exc:
        raise _refused(exc) from exc


@router.post("/{term_code}/series", status_code=status.HTTP_201_CREATED)
def place_class(
    term_code: str, body: SeriesInput, request: Request, plans: PlanStore = Depends(get_plans)
) -> dict[str, Any]:
    try:
        return plans.place(term_code, body.model_dump(), actor=_actor(request))
    except (InvalidPlan, PlanNotFound) as exc:
        raise _refused(exc) from exc


@router.patch("/{term_code}/series/{series_id}")
def change_class(
    term_code: str, series_id: str, body: ChangeInput, request: Request, plans: PlanStore = Depends(get_plans)
) -> dict[str, Any]:
    try:
        return plans.change(
            term_code,
            series_id,
            scope=body.scope,
            week=body.week,
            changes=body.changes.model_dump(exclude_none=True),
            revision=body.revision,
            actor=_actor(request),
        )
    except (InvalidPlan, PlanConflict, PlanNotFound) as exc:
        raise _refused(exc) from exc


@router.delete("/{term_code}/series/{series_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_class(  # noqa: PLR0913 - which class, which part of the series, its revision, and who is asking
    term_code: str,
    series_id: str,
    request: Request,
    scope: Literal["one", "following", "all"],
    revision: int,
    week: int | None = None,
    plans: PlanStore = Depends(get_plans),
) -> None:
    try:
        plans.remove(term_code, series_id, scope=scope, week=week, revision=revision, actor=_actor(request))
    except (InvalidPlan, PlanConflict, PlanNotFound) as exc:
        raise _refused(exc) from exc


# ---------------------------------------------------------------------------- versions (18 Dec 2026)
# The plan and its Groups & CRNs kept together at one moment: saved under a name by anybody who
# plans, or kept automatically. Viewed read-only, in the plan's own shape; never put back.


@router.get("/{term_code}/slots")
def read_slots(  # noqa: PLR0913 - one query parameter per way of narrowing
    term_code: str,
    request: Request,
    cohort: str = "",
    course: str = "",
    teacher: str = "",
    day: str = "",
    room: str = "",
    version: str = "",
    plans: PlanStore = Depends(get_plans),
    versions: PlanVersions = Depends(get_versions),
) -> dict[str, Any]:
    """Semester plan timetable slots: when and where each class meets, how many per slot, what is still to place.

    One row per weekly class (day, start, end, course, type, group, CRN, teacher, room, weeks, moved
    weeks). Narrow by cohort, course, teacher, day or room; `version` reads a saved or automatic
    version of the plan instead of the live one."""
    try:
        plan = (
            versions.version(term_code, version, viewer=_actor(request), admin=_admin(request))
            if version
            else plans.plan(term_code)
        )
    except (PlanNotFound, VersionNotFound) as exc:
        raise _refused(exc) from exc
    return slots_of(plan, cohort=cohort, course=course, teacher=teacher, day=day, room=room)


class VersionInput(BaseModel):
    name: str = Field(max_length=200)


@router.get("/{term_code}/versions")
def list_versions(term_code: str, request: Request, versions: PlanVersions = Depends(get_versions)) -> dict[str, Any]:
    """Semester plan versions, saved by name or kept automatically: when, by whom, how many classes."""
    try:
        return {"versions": versions.versions(term_code, viewer=_actor(request), admin=_admin(request))}
    except PlanNotFound as exc:
        raise _refused(exc) from exc


@router.post("/{term_code}/versions", status_code=status.HTTP_201_CREATED)
def save_version(
    term_code: str, body: VersionInput, request: Request, versions: PlanVersions = Depends(get_versions)
) -> dict[str, Any]:
    try:
        return versions.save(term_code, body.name, actor=_actor(request), admin=_admin(request))
    except (InvalidPlan, PlanNotFound) as exc:
        raise _refused(exc) from exc


@router.get("/{term_code}/versions/{version_id}")
def read_version(
    term_code: str, version_id: str, request: Request, versions: PlanVersions = Depends(get_versions)
) -> dict[str, Any]:
    """Semester plan version in full: very large, read /plans/{term_code}/slots?version=… for its slots.

    As the calendar reads a plan, with `version` (what it is) and `catalogues` (its Groups & CRNs as
    the cards read them, for the brief and the workbook)."""
    try:
        return versions.version(term_code, version_id, viewer=_actor(request), admin=_admin(request))
    except VersionNotFound as exc:
        raise _refused(exc) from exc


@router.delete("/{term_code}/versions/{version_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_version(
    term_code: str, version_id: str, request: Request, versions: PlanVersions = Depends(get_versions)
) -> None:
    try:
        versions.delete(term_code, version_id, actor=_actor(request), admin=_admin(request))
    except (InvalidPlan, NotYours, VersionNotFound) as exc:
        raise _refused(exc) from exc
