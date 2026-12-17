"""Who writes the course learning outcomes: read by every syllabus, set by the builder's keeper."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

from sorbonne.config import config
from sorbonne.services import coordinator_directory
from sorbonne.services.engine import engine_for
from sorbonne.services.staff_auth import StaffUser
from sorbonne.services.syllabus_outcome_mode import SyllabusOutcomeMode, UnknownOutcomeMode

router = APIRouter(prefix="/syllabus-outcome-mode", tags=["syllabi"])


def get_outcome_mode() -> SyllabusOutcomeMode:
    return SyllabusOutcomeMode(engine_for(config.database_url))


class OutcomeModeInput(BaseModel):
    mode: str


def _named(mode: dict[str, Any]) -> dict[str, Any]:
    email = mode["updatedBy"]
    return {**mode, "updatedByName": coordinator_directory.name_for(email, "") if email else ""}


@router.get("")
def read_outcome_mode(store: SyllabusOutcomeMode = Depends(get_outcome_mode)) -> dict[str, Any]:
    return _named(store.read())


def require_platform_admin(request: Request) -> StaffUser:
    """Settings are a platform administrator's or an owner's (user, 17 Dec 2026: "allow only
    platform admins/owners to access settings, not the platform specific admin"): the syllabus
    app's administrator no longer changes it; they still keep the catalogue."""
    user = getattr(request.state, "staff_user", None)
    if user is None or not getattr(user, "is_admin", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only a platform administrator can change who writes the outcomes.",
        )
    return user


@router.put("")
def set_outcome_mode(
    body: OutcomeModeInput,
    user: StaffUser = Depends(require_platform_admin),
    store: SyllabusOutcomeMode = Depends(get_outcome_mode),
) -> dict[str, Any]:
    try:
        return _named(store.set(body.mode, actor=user.email))
    except UnknownOutcomeMode as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
