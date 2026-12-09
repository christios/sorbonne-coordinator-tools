"""Which pages of Students and Timetables each role sees: an administrator's, in Settings → Roles.

Read by anybody signed in, since a page left out of somebody's sidebar should say why.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from sorbonne.services.role_pages import InvalidRolePages, RolePages, role_pages

router = APIRouter(prefix="/role-pages", tags=["role pages"])


def get_role_pages() -> RolePages:
    return role_pages()


class PagesInput(BaseModel):
    # The pages the role sees; null: every page, the ones added later included.
    pages: list[str] | None = Field(default=None, max_length=60)


@router.get("")
def read(store: RolePages = Depends(get_role_pages)) -> dict[str, Any]:
    return {"roles": store.all()}


@router.put("/{role}")
def change(role: str, body: PagesInput, request: Request, store: RolePages = Depends(get_role_pages)) -> dict[str, Any]:
    staff = getattr(request.state, "staff_user", None)
    if not getattr(staff, "is_admin", False):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only an administrator can choose what a role sees.")
    try:
        return {"roles": store.set(role, body.pages, str(getattr(staff, "email", "") or ""))}
    except InvalidRolePages as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
