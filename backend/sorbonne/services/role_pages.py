"""Which pages of Students and Timetables each role sees (9 Dec 2026).

Somebody given Students and Timetables is a member, a Head of Department, a Head of
Programme, or an admin of it. An admin sees every page, as an administrator does: whoever
hands out access cannot be shut out of what they hand out. The other roles see the pages an
administrator chose for them in Settings → Roles. A role nobody chose pages for sees every
page, the ones added later included; a Head of Programme starts with the Semester plan alone.

The pages are the browser's: the server keeps each role's list, and the sidebar shows only
those. The data behind them is not locked page by page, since one page reads what others
hold (the Semester plan reads courses, groups, teachers and their preferences).
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from functools import lru_cache
from typing import Any

from sqlalchemy import Engine, text

from sorbonne.config import config
from sorbonne.services.account_access import ADMIN, HOD, HOP, MEMBER
from sorbonne.services.engine import engine_for

#: The roles whose pages are chosen, in the order Settings lists them.
ROLES_WITH_PAGES = (MEMBER, HOD, HOP)
MOST_PAGES = 60
_PAGE = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}$")


class InvalidRolePages(ValueError):
    pass


class RolePages:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def all(self) -> dict[str, list[str] | None]:
        """Every role's pages; None: every page."""
        with self.engine.connect() as connection:
            rows = connection.execute(text("SELECT role, pages FROM role_pages")).mappings().all()
        held = {row["role"]: _pages(row["pages"]) for row in rows}
        return {role: held.get(role) for role in ROLES_WITH_PAGES}

    def pages_for(self, role: str) -> list[str] | None:
        if role not in ROLES_WITH_PAGES:
            return None
        with self.engine.connect() as connection:
            row = connection.execute(text("SELECT pages FROM role_pages WHERE role = :role"), {"role": role}).first()
        return _pages(row[0]) if row else None

    def set(self, role: str, pages: list[str] | None, actor: str = "") -> dict[str, list[str] | None]:
        """A role's pages; None gives it every page, now and later."""
        if role not in ROLES_WITH_PAGES:
            raise InvalidRolePages(f"{role!r} is not a role whose pages are chosen.")
        with self.engine.begin() as connection:
            if pages is None:
                connection.execute(text("DELETE FROM role_pages WHERE role = :role"), {"role": role})
            else:
                chosen = _checked(pages)
                connection.execute(
                    text("""INSERT INTO role_pages (role, pages, updated_at, updated_by)
                            VALUES (:role, :pages, :at, :by)
                            ON CONFLICT (role) DO UPDATE SET pages = excluded.pages,
                                updated_at = excluded.updated_at, updated_by = excluded.updated_by"""),
                    {"role": role, "pages": json.dumps(chosen), "at": datetime.now(UTC).isoformat(), "by": actor},
                )
        return self.all()


def _pages(written: str) -> list[str]:
    try:
        held = json.loads(written or "[]")
    except ValueError:
        return []
    return [page for page in held if isinstance(page, str)] if isinstance(held, list) else []


def _checked(pages: Any) -> list[str]:
    if not isinstance(pages, list) or len(pages) > MOST_PAGES:
        raise InvalidRolePages("Give the pages as a list.")
    chosen: list[str] = []
    for page in pages:
        if not isinstance(page, str) or not _PAGE.fullmatch(page):
            raise InvalidRolePages(f"{page!r} is not a page.")
        if page not in chosen:
            chosen.append(page)
    return chosen


@lru_cache(maxsize=1)
def role_pages() -> RolePages:
    return RolePages(engine_for(config.database_url))


def pages_seen(store: RolePages, apps: dict[str, str], *, platform_admin: bool) -> list[str] | None:
    """The pages of Students and Timetables this person sees; None: every page."""
    role = apps.get("database")
    if platform_admin or role is None or role == ADMIN:
        return None
    return store.pages_for(role)
