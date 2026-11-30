"""The portal's courses, teachers and a student's registrations, kept the way its students are.

Students taught the pattern: a saved filter is a fixed question to the registrar portal,
a sync is the answer to that question today, and the difference between the two answers
is the only honest way to say "no longer in the portal". The three lists here follow it
exactly, so a coordinator who knows the Students page knows these.

What is shared and what is not is decided per list, not per row. A course and a teacher
are the department's public business — the timetable prints both — and are kept whole.
A registration is a student id against a CRN, which is the same fact a group assignment
already is; the student's name arrives with the pull and goes no further than the browser.

A term link ties a Student Hub semester to the portal term code it is, so a CRN typed in
a group, a CRN the Hub teaches, and a CRN the portal registered can be the same CRN.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Protocol
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from sorbonne.services.engine import engine_for
from sorbonne.services.checks import BY_NAME, Setting, settled
from sorbonne.services.section_collisions import collisions
from sorbonne.services.teacher_wishes import BY_HAND
from sorbonne.services.student_database import (
    DuplicateFilterName,
    FilterNotFound,
    StudentDatabase,
    _check_criteria,
    _clean_ids,
    _now,
    _text,
    allows,
)

KINDS = ("courses", "teachers", "registrations")


class UnknownKind(Exception):
    pass


class ActiveCourseNotFound(Exception):
    """An active course id nothing holds any more."""


class InvalidParent(ValueError):
    """A parent CRN that would make nonsense of the register, and why."""


class PortalTeacherNotFound(Exception):
    """The portal has no such teacher — the list it came from is older than the list here."""


class PortalTeacherAlreadyLinked(Exception):
    """Somebody else on the department's list is already that portal profile."""


class PartTimeTeacherNotFound(Exception):
    pass


class PartTimeTeacherAlreadyLinked(Exception):
    pass


#: A teacher's status for the budget: full-time, part-time, visiting professor, PhD or
#: postdoc. Blank goes by the portal's type.
STAFF_STATUSES = ("", "FT", "PT", "VP", "PHD")


class ActiveTeacherNotFound(Exception):
    pass


class UnknownCheck(ValueError):
    """A check name the code does not know. Storing it would hide a row for ever."""


class NotACohortsCheck(ValueError):
    """A cohort's answer to a check that is the department's alone. Nothing would read it."""


@dataclass(frozen=True)
class Mismatch:
    """One way a student's registration differs from the group we placed them in."""

    student_id: str
    term_id: str
    term_code: str
    course_code: str
    # missing: placed, not registered · wrong: registered elsewhere · extra: registered in
    # a section we did not place them in · unplaced: registered, but in no group of ours ·
    # doubled: registered in two sections of one set, which no student can attend ·
    # collides: in one of ours and another department's at the same hour
    kind: str
    # Every section of this course our blocks give the student: a course taught as a
    # lecture and a tutorial gives them two, and both are right.
    expected: list[str]
    registered: list[str]
    # The same, but NOT narrowed to what has yet to finish: a half that has finished is
    # still one of ours. Only `expected` says what to add; only this says what to remove,
    # and collapsing the two is how a finished half came to be proposed for removal.
    ever_expected: list[str] = field(default_factory=list)
    # The set a `doubled` verdict is about. Empty for the verdicts that are about a course.
    scope_code: str = ""

    def as_payload(self) -> dict[str, Any]:
        return {
            "studentId": self.student_id,
            "termId": self.term_id,
            "termCode": self.term_code,
            "courseCode": self.course_code,
            "kind": self.kind,
            "scopeCode": self.scope_code,
            "expected": self.expected,
            "registered": self.registered,
            "everExpected": self.ever_expected,
        }


@dataclass(frozen=True)
class Elective:
    """A course a student is registered in that no set of their cohort teaches.

    Not a difference and not a fault, which is why it is not a `Mismatch`. A student may
    take sport, a language another department runs, or a minor; the platform's groups have
    nothing to say about any of them. What a coordinator wants is to SEE them — beside the
    student, on the table and on their record — rather than to be warned about them. They
    were warnings for one afternoon and read as thirty faults on a clean cohort.

    `status` is only how routine it is: `allowed` where the cohort's list covers the
    course, `approved` where a coordinator has signed off this student's own, and `open`
    where neither. Nothing follows from `open` except that nobody has said anything yet.
    """

    student_id: str
    term_id: str
    term_code: str
    course_code: str
    crns: list[str]
    status: str

    def as_payload(self) -> dict[str, Any]:
        return {
            "studentId": self.student_id,
            "termId": self.term_id,
            "termCode": self.term_code,
            "courseCode": self.course_code,
            "crns": self.crns,
            "status": self.status,
        }


class FacilityWindows(Protocol):
    """Just enough of the registrar's timetable to know when a section runs.

    A protocol rather than the store itself, so this module does not depend on the
    facilities one and a test can hand in a dict of dates. It is also the honest size of
    the dependency: the check wants two dates per section and nothing else.
    """

    def windows_for(self, term_code: str, crns: list[str]) -> dict[str, tuple[str, str]]: ...


@dataclass(frozen=True)
class TermCoverage:
    """How much of a cohort the register could be asked about at all, one semester.

    A check that reports no differences has said one of two very different things: that
    the registrar agrees with us, or that nobody has ever asked it. The old check could not
    tell them apart — it walked the linked semesters and skipped every student no pull had
    returned, counting nothing either time — so a cohort nobody had ever checked showed
    exactly the clean Warnings column of a cohort that was perfectly registered.

    Three integers rather than a verdict, because the three cases want different actions:

    - `pulled_in_term == 0` — no registrations pull covers this semester at all. Sync.
    - `pulled_in_term > 0` and `judged == 0` — pulls exist and returned nobody from this
      cohort, which means the filter they ran under is scoped to another population.
    - `0 < blind < members` — stragglers. N students the last pull did not return.

    `blind` is stored rather than derived. It equals `len(skipped)`, but the wire carries
    the integer so nothing on the far side has to size a list to tell the cases apart.
    """

    term_id: str
    #: Empty when nobody has linked this semester to a portal term — the first case, and
    #: the one that used to be silent.
    term_code: str
    members: int
    judged: int
    blind: int
    #: By id only. A name never reaches this server, and coverage is not the place to start.
    skipped: list[str]
    #: Students of ANY cohort the term's registration pulls have returned. It separates
    #: "nothing has been pulled" from "something was, and none of it was ours".
    pulled_in_term: int
    #: Our own sections the registrar has given no timetable for. A section with no dates
    #: cannot be told to be over, so it goes on being expected all year — kept
    #: deliberately, and named here so it is a declared fallback rather than a silent one.
    #: A finished half among these is still expected, which is all the dates change.
    undated_crns: list[str] = field(default_factory=list)

    def as_payload(self) -> dict[str, Any]:
        return {
            "termId": self.term_id,
            "termCode": self.term_code,
            "members": self.members,
            "judged": self.judged,
            "blind": self.blind,
            "skipped": self.skipped,
            "pulledInTerm": self.pulled_in_term,
            "undatedCrns": self.undated_crns,
        }


@dataclass(frozen=True)
class RegistrationReport:
    """The differences, and how much of the cohort they were looked for in.

    One record rather than two returns, so that every caller is forced by the type to have
    seen the coverage. A list of mismatches on its own is a number without its error bar.
    """

    mismatches: list[Mismatch]
    coverage: list[TermCoverage]
    # The courses outside our groups altogether, listed rather than judged.
    electives: list[Elective] = field(default_factory=list)


class UnknownDisposition(Exception):
    """A collision can be accepted or referred, and nothing else."""


class _TermReads:
    """What a register check reads about a SEMESTER rather than about a cohort.

    Four cohorts checked one after another asked the same questions of the same semester
    four times over: what the term publishes, who is registered in what, whom the pulls
    returned, which sections collide, what is exempt, what has been approved. None of it
    differs by cohort. Asked once here and handed to each, four checks cost a little over
    what one used to.

    It is also the one place that knows a question has already been asked, which is what
    the check itself kept getting wrong: the same list read twice within a single cohort's
    answer, once for the verdicts and once for the floor they rest on.

    Made fresh for each request and thrown away with it. Nothing here is a cache that
    outlives the answer it was read for.
    """

    def __init__(self, store: "PortalListStore", database: StudentDatabase, facilities: FacilityWindows | None):
        self._store = store
        self._database = database
        self._facilities = facilities
        self._publication: dict[str, list[dict[str, Any]]] = {}
        self._registered: dict[str, dict[str, dict[str, list[str]]]] = {}
        self._pulled: dict[str, set[str]] = {}
        self._whole: dict[str, bool] = {}
        self._exempt: dict[str, dict[str, dict[str, dict[str, str]]]] = {}
        self._approved: dict[str, dict[str, set[str]]] = {}
        self._collisions: dict[str, list[dict[str, Any]]] = {}
        self._scope_crns: dict[str, list[dict[str, Any]]] = {}
        # Per semester, what is known so far and what has been asked. Asked, because a
        # section the registrar has no dates for is an answer too, and one worth not
        # asking twice.
        self._windows: dict[str, dict[str, Any]] = {}
        self._asked: dict[str, set[str]] = {}

    def publication(self, term_id: str) -> list[dict[str, Any]]:
        if term_id not in self._publication:
            self._publication[term_id] = self._database.term_publication(term_id)
        return self._publication[term_id]

    def registered(self, term_code: str) -> dict[str, dict[str, list[str]]]:
        if term_code not in self._registered:
            self._registered[term_code] = self._store.registered_in(term_code)
        return self._registered[term_code]

    def pulled(self, term_code: str) -> set[str]:
        if term_code not in self._pulled:
            self._pulled[term_code] = self._store.pulled_students(term_code)
        return self._pulled[term_code]

    def whole(self, term_code: str) -> bool:
        if term_code not in self._whole:
            self._whole[term_code] = self._store.pull_was_whole(term_code)
        return self._whole[term_code]

    def exempt(self, term_id: str) -> dict[str, dict[str, dict[str, str]]]:
        if term_id not in self._exempt:
            self._exempt[term_id] = self._database.exempt_sets(term_id)
        return self._exempt[term_id]

    def approved(self, term_code: str) -> dict[str, set[str]]:
        if not term_code:
            return {}
        if term_code not in self._approved:
            self._approved[term_code] = self._database.approvals_for(term_code)
        return self._approved[term_code]

    def collisions(self, term_code: str) -> list[dict[str, Any]]:
        if term_code not in self._collisions:
            self._collisions[term_code] = self._store.section_collisions(term_code)["collides"]
        return self._collisions[term_code]

    def scope_crns(self, term_id: str) -> list[dict[str, Any]]:
        if term_id not in self._scope_crns:
            self._scope_crns[term_id] = self._database.term_scope_crns(term_id)
        return self._scope_crns[term_id]

    def windows(self, term_code: str, crns: list[str]) -> dict[str, Any]:
        """When each of these sections runs, asking only about the ones not asked about yet.

        The answer carries other cohorts' sections too, which costs nothing: every reader
        looks up the CRNs it already holds, and a key nobody asks for is never seen.
        """
        if not self._facilities or not term_code:
            return {}
        known = self._windows.setdefault(term_code, {})
        asked = self._asked.setdefault(term_code, set())
        fresh = [crn for crn in crns if crn not in asked]
        if fresh:
            known.update(self._facilities.windows_for(term_code, fresh))
            asked.update(fresh)
        return known


class PortalListStore:
    def __init__(self, database_url: str) -> None:
        self.engine = engine_for(database_url)

    # ------------------------------------------------------------------ filters

    def list_filters(self, kind: str) -> list[dict[str, Any]]:
        _kind(kind)
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text("SELECT * FROM portal_filters WHERE kind = :kind ORDER BY name"), {"kind": kind}
                )
                .mappings()
                .all()
            )
            held = self._held_counts(connection, kind)
            by_term = self._held_by_term(connection, kind)
            synced = _terms_synced(connection)
        return [
            self._filter(row, held.get(row["id"], (0, 0)), synced.get(row["id"], {}), by_term.get(row["id"], {}))
            for row in rows
        ]

    def get_filter(self, filter_id: str) -> dict[str, Any]:
        with self.engine.connect() as connection:
            row = (
                connection.execute(text("SELECT * FROM portal_filters WHERE id = :id"), {"id": filter_id})
                .mappings()
                .first()
            )
            if row is None:
                raise FilterNotFound(filter_id)
            held = self._held_counts(connection, row["kind"])
            by_term = self._held_by_term(connection, row["kind"])
            synced = _terms_synced(connection)
        return self._filter(row, held.get(filter_id, (0, 0)), synced.get(filter_id, {}), by_term.get(filter_id, {}))

    def create_filter(self, *, kind: str, name: str, criteria: dict[str, Any], actor: str = "") -> dict[str, Any]:
        _kind(kind)
        checked = _check_criteria(criteria, allow_empty=True)
        identifier = str(uuid4())
        try:
            with self.engine.begin() as connection:
                connection.execute(
                    text("""INSERT INTO portal_filters (id, kind, name, filter, created_at, updated_by)
                            VALUES (:id, :kind, :name, :filter, :now, :actor)"""),
                    {
                        "id": identifier,
                        "kind": kind,
                        "name": _text(name),
                        "filter": json.dumps(checked),
                        "now": _now(),
                        "actor": _text(actor),
                    },
                )
        except IntegrityError as exc:
            raise DuplicateFilterName(name) from exc
        return self.get_filter(identifier)

    def delete_filter(self, filter_id: str) -> None:
        with self.engine.begin() as connection:
            deleted = connection.execute(text("DELETE FROM portal_filters WHERE id = :id"), {"id": filter_id}).rowcount
        if deleted == 0:
            raise FilterNotFound(filter_id)

    def _filter(
        self,
        row: Any,
        held: tuple[int, int],
        synced: dict[str, tuple[str, str]] | None = None,
        by_term: dict[str, tuple[int, int]] | None = None,
    ) -> dict[str, Any]:
        return {
            "id": row["id"],
            "kind": row["kind"],
            "name": row["name"],
            "filter": row["filter"] if isinstance(row["filter"], dict) else json.loads(row["filter"] or "{}"),
            "held": held[0],
            "gone": held[1],
            "lastSyncedAt": row["last_synced_at"],
            "lastSyncedBy": row["last_synced_by"],
            # When each portal term was last pulled: {"262710": "...", "262720": "..."}.
            "syncedTerms": {term: at for term, (at, _by) in (synced or {}).items()},
            # And who pulled it, so "last synced by" names the semester's own sync.
            "syncedTermsBy": {term: by for term, (_at, by) in (synced or {}).items()},
            # What it holds in each portal term, and has stopped returning there — `held` and
            # `gone` above are every term's added up, which no page should show as one list's.
            "heldTerms": {term: {"held": counts[0], "gone": counts[1]} for term, counts in (by_term or {}).items()},
            "createdAt": row["created_at"],
            "updatedBy": row["updated_by"],
        }

    def _held_counts(self, connection: Connection, kind: str) -> dict[str, tuple[int, int]]:
        table = {
            "courses": "portal_course_members",
            "teachers": "portal_teacher_members",
            "registrations": "portal_registration_members",
        }[kind]
        rows = connection.execute(
            text(f"""SELECT filter_id,
                            count(*) FILTER (WHERE status = 'in_portal') AS held,
                            count(*) FILTER (WHERE status <> 'in_portal') AS gone
                     FROM {table} GROUP BY filter_id""")  # noqa: S608 - table from a fixed map
        ).all()
        return {row[0]: (int(row[1]), int(row[2])) for row in rows}

    def _held_by_term(self, connection: Connection, kind: str) -> dict[str, dict[str, tuple[int, int]]]:
        """`filter id -> {portal term -> (held, gone)}`, for the lists kept term by term."""
        table = {"courses": "portal_course_members", "registrations": "portal_registration_members"}.get(kind)
        if table is None:
            return {}
        counts: dict[str, dict[str, tuple[int, int]]] = {}
        for filter_id, term, held, gone in connection.execute(
            text(f"""SELECT filter_id, term_code,
                            count(*) FILTER (WHERE status = 'in_portal'),
                            count(*) FILTER (WHERE status <> 'in_portal')
                     FROM {table} WHERE term_code <> '' GROUP BY filter_id, term_code""")  # noqa: S608 - fixed map
        ):
            counts.setdefault(filter_id, {})[term] = (int(held), int(gone))
        return counts

    # ------------------------------------------------------------------ courses

    def sync_courses(
        self, filter_id: str, rows: list[dict[str, Any]], *, term_code: str = "", actor: str = ""
    ) -> dict[str, Any]:
        """What this filter's question returned about courses today.

        For one term when `term_code` is said — the portal is asked about each semester on
        its own — and then only that term's courses can be found gone: pulling Semester 2
        says nothing about Semester 1's. A row of another term in such a pull is left out.
        Without a term, the terms the rows are in are the ones judged.
        """
        held_filter = self.get_filter(filter_id)
        if held_filter["kind"] != "courses":
            raise UnknownKind(held_filter["kind"])
        now = _now()
        term = _text(term_code)
        found: dict[tuple[str, str], dict[str, Any]] = {}
        for row in rows:
            key = (_text(row.get("termCode")), _text(row.get("crn")))
            if all(key) and (not term or key[0] == term):
                found[key] = row
        judged = {term} if term else {key[0] for key in found}
        with self.engine.begin() as connection:
            held = {
                (row[0], row[1])
                for row in connection.execute(
                    text("SELECT term_code, crn FROM portal_course_members WHERE filter_id = :f"),
                    {"f": filter_id},
                )
                # An empty pull with no term said judges everything, as it always has.
                if not judged or row[0] in judged
            }
            if found:
                connection.execute(
                    text("""INSERT INTO portal_courses
                                (term_code, crn, course_code, title, subject, sequence, part_of_term,
                                 part_of_term_desc, credits, department, level, college, contact_hours,
                                 teacher_name, registered, begins, ends, status, first_seen_at, last_seen_at)
                            VALUES (:term_code, :crn, :course_code, :title, :subject, :sequence, :part_of_term,
                                    :part_of_term_desc, :credits, :department, :level, :college, :contact_hours,
                                    :teacher_name, :registered, :begins, :ends, 'in_portal', :now, :now)
                            ON CONFLICT (term_code, crn) DO UPDATE SET
                                course_code = excluded.course_code, title = excluded.title,
                                subject = excluded.subject, sequence = excluded.sequence,
                                part_of_term = excluded.part_of_term,
                                part_of_term_desc = excluded.part_of_term_desc,
                                credits = excluded.credits, department = excluded.department,
                                level = excluded.level, college = excluded.college,
                                contact_hours = excluded.contact_hours, teacher_name = excluded.teacher_name,
                                registered = excluded.registered, begins = excluded.begins,
                                ends = excluded.ends, status = 'in_portal', last_seen_at = :now"""),
                    [self._course_params(key, row, now) for key, row in found.items()],
                )
                connection.execute(
                    text("""INSERT INTO portal_course_members (filter_id, term_code, crn, status)
                            VALUES (:f, :term_code, :crn, 'in_portal')
                            ON CONFLICT (filter_id, term_code, crn) DO UPDATE SET status = 'in_portal'"""),
                    [{"f": filter_id, "term_code": key[0], "crn": key[1]} for key in found],
                )
            gone = [key for key in held if key not in found]
            missing = 0
            for term_code, crn in gone:
                missing += connection.execute(
                    text("""UPDATE portal_course_members SET status = 'not_in_portal'
                            WHERE filter_id = :f AND term_code = :t AND crn = :c AND status <> 'not_in_portal'"""),
                    {"f": filter_id, "t": term_code, "c": crn},
                ).rowcount
                connection.execute(
                    text("""UPDATE portal_courses SET status = 'not_in_portal', last_seen_at = last_seen_at
                            WHERE term_code = :t AND crn = :c AND NOT EXISTS (
                                SELECT 1 FROM portal_course_members m
                                 WHERE m.term_code = :t AND m.crn = :c AND m.status = 'in_portal')"""),
                    {"t": term_code, "c": crn},
                )
            connection.execute(
                text("UPDATE portal_filters SET last_synced_at = :now, last_synced_by = :by WHERE id = :f"),
                {"now": now, "by": actor, "f": filter_id},
            )
            _synced_terms(connection, filter_id, judged, now, actor)
            # In the same transaction, so a register renamed from a sync that failed halfway
            # cannot happen: the names move with the list they were read from, or not at all.
            _follow_the_portal(connection)
        return {
            "seen": len(found),
            "added": len([key for key in found if key not in held]),
            "missing": missing,
            "syncedAt": now,
        }

    @staticmethod
    def _course_params(key: tuple[str, str], row: dict[str, Any], now: str) -> dict[str, Any]:
        return {
            "term_code": key[0],
            "crn": key[1],
            "course_code": _text(row.get("courseCode")),
            "title": _text(row.get("title")),
            "subject": _text(row.get("subject")),
            "sequence": _text(row.get("sequence")),
            "part_of_term": _text(row.get("partOfTerm")),
            "part_of_term_desc": _text(row.get("partOfTermDesc")),
            "credits": _text(row.get("credits")),
            "department": _text(row.get("department")),
            "level": _text(row.get("level")),
            "college": _text(row.get("college")),
            "contact_hours": _text(row.get("contactHours")),
            "teacher_name": _people(row.get("teacherName")),
            "registered": _int(row.get("registered")),
            "begins": _text(row.get("begins")),
            "ends": _text(row.get("ends")),
            "now": now,
        }

    def list_courses(self, term_code: str = "", filter_id: str = "") -> list[dict[str, Any]]:
        """The courses held: one term's, one filter's, or all."""
        clauses = []
        params: dict[str, Any] = {}
        if term_code:
            clauses.append("c.term_code = :term")
            params["term"] = term_code
        if filter_id:
            clauses.append(
                "EXISTS (SELECT 1 FROM portal_course_members m WHERE m.filter_id = :f"
                " AND m.term_code = c.term_code AND m.crn = c.crn)"
            )
            params["f"] = filter_id
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text(f"SELECT c.* FROM portal_courses c{where} ORDER BY c.term_code, c.course_code, c.crn"),  # noqa: S608
                    params,
                )
                .mappings()
                .all()
            )
        return [_course(row) for row in rows]

    def course_terms(self) -> list[str]:
        with self.engine.connect() as connection:
            return [
                row[0]
                for row in connection.execute(
                    text("SELECT DISTINCT term_code FROM portal_courses ORDER BY term_code DESC")
                )
            ]

    # ----------------------------------------------------------------- teachers

    def sync_teachers(self, filter_id: str, rows: list[dict[str, Any]], *, actor: str = "") -> dict[str, Any]:
        held_filter = self.get_filter(filter_id)
        if held_filter["kind"] != "teachers":
            raise UnknownKind(held_filter["kind"])
        now = _now()
        found: dict[str, dict[str, Any]] = {}
        for row in rows:
            teacher_id = _text(row.get("teacherId")).upper()
            if teacher_id:
                found[teacher_id] = row
        with self.engine.begin() as connection:
            held = {
                row[0]
                for row in connection.execute(
                    text("SELECT teacher_id FROM portal_teacher_members WHERE filter_id = :f"), {"f": filter_id}
                )
            }
            if found:
                connection.execute(
                    text("""INSERT INTO portal_teachers
                                (teacher_id, full_name, teacher_status, category, type, last_term, credits,
                                 courses_count, periods_count, students_count, department, rank, courses,
                                 institution, psuad_email, status, first_seen_at, last_seen_at)
                            VALUES (:teacher_id, :full_name, :teacher_status, :category, :type, :last_term,
                                    :credits, :courses_count, :periods_count, :students_count, :department,
                                    :rank, :courses, :institution, :psuad_email, 'in_portal', :now, :now)
                            ON CONFLICT (teacher_id) DO UPDATE SET
                                full_name = excluded.full_name, teacher_status = excluded.teacher_status,
                                category = excluded.category, type = excluded.type,
                                last_term = excluded.last_term, credits = excluded.credits,
                                courses_count = excluded.courses_count, periods_count = excluded.periods_count,
                                students_count = excluded.students_count, department = excluded.department,
                                rank = excluded.rank, courses = excluded.courses,
                                institution = excluded.institution, psuad_email = excluded.psuad_email,
                                status = 'in_portal', last_seen_at = :now"""),
                    [self._teacher_params(teacher_id, row, now) for teacher_id, row in found.items()],
                )
                connection.execute(
                    text("""INSERT INTO portal_teacher_members (filter_id, teacher_id, status)
                            VALUES (:f, :t, 'in_portal')
                            ON CONFLICT (filter_id, teacher_id) DO UPDATE SET status = 'in_portal'"""),
                    [{"f": filter_id, "t": teacher_id} for teacher_id in found],
                )
            gone = [teacher_id for teacher_id in held if teacher_id not in found]
            missing = 0
            if gone:
                missing = connection.execute(
                    text("""UPDATE portal_teacher_members SET status = 'not_in_portal'
                            WHERE filter_id = :f AND teacher_id = ANY(:ids) AND status <> 'not_in_portal'"""),
                    {"f": filter_id, "ids": gone},
                ).rowcount
                connection.execute(
                    text("""UPDATE portal_teachers SET status = 'not_in_portal'
                            WHERE teacher_id = ANY(:ids) AND NOT EXISTS (
                                SELECT 1 FROM portal_teacher_members m
                                 WHERE m.teacher_id = portal_teachers.teacher_id AND m.status = 'in_portal')"""),
                    {"ids": gone},
                )
            connection.execute(
                text("UPDATE portal_filters SET last_synced_at = :now, last_synced_by = :by WHERE id = :f"),
                {"now": now, "by": actor, "f": filter_id},
            )
        return {
            "seen": len(found),
            "added": len([teacher_id for teacher_id in found if teacher_id not in held]),
            "missing": missing,
            "syncedAt": now,
        }

    @staticmethod
    def _teacher_params(teacher_id: str, row: dict[str, Any], now: str) -> dict[str, Any]:
        return {
            "teacher_id": teacher_id,
            "full_name": _text(row.get("fullName")),
            "teacher_status": _text(row.get("status")),
            "category": _text(row.get("category")),
            "type": _text(row.get("type")),
            "last_term": _text(row.get("lastTerm")),
            "credits": _text(row.get("credits")),
            "courses_count": _text(row.get("coursesCount")),
            "periods_count": _text(row.get("periodsCount")),
            "students_count": _text(row.get("studentsCount")),
            "department": _text(row.get("department")),
            "rank": _text(row.get("rank")),
            "courses": _text(row.get("courses")),
            "institution": _text(row.get("institution")),
            "psuad_email": _text(row.get("psuadEmail")),
            "now": now,
        }

    def list_teachers(self, filter_id: str = "") -> list[dict[str, Any]]:
        where = ""
        params: dict[str, Any] = {}
        if filter_id:
            where = (
                " WHERE EXISTS (SELECT 1 FROM portal_teacher_members m"
                " WHERE m.filter_id = :f AND m.teacher_id = t.teacher_id)"
            )
            params["f"] = filter_id
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text(f"SELECT t.* FROM portal_teachers t{where} ORDER BY t.full_name, t.teacher_id"),  # noqa: S608
                    params,
                )
                .mappings()
                .all()
            )
        return [_teacher(row) for row in rows]

    # ------------------------------------------------------------ registrations

    def sync_registrations(  # noqa: PLR0913 - the pull, and what the pull knows about itself
        self,
        filter_id: str,
        term_code: str,
        rows: list[dict[str, Any]],
        complete: bool = False,
        expected: int | None = None,
        actor: str = "",
    ) -> dict[str, Any]:
        """What the portal says each student in the pull is registered in, this term.

        The unit is the student, not the row: a student the pull returned has exactly the
        CRNs the pull returned for them, and a student this filter held and the pull no
        longer returns has left the population — their registrations for the term go with
        them. Only ids and CRNs are written; the names in the pull stop here.

        `complete` is the browser's word that the portal sent everything it said it had.
        It decides whether the register may read anything into a student's ABSENCE: from a
        whole pull, absence means the registrar has them in nothing, which is worth acting
        on; from a short one it means a page went missing, and the portal's paging is known
        to drop rows. Written down beside the pull rather than inferred later, because by
        the time the register asks, the only thing that could answer is this.
        """
        held_filter = self.get_filter(filter_id)
        if held_filter["kind"] != "registrations":
            raise UnknownKind(held_filter["kind"])
        term = _text(term_code)
        if not term:
            raise ValueError("A registrations pull needs its term code.")
        now = _now()
        by_student: dict[str, dict[str, str]] = {}
        for row in rows:
            student = _text(row.get("studentId")).upper()
            crn = _text(row.get("crn"))
            if student and crn:
                by_student.setdefault(student, {})[crn] = _text(row.get("courseCode"))
        students = _clean_ids(list(by_student))
        with self.engine.begin() as connection:
            held = {
                row[0]
                for row in connection.execute(
                    text("""SELECT student_id FROM portal_registration_members
                            WHERE filter_id = :f AND term_code = :t"""),
                    {"f": filter_id, "t": term},
                )
            }
            # What each returned student held before this pull, so the history can say
            # which registrations appeared and which went. A student the term has never
            # seen gets no "registered" lines: their first pull is a baseline, not a change.
            before: dict[str, dict[str, str]] = {}
            if students:
                for student, crn, code in connection.execute(
                    text("""SELECT student_id, crn, course_code FROM student_registrations
                            WHERE term_code = :t AND student_id = ANY(:ids) AND status = 'in_portal'"""),
                    {"t": term, "ids": students},
                ):
                    before.setdefault(student, {})[crn] = code
            changes = _registration_changes(before, by_student, term)
            if students:
                connection.execute(
                    text("""INSERT INTO student_registrations
                                (term_code, student_id, crn, course_code, status, first_seen_at, last_seen_at)
                            VALUES (:t, :s, :c, :code, 'in_portal', :now, :now)
                            ON CONFLICT (term_code, student_id, crn) DO UPDATE SET
                                course_code = excluded.course_code, status = 'in_portal', last_seen_at = :now"""),
                    [
                        {"t": term, "s": student, "c": crn, "code": code, "now": now}
                        for student, crns in by_student.items()
                        for crn, code in crns.items()
                    ],
                )
                # A CRN a returned student held last time and not this time: dropped.
                for student, crns in by_student.items():
                    connection.execute(
                        text("""UPDATE student_registrations SET status = 'not_in_portal'
                                WHERE term_code = :t AND student_id = :s AND NOT (crn = ANY(:crns))"""),
                        {"t": term, "s": student, "crns": list(crns)},
                    )
                connection.execute(
                    text("""INSERT INTO portal_registration_members (filter_id, term_code, student_id, status)
                            VALUES (:f, :t, :s, 'in_portal')
                            ON CONFLICT (filter_id, term_code, student_id) DO UPDATE SET status = 'in_portal'"""),
                    [{"f": filter_id, "t": term, "s": student} for student in students],
                )
            gone = [student for student in held if student not in by_student]
            missing = 0
            if gone:
                missing = connection.execute(
                    text("""UPDATE portal_registration_members SET status = 'not_in_portal'
                            WHERE filter_id = :f AND term_code = :t AND student_id = ANY(:ids)
                              AND status <> 'not_in_portal'"""),
                    {"f": filter_id, "t": term, "ids": gone},
                ).rowcount
                connection.execute(
                    text("""UPDATE student_registrations SET status = 'not_in_portal'
                            WHERE term_code = :t AND student_id = ANY(:ids) AND NOT EXISTS (
                                SELECT 1 FROM portal_registration_members m
                                 WHERE m.term_code = :t AND m.student_id = student_registrations.student_id
                                   AND m.status = 'in_portal')"""),
                    {"t": term, "ids": gone},
                )
            connection.execute(
                text("UPDATE portal_filters SET last_synced_at = :now, last_synced_by = :by WHERE id = :f"),
                {"now": now, "by": actor, "f": filter_id},
            )
            _synced_terms(connection, filter_id, {term}, now, actor)
            connection.execute(
                text("""INSERT INTO portal_registration_pulls
                            (filter_id, term_code, complete, returned, expected, pulled_at)
                        VALUES (:f, :t, :complete, :returned, :expected, :now)
                        ON CONFLICT (filter_id, term_code) DO UPDATE SET
                            complete = excluded.complete, returned = excluded.returned,
                            expected = excluded.expected, pulled_at = excluded.pulled_at"""),
                {
                    "f": filter_id,
                    "t": term,
                    "complete": bool(complete),
                    "returned": len(students),
                    "expected": expected,
                    "now": now,
                },
            )
        self.record_history(changes)
        return {
            "seen": len(students),
            "rows": sum(len(crns) for crns in by_student.values()),
            "added": len([student for student in students if student not in held]),
            "missing": missing,
            "syncedAt": now,
        }

    def registrations_of(self, student_id: str) -> list[dict[str, Any]]:
        """One student's registrations, every term, with what the courses list knows of each CRN."""
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text("""SELECT r.term_code, r.crn, r.status, r.last_seen_at,
                                   coalesce(nullif(r.course_code, ''), c.course_code, '') AS course_code,
                                   coalesce(c.title, '') AS title, coalesce(c.teacher_name, '') AS teacher_name
                            FROM student_registrations r
                            LEFT JOIN portal_courses c ON c.term_code = r.term_code AND c.crn = r.crn
                            WHERE r.student_id = :s
                            ORDER BY r.term_code DESC, course_code, r.crn"""),
                    {"s": _text(student_id).upper()},
                )
                .mappings()
                .all()
            )
        return [
            {
                "termCode": row["term_code"],
                "crn": row["crn"],
                "courseCode": row["course_code"],
                "title": row["title"],
                "teacherName": row["teacher_name"],
                "status": row["status"],
                "lastSeenAt": row["last_seen_at"],
            }
            for row in rows
        ]

    def record_history(self, changes: list[dict[str, Any]]) -> int:
        """Registration lines into the students' history — for students in our cohorts only.

        Written after the pull's own transaction, and unsigned: the registrar did this, not
        a coordinator. A student in no cohort is not ours to keep a history of.
        """
        if not changes:
            return 0
        with self.engine.begin() as connection:
            ours = {
                row[0]
                for row in connection.execute(
                    text("SELECT DISTINCT student_id FROM cohort_members WHERE student_id = ANY(:ids)"),
                    {"ids": sorted({change["studentId"] for change in changes})},
                )
            }
            kept = [change for change in changes if change["studentId"] in ours]
            if kept:
                now = _now()
                connection.execute(
                    text("""INSERT INTO student_history (id, student_id, kind, detail, author, happened_at)
                            VALUES (:id, :student, :kind, :detail, '', :at)"""),
                    [
                        {
                            "id": str(uuid4()),
                            "student": change["studentId"],
                            "kind": change["kind"],
                            "detail": json.dumps(change["detail"]),
                            "at": now,
                        }
                        for change in kept
                    ],
                )
        return len(kept)

    def registered_in(self, term_code: str) -> dict[str, dict[str, list[str]]]:
        """`student -> course code -> CRNs` for one term, in-portal rows only."""
        with self.engine.connect() as connection:
            rows = connection.execute(
                text("""SELECT r.student_id, r.crn,
                               coalesce(nullif(r.course_code, ''), c.course_code, '') AS course_code
                        FROM student_registrations r
                        LEFT JOIN portal_courses c ON c.term_code = r.term_code AND c.crn = r.crn
                        WHERE r.term_code = :t AND r.status = 'in_portal'"""),
                {"t": term_code},
            ).all()
        held: dict[str, dict[str, list[str]]] = {}
        for student, crn, code in rows:
            held.setdefault(student, {}).setdefault(code, []).append(crn)
        return held

    def timetable_targets(self, term_code: str) -> dict[str, list[str]]:
        """Which CRNs to ask the registrar's timetable about, split by whose they are.

        Taken from `student_registrations`, which is the only list that holds the electives
        — the ~44 sections of other departments our students sit in, where a collision with
        one of ours is real and is otherwise invisible. `portal_courses` is not a
        substitute: it was synced with DEPT_CODE=SCEN and knows nothing outside it.

        Split rather than merged, because the two halves are answerable separately: asking
        the registrar about another department's rooms is a different question from asking
        about our own, and shipping with the second half switched off must stay possible.

        Plus our own sections that nobody is registered in YET, where somebody already
        depends on their hours: one with a teacher on the portal (among our Active CRNs), or
        one a group of ours holds. Maths Readiness G.10 was opened, given a teacher and 17
        students in our planning, and the registrations had not followed — so its hours
        were never asked for, and neither its teacher's week nor the students' dashed classes
        could be drawn. The term is the portal's course list's: a group's CRN carries none.
        Our sections with neither a teacher nor a group — the placeholders — stay unasked.
        """
        with self.engine.connect() as connection:
            rows = connection.execute(
                text("""SELECT DISTINCT r.crn,
                               EXISTS (SELECT 1 FROM active_course_crns a
                                        WHERE a.term_code = r.term_code AND a.crn = r.crn) AS ours
                        FROM student_registrations r
                        WHERE r.term_code = :t AND r.status = 'in_portal' AND r.crn <> ''"""),
                {"t": term_code},
            ).all()
            awaited = connection.execute(
                text(f"""SELECT DISTINCT c.crn
                        FROM portal_courses c
                        WHERE c.term_code = :t AND c.status = 'in_portal' AND c.crn <> ''
                          AND ((c.teacher_name <> ''
                                AND EXISTS (SELECT 1 FROM active_course_crns a
                                             WHERE a.term_code = c.term_code AND a.crn = c.crn))
                               OR EXISTS (SELECT 1 FROM group_crns g
                                           WHERE g.crn = c.crn AND NOT g.retired
                                             AND {_section_in_term("g", "c.term_code")}))"""),  # noqa: S608
                {"t": term_code},
            ).scalars().all()
        ours = {crn for crn, mine in rows if mine} | set(awaited)
        return {"ours": sorted(ours), "registered": sorted(crn for crn, mine in rows if not mine and crn not in ours)}

    def pull_was_whole(self, term_code: str) -> bool:
        """Whether every registrations filter that covers this term brought all of it.

        Every one, not the last one: two filters between them make the term's picture, and
        a student absent because the OTHER filter came up short is absent for the wrong
        reason. A term nothing has ever pulled is not whole either — there is no pull to
        have been complete.
        """
        with self.engine.connect() as connection:
            rows = [
                row[0]
                for row in connection.execute(
                    text("SELECT complete FROM portal_registration_pulls WHERE term_code = :t"),
                    {"t": term_code},
                )
            ]
        return bool(rows) and all(rows)

    def pulled_students(self, term_code: str) -> set[str]:
        """Who any registrations filter has returned this term — the only students a check may judge."""
        with self.engine.connect() as connection:
            return {
                row[0]
                for row in connection.execute(
                    text("""SELECT DISTINCT student_id FROM portal_registration_members
                            WHERE term_code = :t AND status = 'in_portal'"""),
                    {"t": term_code},
                )
            }

    # ---------------------------------------------------------- active teachers

    def list_active_teachers(self, term_code: str = "") -> list[dict[str, Any]]:
        """The department's own list, with what the portal knows about each when it is there.

        For one semester when `term_code` (a portal term, 262710) is said: the teachers
        active in it, and the sections of that semester each is down to teach.

        Somebody put on a Timetable preferences list by hand — on neither Active teachers nor
        the part-time list — is on no list here until they are (26 Nov 2026): nobody picks a
        candidate to teach a section.
        """
        term = _text(term_code)
        params = {"term": term} if term else {}
        only = (
            " WHERE EXISTS (SELECT 1 FROM active_teacher_terms x WHERE x.active_id = a.id AND x.term_code = :term)"
            if term
            else f" WHERE NOT {BY_HAND}"
        )
        # A section is in a semester through its set, and the set's semester through its portal term.
        in_term = (
            """ AND EXISTS (SELECT 1 FROM scope_courses c
                            JOIN cohort_scopes s ON s.id = c.scope_id
                            JOIN term_links l ON l.term_id = s.term_id
                            WHERE c.id = gc.course_id AND l.portal_term_code = :term)"""
            if term
            else ""
        )
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text(f"""SELECT a.*, p.teacher_status, p.category, p.type, p.last_term, p.department,
                                   p.rank, p.courses, p.institution, p.status AS portal_status,
                                   -- The name the part-time database holds, which can be the
                                   -- longer one: the registrar issues an address for "Suzanne
                                   -- El chehaly" and the department wrote "Suzanne Abdelhamid",
                                   -- and only the part-time record carries both halves.
                                   coalesce(t.full_name, '') AS part_time_name,
                                   -- The portal first, and what was stored only where it is silent.
                                   -- A row linked to a portal profile is that profile: the registrar
                                   -- is where a name is corrected and where an address is issued, and
                                   -- a part-time record written a year ago should not outrank it.
                                   coalesce(nullif(p.full_name, ''), nullif(a.full_name, ''), '') AS shown_name,
                                   coalesce(nullif(p.psuad_email, ''), nullif(a.email, ''), '') AS shown_email,
                                   (SELECT coalesce(json_agg(x.term_code ORDER BY x.term_code), '[]')
                                      FROM active_teacher_terms x WHERE x.active_id = a.id) AS terms
                            FROM active_teachers a
                            LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id
                            LEFT JOIN part_time_teachers t ON t.id = a.part_time_teacher_id{only}
                            ORDER BY shown_name, a.id"""),  # noqa: S608 - fixed clauses
                    params,
                )
                .mappings()
                .all()
            )
            # What each of them is actually down to teach, from our own planning. Two
            # numbers rather than one: `sections` is how many name them at all, `linked`
            # how many do it by a chosen id rather than free text — and the gap between the
            # two IS the worklist. On the real data 137 sections carry a name and 0 carry a
            # link, so a single count would say "not in our planning" about every teacher in
            # the department and read as a bug rather than as a backlog.
            planned = connection.execute(
                text(f"""SELECT gc.teacher_id, count(*) FROM group_crns gc
                        WHERE gc.crn <> '' AND gc.retired = false AND coalesce(gc.teacher_id, '') <> ''{in_term}
                        GROUP BY gc.teacher_id"""),  # noqa: S608 - fixed clauses
                params,
            ).all()
            written = [
                (row[0], row[1])
                for row in connection.execute(
                    text(f"""SELECT coalesce(gc.teacher, ''), count(*) FROM group_crns gc
                            WHERE gc.crn <> '' AND gc.retired = false AND coalesce(gc.teacher, '') <> ''{in_term}
                            GROUP BY coalesce(gc.teacher, '')"""),  # noqa: S608 - fixed clauses
                    params,
                )
            ]
        linked_by_id = dict(planned)
        held = []
        for row in rows:
            teacher = _active(row)
            # Named-but-not-linked is matched through `names_agree`, the same rule the
            # register drift uses, so "El Sayed" and "Elsayed" are one person here too.
            #
            # Against BOTH of the row's names. A person on both lists has two spellings and
            # our planning may have used either: the registrar issues an address for a
            # shortened surname, the department writes the whole one, and counting only the
            # portal's spelling reports "no sections" about somebody teaching three.
            named = sum(
                count
                for name, count in written
                if names_agree(teacher["fullName"], name)
                or (row["part_time_name"] and names_agree(row["part_time_name"], name))
            )
            teacher["linkedSections"] = linked_by_id.get(row["id"], 0)
            teacher["sections"] = teacher["linkedSections"] + named
            held.append(teacher)
        return held

    @staticmethod
    def _active_in(connection: Any, term_code: str) -> set[str] | None:
        """The active teachers of one semester, or None when no semester is asked about."""
        term = _text(term_code)
        if not term:
            return None
        return {
            row[0]
            for row in connection.execute(
                text("SELECT active_id FROM active_teacher_terms WHERE term_code = :t"), {"t": term}
            )
        }

    def unlinked_portal_matches(self, term_code: str = "") -> list[dict[str, Any]]:
        """Active teachers who came from the part-time database and look like a portal profile.

        Those active in the semester `term_code` (262710) when it is said: the page offers
        the joins of the list it shows, and somebody active only in Semester 2 is not on
        Semester 1's.

        A teacher joins the portal's lists when they are first paid through it, which can be
        months after the department started counting on them. Nothing about a sync notices:
        it writes the portal's own tables and never touches ours, so the person quietly
        becomes two — a part-time row with no portal columns, and a portal row nobody has
        added. Adding the second is what creates the duplicate, and the e-mail match that
        would have prevented it fails exactly when the part-time record holds a personal
        address, which is the normal case for somebody not yet issued a university one.

        So they are matched on the name instead, and only ever offered: a name is not proof,
        and joining two records is not something to do to somebody behind their back.
        """
        with self.engine.connect() as connection:
            active = connection.execute(text("SELECT * FROM active_teachers")).mappings().all()
            portal = (
                connection.execute(
                    text("SELECT teacher_id, full_name, psuad_email, status FROM portal_teachers")
                )
                .mappings()
                .all()
            )
            shown = self._active_in(connection, term_code)
        taken = {row["portal_teacher_id"] for row in active if row["portal_teacher_id"]}
        by_name: dict[str, list[Any]] = {}
        for row in portal:
            if row["teacher_id"] in taken:
                continue
            by_name.setdefault(_name_key(row["full_name"]), []).append(row)

        found: list[dict[str, Any]] = []
        for row in active:
            if row["portal_teacher_id"] or not row["part_time_teacher_id"]:
                continue
            if shown is not None and row["id"] not in shown:
                continue
            # One candidate only. Two people of the same name is a question for a person.
            candidates = by_name.get(_name_key(row["full_name"]), [])
            if len(candidates) != 1:
                continue
            match = candidates[0]
            found.append(
                {
                    "activeId": row["id"],
                    "activeName": row["full_name"],
                    "activeEmail": row["email"],
                    "portalTeacherId": match["teacher_id"],
                    "portalName": match["full_name"],
                    "portalEmail": match["psuad_email"] or "",
                    "portalStatus": match["status"],
                }
            )
        return sorted(found, key=lambda entry: entry["activeName"].casefold())

    def unlinked_part_time_matches(self, term_code: str = "") -> list[dict[str, Any]]:
        """Active teachers chosen from the portal who also have a part-time record.

        Those active in the semester `term_code` when it is said, as for the portal matches.
        Whether a record is somebody's alone is still asked of every row, in any semester.

        The mirror of `unlinked_portal_matches`, and needed for the same reason read the
        other way round. Somebody joins the department as a part-time teacher and is later
        chosen from the portal — or, far more often, is chosen from the portal by whoever
        was filling in the department's list and nobody thinks to say that the part-time
        database has held them all along. Either way the row carries no part-time id, so
        the page says "Portal" about a person the department pays through a requisition.

        The addresses cannot settle it: the part-time database holds a personal address, or
        none at all — ten of the fourteen on the real data — and the portal holds the
        university one it issued. So the names are matched, one candidate only, and offered
        rather than acted on.
        """
        with self.engine.connect() as connection:
            # The name the page shows, which for a linked row is the portal's and not the
            # one stored when somebody first added them.
            active = (
                connection.execute(
                    # Never somebody put on a preferences list by hand: they are no teacher yet,
                    # and would stand as a second row answering to a part-time record's name.
                    text(f"""SELECT a.id, a.part_time_teacher_id,
                                   coalesce(nullif(p.full_name, ''), nullif(a.full_name, ''), '') AS full_name,
                                   coalesce(nullif(p.psuad_email, ''), nullif(a.email, ''), '') AS email
                            FROM active_teachers a
                            LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id
                            WHERE NOT {BY_HAND}""")  # noqa: S608 - a fixed clause
                )
                .mappings()
                .all()
            )
            part_time = (
                connection.execute(
                    text("""SELECT id, full_name, email FROM part_time_teachers
                            WHERE archived_at IS NULL""")
                )
                .mappings()
                .all()
            )
            asked = self._active_in(connection, term_code)
        taken = {row["part_time_teacher_id"] for row in active if row["part_time_teacher_id"]}
        free = [row for row in part_time if row["id"] not in taken]
        waiting = [row for row in active if not row["part_time_teacher_id"]]

        # Two tiers, and the order is the whole safeguard.
        #
        # First `names_agree`, the same rule that decides whether the registrar's teacher
        # column and ours name one person — so "El Chehaly" is met by "El Chehaly Abdelhamid"
        # here too, which on the real data is the difference between ten offers and eleven.
        #
        # Then, only for a row that agreement could not place, the same one-letter measure
        # `unnamed_in_the_list` uses. "Wafa Ahmed" is the registrar's spelling and "Wafaa
        # Ahmed" the department's, and no amount of agreement will ever join them: they are
        # one letter apart, which `names_agree` refuses on purpose because "Sara Khaled" and
        # "Diaa Mereib" must stay refused. Measuring only to OFFER is what makes the looser
        # tier safe — nothing here decides anything.
        found: list[dict[str, Any]] = []
        for row in waiting:
            if asked is not None and row["id"] not in asked:
                continue
            shown = _text(row["full_name"])
            # One candidate only, each way round, in whichever tier answers. Two people of
            # one name — or one record two rows answer to — is a question for a person, not a
            # guess to make on their behalf.
            match = _sole(shown, free, waiting, row["id"], names_agree) or _sole(
                shown, free, waiting, row["id"], _one_letter_apart
            )
            if match is None:
                continue
            found.append(
                {
                    "activeId": row["id"],
                    "activeName": shown,
                    "activeEmail": _text(row["email"]),
                    "partTimeTeacherId": match["id"],
                    "partTimeName": _text(match["full_name"]),
                    "partTimeEmail": _text(match["email"]),
                }
            )
        return sorted(found, key=lambda entry: entry["activeName"].casefold())

    def unnamed_in_the_list(self, term_code: str = "") -> list[dict[str, Any]]:
        """Teachers our own planning names, whom the department's list does not hold.

        Named on the sections of the semester `term_code` (262710) when it is said. Semester
        1's page listed six people typed only on Semester 2's sections, with Semester 2's
        counts — a section is in a semester through its set, as everywhere else here.

        The third gap, and the one that costs a coordinator the most: a section carries a
        typed name, nobody on the list answers to it, and every count on the page — hours,
        load, who is teaching what — is silently short by that person's teaching.

        On production there are three, and each is one letter or one surname away from a
        portal profile: "Wafaa Ahmed" against the registrar's "Wafa Ahmed", "Sarah Lotfi"
        against "Sara Lotfi", "Suzanne Abdelhamid" against "Suzanne El chehaly". `names_agree`
        refuses all three on purpose — it will not measure how close two spellings are,
        because no distance that accepts "Wafaa" for "Wafa" refuses "Sara Khaled" for "Diaa
        Mereib". So this does not decide either. It measures only to OFFER, under a rule
        narrow enough to state in a sentence: the same number of words, and exactly one of
        them differing by a single character. Everything else is listed with no candidate,
        which is still worth saying — six sections taught by somebody the list has never
        heard of is a fact a coordinator wants.
        """
        with self.engine.connect() as connection:
            written = [
                (row[0], row[1])
                for row in connection.execute(
                    text(f"""SELECT coalesce(gc.teacher, ''), count(*) FROM group_crns gc
                            WHERE gc.crn <> '' AND gc.retired = false AND coalesce(gc.teacher, '') <> ''
                              {"AND " + _section_in_term("gc", ":term") if _text(term_code) else ""}
                            GROUP BY coalesce(gc.teacher, '')"""),
                    {"term": _text(term_code)},
                )
            ]
            portal = (
                connection.execute(
                    text("""SELECT teacher_id, full_name, psuad_email, department, status
                            FROM portal_teachers""")
                )
                .mappings()
                .all()
            )
            # Both of a row's names, for the same reason the section count reads both: our
            # planning may have written either.
            held = [
                [name for name in row if named(name)]
                for row in connection.execute(
                    text("""SELECT coalesce(nullif(p.full_name, ''), a.full_name, ''), coalesce(t.full_name, '')
                            FROM active_teachers a
                            LEFT JOIN portal_teachers p ON p.teacher_id = a.portal_teacher_id
                            LEFT JOIN part_time_teachers t ON t.id = a.part_time_teacher_id""")
                )
            ]

        # A teacher column is a LIST — the registrar's spelling and ours both end one with a
        # comma whether or not anybody follows — so each name in it is asked about separately.
        counted: dict[str, int] = {}
        for column, count in written:
            for part in column.split(","):
                if named(part):
                    counted[_text(part)] = counted.get(_text(part), 0) + count

        found: list[dict[str, Any]] = []
        for name, sections in counted.items():
            if any(names_agree(theirs, name) for row in held for theirs in row):
                continue
            near = [row for row in portal if _one_letter_apart(name, row["full_name"])]
            found.append(
                {
                    "name": name,
                    "sections": sections,
                    # One candidate only, as everywhere else here: two people a name could
                    # be is a question for a person, and none is an honest answer too.
                    "portalTeacherId": near[0]["teacher_id"] if len(near) == 1 else "",
                    "portalName": near[0]["full_name"] if len(near) == 1 else "",
                    "portalEmail": (near[0]["psuad_email"] or "") if len(near) == 1 else "",
                    "portalDepartment": (near[0]["department"] or "") if len(near) == 1 else "",
                }
            )
        return sorted(found, key=lambda entry: (-entry["sections"], entry["name"].casefold()))

    def link_part_time_teacher(self, active_id: str, part_time_teacher_id: str) -> None:
        """Say that this active teacher is that part-time record.

        The row keeps its portal id, and the portal profile goes on leading what is shown:
        joining the two says who the department pays through a requisition, not what their
        name is.
        """
        teacher_id = _text(part_time_teacher_id)
        with self.engine.begin() as connection:
            row = (
                connection.execute(text("SELECT id FROM active_teachers WHERE id = :id"), {"id": active_id})
                .mappings()
                .first()
            )
            if row is None:
                raise ActiveTeacherNotFound(active_id)
            part_time = (
                connection.execute(
                    text("SELECT id FROM part_time_teachers WHERE id = :t"), {"t": teacher_id}
                )
                .mappings()
                .first()
            )
            if part_time is None:
                raise PartTimeTeacherNotFound(teacher_id)
            already = (
                connection.execute(
                    text("SELECT id FROM active_teachers WHERE part_time_teacher_id = :t AND id <> :id"),
                    {"t": teacher_id, "id": active_id},
                )
                .mappings()
                .first()
            )
            if already is not None:
                raise PartTimeTeacherAlreadyLinked(teacher_id)
            connection.execute(
                text("UPDATE active_teachers SET part_time_teacher_id = :t WHERE id = :id"),
                {"t": teacher_id, "id": active_id},
            )

    def link_active_teacher(self, active_id: str, portal_teacher_id: str) -> None:
        """Say that this active teacher is that portal profile, and let the profile lead.

        The row keeps its part-time id, so the two sides stay joined; from here its name,
        its address and everything else on screen are the portal's.
        """
        teacher_id = _text(portal_teacher_id).upper()
        with self.engine.begin() as connection:
            row = (
                connection.execute(text("SELECT * FROM active_teachers WHERE id = :id"), {"id": active_id})
                .mappings()
                .first()
            )
            if row is None:
                raise ActiveTeacherNotFound(active_id)
            portal = (
                connection.execute(
                    text("SELECT teacher_id FROM portal_teachers WHERE teacher_id = :t"), {"t": teacher_id}
                )
                .mappings()
                .first()
            )
            if portal is None:
                raise PortalTeacherNotFound(teacher_id)
            already = (
                connection.execute(
                    text("SELECT id FROM active_teachers WHERE portal_teacher_id = :t AND id <> :id"),
                    {"t": teacher_id, "id": active_id},
                )
                .mappings()
                .first()
            )
            if already is not None:
                raise PortalTeacherAlreadyLinked(teacher_id)
            connection.execute(
                text("UPDATE active_teachers SET portal_teacher_id = :t WHERE id = :id"),
                {"t": teacher_id, "id": active_id},
            )

    def add_active_teachers(  # noqa: PLR0912, PLR0915 - two lists, each matched its own way
        self,
        *,
        portal_teacher_ids: list[str],
        part_time: list[dict[str, str]],
        term_code: str = "",
        actor: str = "",
    ) -> dict[str, int]:
        """Choose teachers from the portal, or bring them from the part-time database.

        One person, one row: a portal teacher whose university e-mail is already on an
        active record from the part-time side is joined to it rather than listed twice,
        and the other way round. A portal id the portal list does not hold is skipped.

        Into the semester `term_code` (a portal term) when it is said: somebody already on
        the department's list from another semester is made active in this one too, rather
        than listed again, and counts as added.
        """
        now = _now()
        term = _text(term_code)
        added = linked = skipped = 0
        with self.engine.begin() as connection:
            held = connection.execute(text("SELECT * FROM active_teachers")).mappings().all()
            by_portal = {row["portal_teacher_id"]: row for row in held if row["portal_teacher_id"]}
            by_part_time = {row["part_time_teacher_id"]: row for row in held if row["part_time_teacher_id"]}
            by_email = {row["email"].casefold(): row for row in held if row["email"]}
            active_in = (
                {
                    row[0]
                    for row in connection.execute(
                        text("SELECT active_id FROM active_teacher_terms WHERE term_code = :t"), {"t": term}
                    )
                }
                if term
                else set()
            )

            def activate(active_id: str) -> bool:
                if not term or not active_id or active_id in active_in:
                    return False
                connection.execute(
                    text("""INSERT INTO active_teacher_terms (active_id, term_code) VALUES (:id, :t)
                            ON CONFLICT DO NOTHING"""),
                    {"id": active_id, "t": term},
                )
                active_in.add(active_id)
                return True

            for raw in portal_teacher_ids:
                teacher_id = _text(raw).upper()
                if not teacher_id:
                    skipped += 1
                    continue
                if teacher_id in by_portal:
                    if activate(by_portal[teacher_id]["id"]):
                        added += 1
                    else:
                        skipped += 1
                    continue
                portal = (
                    connection.execute(
                        text("SELECT full_name, psuad_email FROM portal_teachers WHERE teacher_id = :t"),
                        {"t": teacher_id},
                    )
                    .mappings()
                    .first()
                )
                if portal is None:
                    skipped += 1
                    continue
                email = _text(portal["psuad_email"])
                same = by_email.get(email.casefold()) if email else None
                if same is not None and not same["portal_teacher_id"]:
                    connection.execute(
                        text("UPDATE active_teachers SET portal_teacher_id = :t WHERE id = :id"),
                        {"t": teacher_id, "id": same["id"]},
                    )
                    activate(same["id"])
                    linked += 1
                    continue
                new_id = str(uuid4())
                connection.execute(
                    text("""INSERT INTO active_teachers
                                (id, portal_teacher_id, part_time_teacher_id, full_name, email, added_at, added_by)
                            VALUES (:id, :t, '', :name, :email, :now, :actor)"""),
                    {
                        "id": new_id,
                        "t": teacher_id,
                        "name": _text(portal["full_name"]),
                        "email": email,
                        "now": now,
                        "actor": _text(actor),
                    },
                )
                activate(new_id)
                by_portal[teacher_id] = {"id": new_id, "portal_teacher_id": teacher_id}
                if email:
                    by_email[email.casefold()] = {"id": "", "portal_teacher_id": teacher_id, "part_time_teacher_id": ""}
                added += 1

            for record in part_time:
                part_time_id = _text(record.get("id"))
                if not part_time_id:
                    skipped += 1
                    continue
                if part_time_id in by_part_time:
                    if activate(by_part_time[part_time_id]["id"]):
                        added += 1
                    else:
                        skipped += 1
                    continue
                email = _text(record.get("email"))
                same = by_email.get(email.casefold()) if email else None
                if same is not None and same.get("id") and not same["part_time_teacher_id"]:
                    connection.execute(
                        text("UPDATE active_teachers SET part_time_teacher_id = :p WHERE id = :id"),
                        {"p": part_time_id, "id": same["id"]},
                    )
                    activate(same["id"])
                    linked += 1
                    continue
                new_id = str(uuid4())
                connection.execute(
                    text("""INSERT INTO active_teachers
                                (id, portal_teacher_id, part_time_teacher_id, full_name, email, added_at, added_by)
                            VALUES (:id, '', :p, :name, :email, :now, :actor)"""),
                    {
                        "id": new_id,
                        "p": part_time_id,
                        "name": _text(record.get("fullName")),
                        "email": email,
                        "now": now,
                        "actor": _text(actor),
                    },
                )
                activate(new_id)
                by_part_time[part_time_id] = {"id": new_id, "part_time_teacher_id": part_time_id}
                added += 1
        return {"added": added, "linked": linked, "skipped": skipped}

    def activate_teachers(self, active_ids: list[str], term_code: str) -> int:
        """Make teachers on the department's list active in one more semester: who carries on.

        How Semester 2 starts from Semester 1 — chosen, not copied wholesale. Somebody
        already active there is left as they are. Returns how many were made active.
        """
        term = _text(term_code)
        if not term:
            raise ValueError("Say which semester they are active in.")
        ids = [_text(each) for each in active_ids if _text(each)]
        added = 0
        with self.engine.begin() as connection:
            known = [
                row[0]
                for row in connection.execute(
                    text("SELECT id FROM active_teachers WHERE id = ANY(:ids)"), {"ids": ids or [""]}
                )
            ]
            for active_id in known:
                added += connection.execute(
                    text("""INSERT INTO active_teacher_terms (active_id, term_code) VALUES (:id, :t)
                            ON CONFLICT DO NOTHING"""),
                    {"id": active_id, "t": term},
                ).rowcount
        return added

    def set_staff_status(self, active_id: str, staff_status: str) -> dict[str, Any]:
        """The department's word on what a teacher is for the budget, or blank to go by the
        portal's type again."""
        status = _text(staff_status).upper()
        if status not in STAFF_STATUSES:
            raise ValueError("A status is FT, PT, VP or PHD, or blank to go by the portal.")
        with self.engine.begin() as connection:
            updated = connection.execute(
                text("UPDATE active_teachers SET staff_status = :status WHERE id = :id"),
                {"id": active_id, "status": status},
            ).rowcount
        if updated == 0:
            raise ActiveTeacherNotFound(active_id)
        return next(teacher for teacher in self.list_active_teachers() if teacher["id"] == active_id)

    def remove_active_teacher(self, active_id: str, term_code: str = "") -> int:
        """Take somebody off the department's list, and off the sections that chose them.

        Both, in one transaction, because a section's `teacher_id` names a row of this list
        and nothing enforces that it still exists. Left behind, the link dangles: the card
        cannot resolve it, falls back to the name typed on the row — which may be a year old
        and is normally invisible — and goes on showing a teacher who was deliberately
        removed. That is how PHYS-105 kept saying Mai El Sawy after she was taken off.
        The typed name goes with the link (user, 30 Nov 2026): kept, it still showed her,
        as "Mai El Sawy not confirmed". Taking somebody off leaves nobody, as unchoosing
        them on the section does.

        A foreign key would be the better guarantee and cannot be had: the column is NOT
        NULL and uses the empty string for "nobody chosen", which is not a row of any table
        for a key to point at. Widening it to NULL is a change to every reader of a section.
        So the invariant lives here, at the one place that deletes, and the count it returns
        is what the page warned about before asking.

        From one semester when `term_code` is said: they stop being active in it, and that
        semester's sections let go of them — that semester's only, even when it is their
        last. Their record — and the time sheets, roles and links that hang on it — stays
        while another semester still counts them or still has a section naming them, and
        goes with the last. Removing a teacher from Semester 2's list used to clear them
        from Semester 1's sections too whenever Semester 2 was the last to count them.
        """
        term = _text(term_code)
        with self.engine.begin() as connection:
            if connection.execute(
                text("SELECT 1 FROM active_teachers WHERE id = :id"), {"id": active_id}
            ).first() is None:
                raise ActiveTeacherNotFound(active_id)
            if term:
                connection.execute(
                    text("DELETE FROM active_teacher_terms WHERE active_id = :id AND term_code = :t"),
                    {"id": active_id, "t": term},
                )
                loosened = connection.execute(
                    text("""UPDATE group_crns gc SET teacher_id = '', teacher = ''
                            WHERE gc.teacher_id = :id AND EXISTS (
                                SELECT 1 FROM scope_courses c
                                JOIN cohort_scopes s ON s.id = c.scope_id
                                JOIN term_links l ON l.term_id = s.term_id
                                WHERE c.id = gc.course_id AND l.portal_term_code = :t)"""),
                    {"id": active_id, "t": term},
                ).rowcount
                still_counted = connection.execute(
                    text("SELECT 1 FROM active_teacher_terms WHERE active_id = :id"), {"id": active_id}
                ).first()
                still_named = connection.execute(
                    text("SELECT 1 FROM group_crns WHERE teacher_id = :id"), {"id": active_id}
                ).first()
                if not (still_counted or still_named):
                    connection.execute(text("DELETE FROM active_teachers WHERE id = :id"), {"id": active_id})
                return loosened
            loosened = connection.execute(
                text("UPDATE group_crns SET teacher_id = '', teacher = '' WHERE teacher_id = :id"), {"id": active_id}
            ).rowcount
            removed = connection.execute(
                text("DELETE FROM active_teachers WHERE id = :id"), {"id": active_id}
            ).rowcount
            if removed == 0:
                raise ActiveTeacherNotFound(active_id)
        return loosened

    # ---------------------------------------------------------- active courses

    def list_active_crns(self, term_code: str = "") -> list[dict[str, Any]]:
        """The register: our CRNs, each with what the portal says about it beside it."""
        clause = " AND r.term_code = :term" if term_code else ""
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text(f"""SELECT r.*, a.title AS course_title, a.ue, a.mutualized,
                                    p.title AS portal_title, p.teacher_name, p.registered,
                                    p.status AS portal_status, p.sequence, p.part_of_term_desc,
                                    p.credits, p.contact_hours,
                                    pp.title AS parent_title, pp.status AS parent_status,
                                    pp.course_code AS parent_course_code,
                                    (SELECT count(*) FROM group_crns gc WHERE gc.crn = r.crn
                                       AND {_section_in_term("gc", "r.term_code")}) AS used_by,
                                    (SELECT count(*) FROM active_course_crns k
                                      WHERE k.term_code = r.term_code AND k.parent_crn = r.crn) AS child_count
                             FROM active_course_crns r
                             LEFT JOIN active_courses a ON a.course_code = r.course_code
                             LEFT JOIN portal_courses p
                                    ON p.term_code = r.term_code AND p.crn = r.crn
                             LEFT JOIN portal_courses pp
                                    ON pp.term_code = r.term_code AND pp.crn = r.parent_crn
                             WHERE 1 = 1{clause}
                             ORDER BY r.course_code, r.crn"""),  # noqa: S608
                    {"term": term_code} if term_code else {},
                )
                .mappings()
                .all()
            )
        return [_active_crn(row) for row in rows]

    def add_active_crns(
        self, *, course_codes: list[str], crns: list[dict[str, str]], term_code: str = "", actor: str = ""
    ) -> dict[str, int]:
        """Take CRNs into the register: every one the portal lists for a course, or named ones.

        A course brings its CRNs in when it is chosen; the ones the registrar makes later
        are flagged rather than taken in behind the coordinator's back, and this is how
        they are taken in.
        """
        now, added, skipped = _now(), 0, 0
        with self.engine.begin() as connection:
            held = {
                (row[0], row[1])
                for row in connection.execute(text("SELECT term_code, crn FROM active_course_crns"))
            }
            wanted: list[tuple[str, str, str]] = []
            for raw in course_codes:
                code = _text(raw).upper()
                if not code:
                    continue
                # In the semester the page is on, when it says which.
                wanted.extend(
                    (row[0], row[1], code)
                    for row in connection.execute(
                        text(
                            "SELECT term_code, crn FROM portal_courses WHERE upper(course_code) = :code"
                            + (" AND term_code = :term" if _text(term_code) else "")
                        ),
                        {"code": code, "term": _text(term_code)},
                    )
                )
            for record in crns:
                term_code, crn = _text(record.get("termCode")), _text(record.get("crn"))
                if not crn:
                    continue
                code = _text(record.get("courseCode")).upper()
                if not code:
                    code = _text(
                        connection.execute(
                            # The CRN's own term: the number names another course in another term.
                            text(
                                "SELECT upper(course_code) FROM portal_courses WHERE crn = :crn"
                                + (" AND term_code = :term" if term_code else "")
                                + " LIMIT 1"
                            ),
                            {"crn": crn, "term": term_code},
                        ).scalar()
                    )
                wanted.append((term_code, crn, code))
            for term_code, crn, code in wanted:
                if not code or (term_code, crn) in held:
                    skipped += 1
                    continue
                connection.execute(
                    text("""INSERT INTO active_course_crns
                                (id, term_code, crn, course_code, parent_crn, added_at, added_by)
                            VALUES (:id, :term_code, :crn, :course_code, '', :now, :actor)"""),
                    {
                        "id": str(uuid4()),
                        "term_code": term_code,
                        "crn": crn,
                        "course_code": code,
                        "now": now,
                        "actor": _text(actor),
                    },
                )
                held.add((term_code, crn))
                # A course with a CRN registered in a term is active in that term.
                connection.execute(
                    text("""INSERT INTO active_course_terms (course_code, term_code)
                            SELECT course_code, :t FROM active_courses WHERE course_code = :code
                            ON CONFLICT DO NOTHING"""),
                    {"t": term_code, "code": code},
                )
                added += 1
        return {"added": added, "skipped": skipped}

    def update_active_crn(self, crn_id: str, *, parent_crn: str) -> dict[str, Any]:
        """What this section hangs from. The one thing about a CRN that is ours to say.

        The register is two deep and no deeper: a CRN the sections hang from is the top of
        its course, so it cannot hang from anything itself, and nothing may hang from a
        section. Refused here rather than only in the picker, because the register is what
        the timetable workbook's Parent CRN column is written from.
        """
        parent = _text(parent_crn)
        with self.engine.begin() as connection:
            held = (
                connection.execute(
                    text("SELECT term_code, crn FROM active_course_crns WHERE id = :id"), {"id": crn_id}
                )
                .mappings()
                .first()
            )
            if held is None:
                raise ActiveCourseNotFound(crn_id)
            if parent:
                if parent == held["crn"]:
                    raise InvalidParent("A CRN cannot hang from itself.")
                children = connection.execute(
                    text("""SELECT count(*) FROM active_course_crns
                            WHERE term_code = :term AND parent_crn = :crn"""),
                    {"term": held["term_code"], "crn": held["crn"]},
                ).scalar()
                if children:
                    raise InvalidParent(
                        f"{held['crn']} is the parent of {children} CRN(s), and a parent cannot have one."
                    )
                above = connection.execute(
                    text("""SELECT parent_crn FROM active_course_crns
                            WHERE term_code = :term AND crn = :crn"""),
                    {"term": held["term_code"], "crn": parent},
                ).scalar()
                if _text(above):
                    raise InvalidParent(f"{parent} hangs from {_text(above)} itself, so nothing may hang from it.")
            connection.execute(
                text("UPDATE active_course_crns SET parent_crn = :parent WHERE id = :id"),
                {"id": crn_id, "parent": parent},
            )
        # With a default, because a row can go between the update and the read back — two
        # copies of production into the same database at once is enough to do it. Without
        # one, `next` raised StopIteration out of the request and the caller was told
        # "Internal Server Error", which says nothing about a CRN that is simply not there.
        written = next((row for row in self.list_active_crns() if row["id"] == crn_id), None)
        if written is None:
            raise ActiveCourseNotFound(crn_id)
        return written

    def remove_active_crn(self, crn_id: str) -> None:
        with self.engine.begin() as connection:
            removed = connection.execute(
                text("DELETE FROM active_course_crns WHERE id = :id"), {"id": crn_id}
            ).rowcount
        if removed == 0:
            raise ActiveCourseNotFound(crn_id)

    def check_settings(self, cohort_id: str = "") -> dict[str, Setting]:
        """Which checks are on for this cohort, and the floor each says nothing below."""
        with self.engine.connect() as connection:
            rows = [
                dict(row)
                for row in connection.execute(
                    text("SELECT name, cohort_id, enabled, threshold FROM check_settings")
                ).mappings()
            ]
        return settled(rows, cohort_id)

    def set_check(self, *, name: str, cohort_id: str = "", enabled: bool, threshold: int = 0) -> None:
        """The department's answer, or one cohort's. Unknown names are refused, not stored.

        A row for a check the code has forgotten would sit in the table for ever, invisible
        to the panel that lists what exists — so the name is checked against the register
        of checks rather than taken on trust.
        """
        if name not in BY_NAME:
            raise UnknownCheck(name)
        if cohort_id and not BY_NAME[name].per_cohort:
            raise NotACohortsCheck(name)
        with self.engine.begin() as connection:
            connection.execute(
                text("""INSERT INTO check_settings (name, cohort_id, enabled, threshold, updated_at)
                        VALUES (:name, :cohort, :enabled, :threshold, :now)
                        ON CONFLICT (name, cohort_id) DO UPDATE
                        SET enabled = :enabled, threshold = :threshold, updated_at = :now"""),
                {
                    "name": name,
                    "cohort": _text(cohort_id),
                    "enabled": bool(enabled),
                    "threshold": max(0, int(threshold or 0)),
                    "now": _now(),
                },
            )

    def clear_check(self, *, name: str, cohort_id: str) -> None:
        """Drop a cohort's own answer, so it follows the department's again."""
        with self.engine.begin() as connection:
            connection.execute(
                text("DELETE FROM check_settings WHERE name = :name AND cohort_id = :cohort"),
                {"name": name, "cohort": _text(cohort_id)},
            )

    def section_collisions(self, term_code: str) -> dict[str, list[dict[str, Any]]]:
        """Our sections sharing an hour with a section we do not own — see `section_collisions`.

        Empty when nobody has swept the registrar's timetable for this term, which is
        *blind* rather than *none*: the caller says which, since a page that reported "no
        collisions" from an empty record would be making the same claim about a question
        nobody has asked that this whole record exists to stop.
        """
        if not term_code:
            return {"collides": [], "settledCollisions": []}
        with self.engine.connect() as connection:
            meetings = [
                (row[0], row[1], row[2], row[3])
                for row in connection.execute(
                    text("""SELECT m.crn, m.meets_on, m.starts_at, m.ends_at
                            FROM facility_meetings m
                            JOIN facility_sections s ON s.term_code = m.term_code AND s.crn = m.crn
                            WHERE m.term_code = :t AND s.schedule_state <> 'gone'"""),
                    {"t": term_code},
                )
            ]
            ours = {
                row[0]
                for row in connection.execute(
                    text("SELECT crn FROM active_course_crns WHERE term_code = :t"), {"t": term_code}
                )
            }
            courses = dict(
                connection.execute(
                    text("""SELECT crn, coalesce(nullif(course_code, ''), '') FROM facility_sections
                            WHERE term_code = :t"""),
                    {"t": term_code},
                ).all()
            )
            registered: dict[str, set[str]] = {}
            for crn, student in connection.execute(
                text("""SELECT crn, student_id FROM student_registrations
                        WHERE term_code = :t AND status = 'in_portal'"""),
                {"t": term_code},
            ):
                registered.setdefault(crn, set()).add(student)
            settled = {
                (row["our_crn"], row["weekday"], row["starts_at"], row["ends_at"]): dict(row)
                for row in connection.execute(
                    text("SELECT * FROM section_collision_notes WHERE term_code = :t"), {"t": term_code}
                ).mappings()
            }
        return collisions(
            meetings=meetings, ours=ours, courses=courses, registered=registered, settled=settled
        )

    def students_in_crn(self, term_code: str, crn: str) -> list[dict[str, Any]]:
        """Who the registrar has in one section, and where our planning has each of them.

        Ids only, as everywhere on the server; the browser puts the names on. Beside each:
        the cohort they are in, and the group of ours that holds this CRN — or nothing,
        which is the interesting case, a student sitting in a section none of their groups
        stands for. Registrations the portal has stopped listing are left out: the list is
        who is in the room, not who has ever been.
        """
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text("""SELECT r.student_id, coalesce(c.id, '') AS cohort_id,
                                   coalesce(c.name, '') AS cohort_name,
                                   coalesce((SELECT string_agg(cs.code || ' ' || sg.label, ', ' ORDER BY cs.code)
                                             FROM group_assignments ga
                                             JOIN scope_groups sg ON sg.id = ga.group_id
                                             JOIN cohort_scopes cs ON cs.id = sg.scope_id
                                             WHERE ga.student_id = r.student_id
                                               -- Not a group of another term: the number is
                                               -- another section there.
                                               AND NOT EXISTS (SELECT 1 FROM term_links tl
                                                               WHERE tl.term_id = cs.term_id
                                                                 AND tl.portal_term_code <> r.term_code)
                                               AND EXISTS (SELECT 1 FROM group_crns gc
                                                           WHERE gc.group_id = ga.group_id AND gc.crn = r.crn
                                                             AND gc.retired = false)), '') AS held
                            FROM student_registrations r
                            -- Their cohort in this CRN's semester — the semester linked to
                            -- its portal term — and failing that any of theirs.
                            LEFT JOIN LATERAL (
                                SELECT sc.id, sc.name FROM cohort_members m
                                JOIN student_cohorts sc ON sc.id = m.cohort_id
                                LEFT JOIN term_links tl ON tl.term_id = m.term_id
                                WHERE m.student_id = r.student_id
                                ORDER BY (tl.portal_term_code = :t) IS TRUE DESC, m.term_id DESC
                                LIMIT 1
                            ) c ON true
                            WHERE r.term_code = :t AND r.crn = :crn AND r.status = 'in_portal'
                            ORDER BY r.student_id"""),
                    {"t": term_code, "crn": crn},
                )
                .mappings()
                .all()
            )
        return [
            {
                "studentId": row["student_id"],
                "cohortId": row["cohort_id"],
                "cohortName": row["cohort_name"],
                "group": row["held"],
            }
            for row in rows
        ]

    def live_crns(self, term_code: str = "") -> list[str]:
        """Every CRN a live section of our planning holds in one portal term, whichever cohort.

        Cohort-blind, so the sets open to every cohort are never lost. Term-bound when a term
        is said, through each section's set: the registrar reuses CRN numbers from term to
        term, and Semester 1's numbers are no answer about Semester 2's sections.
        """
        term = _text(term_code)
        in_term = f" AND {_section_in_term('g', ':term')}" if term else ""
        with self.engine.connect() as connection:
            return sorted(
                row[0]
                for row in connection.execute(
                    text(f"SELECT DISTINCT g.crn FROM group_crns g WHERE g.crn <> '' AND g.retired = false{in_term}"),  # noqa: S608
                    {"term": term},
                )
            )

    def has_facility_pull(self, term_code: str) -> bool:
        """Whether the registrar's timetable has ever been swept for this term.

        The difference between "no collisions" and "nobody has looked", which are the same
        empty list and very different sentences.
        """
        if not term_code:
            return False
        with self.engine.connect() as connection:
            return bool(
                connection.execute(
                    text("SELECT 1 FROM facility_pulls WHERE term_code = :t LIMIT 1"), {"t": term_code}
                ).scalar()
            )

    def settle_collision(  # noqa: PLR0913 - one argument per part of the key, plus the verdict
        self,
        *,
        term_code: str,
        our_crn: str,
        weekday: str,
        starts_at: str,
        ends_at: str,
        disposition: str,
        note: str = "",
        actor: str = "",
    ) -> None:
        """Accept a collision, or record that it has been referred. Empty disposition unsettles it.

        Keyed on our own section's slot, so the note expires by itself when the registrar
        moves that section: the slot it was about stops existing and the row stops matching.
        The same fact-shaped-key discipline as a warning's, with no expiry to keep track of.

        Server-side rather than in the browser's dismissal store, and deliberately: every
        input here is the server's and identical for every coordinator, so a decision one
        of them takes is a decision the department has taken.
        """
        if disposition and disposition not in {"accepted", "referred"}:
            raise UnknownDisposition(disposition)
        with self.engine.begin() as connection:
            if not disposition:
                connection.execute(
                    text("""DELETE FROM section_collision_notes
                            WHERE term_code = :t AND our_crn = :crn AND weekday = :d
                              AND starts_at = :s AND ends_at = :e"""),
                    {"t": term_code, "crn": our_crn, "d": weekday, "s": starts_at, "e": ends_at},
                )
                return
            connection.execute(
                text("""INSERT INTO section_collision_notes
                            (term_code, our_crn, their_crn, weekday, starts_at, ends_at,
                             disposition, note, settled_at, settled_by)
                        VALUES (:t, :crn, '', :d, :s, :e, :disposition, :note, :at, :by)
                        ON CONFLICT (term_code, our_crn, their_crn, weekday, starts_at, ends_at)
                        DO UPDATE SET disposition = excluded.disposition, note = excluded.note,
                                      settled_at = excluded.settled_at, settled_by = excluded.settled_by"""),
                {"t": term_code, "crn": our_crn, "d": weekday, "s": starts_at, "e": ends_at,
                 "disposition": disposition, "note": _text(note)[:400], "at": _now(), "by": actor},
            )

    def teacher_drift(self, term_code: str = "") -> dict[str, list[dict[str, Any]]]:
        """Who our planning says teaches a section, against who the registrar has on it.

        Two questions, not one, because they are cleared differently. A section the
        registrar staffs and our planning does not is a line to copy across; a section
        where the two name different people is a conversation with somebody.

        Names are compared through `names_agree` rather than as strings. On the real data a
        plain comparison reports twenty-six disagreements, and five of the eleven distinct
        pairs among them are nothing but where the space falls in a surname — "El Sayed"
        against "Elsayed". Reporting those would bury the four that are real, one of which
        is two entirely different people on one section.

        `TBD` and its friends are not names. A section our planning has not staffed yet is
        `unnamed`, never a disagreement: it is a different problem with a different answer.

        Judged per SECTION, not per card row. A mutualized lecture is one class that
        several groups attend, so it sits on several rows: one carries its hours and its
        teacher and the others point at it. Judged row by row, the pointers read as
        sections nobody has staffed — which is how CPSC-100's lecture reported "staffed
        only by the registrar" while Wafa Ahmed was plainly chosen on it. A teacher is a
        property of the section, and one row naming them staffs it.
        """
        term = _text(term_code)
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    # The registrar's row of the section's OWN term, through its set's
                    # semester: the same number is another course in another term.
                    text("""SELECT gc.crn, c.code AS course_code, g.label AS group_label,
                                   coalesce(l.portal_term_code, '') AS term_code,
                                   coalesce(t.full_name, '') AS linked,
                                   coalesce(gc.teacher, '') AS written,
                                   coalesce(p.teacher_name, '') AS theirs,
                                   p.crn IS NOT NULL AS in_portal
                            FROM group_crns gc
                            JOIN scope_courses c ON c.id = gc.course_id
                            JOIN scope_groups g ON g.id = gc.group_id
                            JOIN cohort_scopes s ON s.id = c.scope_id
                            LEFT JOIN term_links l ON l.term_id = s.term_id
                            LEFT JOIN active_teachers t ON t.id = gc.teacher_id
                            LEFT JOIN portal_courses p
                                   ON p.crn = gc.crn AND p.status = 'in_portal'
                                  AND (l.portal_term_code IS NULL OR p.term_code = l.portal_term_code)
                                  AND (:term = '' OR p.term_code = :term)
                            WHERE gc.crn <> '' AND gc.retired = false
                              AND (:term = '' OR l.portal_term_code IS NULL OR l.portal_term_code = :term)
                            ORDER BY c.code, gc.crn"""),
                    {"term": term},
                )
                .mappings()
                .all()
            )

        by_crn: dict[tuple[str, str], list[Any]] = {}
        for row in rows:
            if not row["in_portal"] or not named(row["theirs"]):
                continue
            by_crn.setdefault((row["term_code"], row["crn"]), []).append(row)

        differs: list[dict[str, Any]] = []
        unnamed: list[dict[str, Any]] = []
        for (term_of, crn), held in by_crn.items():
            # The row that answers for the section: one that links a teacher first, then
            # one that writes a name down, and only then the bare pointer.
            #
            # A linked teacher is the department's answer; free text is the department
            # still writing it down. Either is "who we say", and the state says which.
            answers = (
                next((row for row in held if named(row["linked"])), None)
                or next((row for row in held if named(row["written"])), None)
                or held[0]
            )
            ours = answers["linked"] or answers["written"]
            entry = {
                "crn": crn,
                "termCode": term_of,
                "courseCode": answers["course_code"],
                # Every group that attends it, because the fix is on the row that carries
                # the teacher and a reader needs to know which of them that is.
                "groupLabel": ", ".join(sorted({row["group_label"] for row in held if row["group_label"]})),
                "ours": ours,
                "theirs": answers["theirs"],
                "planning": _planning_state(answers["linked"], answers["written"]),
            }
            if not named(ours):
                unnamed.append(entry)
            elif not names_agree(ours, answers["theirs"]):
                differs.append(entry)
        differs.sort(key=lambda entry: (entry["courseCode"], entry["crn"]))
        unnamed.sort(key=lambda entry: (entry["courseCode"], entry["crn"]))
        return {"teacherDiffers": differs, "teacherUnnamed": unnamed}

    def register_check(self, term_code: str = "") -> dict[str, list[dict[str, Any]]]:
        """Where the registrar's list and the department's register have moved apart.

        Three questions, the ones a coordinator acts on: what we hold that the portal has
        stopped listing, what the portal lists for our courses that we have not taken in,
        and what a course card is teaching under a CRN nobody registered.
        """
        term = _text(term_code)
        params: dict[str, Any] = {"term": term} if term else {}
        where_register = " AND r.term_code = :term" if term else ""
        where_portal = " AND p.term_code = :term" if term else ""
        with self.engine.connect() as connection:
            gone = (
                connection.execute(
                    text(f"""SELECT r.id, r.term_code, r.crn, r.course_code,
                                    (SELECT count(*) FROM group_crns gc WHERE gc.crn = r.crn
                                       AND {_section_in_term("gc", "r.term_code")}) AS used_by,
                                    (SELECT count(*) FROM active_course_crns k
                                      WHERE k.term_code = r.term_code AND k.parent_crn = r.crn) AS child_count
                             FROM active_course_crns r
                             LEFT JOIN portal_courses p
                                    ON p.term_code = r.term_code AND p.crn = r.crn
                             WHERE (p.crn IS NULL OR p.status <> 'in_portal'){where_register}
                             ORDER BY r.course_code, r.crn"""),  # noqa: S608
                    params,
                )
                .mappings()
                .all()
            )
            arrived = (
                connection.execute(
                    text(f"""SELECT p.term_code, p.crn, upper(p.course_code) AS course_code,
                                    p.title, p.teacher_name, p.registered
                             FROM portal_courses p
                             JOIN active_courses a ON a.course_code = upper(p.course_code)
                             -- Only for a course active in the term the CRN is in.
                             JOIN active_course_terms k ON k.course_code = a.course_code AND k.term_code = p.term_code
                             WHERE p.status = 'in_portal'
                               AND NOT EXISTS (SELECT 1 FROM active_course_crns r
                                                WHERE r.term_code = p.term_code AND r.crn = p.crn)
                               {where_portal}
                             ORDER BY upper(p.course_code), p.crn"""),  # noqa: S608
                    params,
                )
                .mappings()
                .all()
            )
            # A section is in the term through its set's semester.
            section_term = (
                """ AND EXISTS (SELECT 1 FROM cohort_scopes s JOIN term_links l ON l.term_id = s.term_id
                                WHERE s.id = c.scope_id AND l.portal_term_code = :term)"""
                if term
                else ""
            )
            unregistered = (
                connection.execute(
                    # Registered in the section's own term: Semester 1's 23304 does not
                    # register Semester 2's.
                    text(f"""SELECT DISTINCT gc.crn, c.code AS course_code
                            FROM group_crns gc
                            JOIN scope_courses c ON c.id = gc.course_id
                            WHERE gc.crn <> '' AND gc.retired = false
                              AND NOT EXISTS (SELECT 1 FROM active_course_crns r WHERE r.crn = gc.crn
                                                AND {_section_in_term("gc", "r.term_code")}){section_term}
                            ORDER BY c.code, gc.crn"""),  # noqa: S608 - fixed clauses
                    params,
                )
                .mappings()
                .all()
            )
        return {
            "gone": [
                {
                    "id": row["id"],
                    "termCode": row["term_code"],
                    "crn": row["crn"],
                    "courseCode": row["course_code"],
                    "usedBy": int(row["used_by"] or 0),
                }
                for row in gone
            ],
            "arrived": [
                {
                    "termCode": row["term_code"],
                    "crn": row["crn"],
                    "courseCode": row["course_code"],
                    "title": row["title"],
                    "teacherName": row["teacher_name"],
                    "registered": int(row["registered"] or 0),
                }
                for row in arrived
            ],
            "unregistered": [
                {"crn": row["crn"], "courseCode": row["course_code"]} for row in unregistered
            ],
        }

    def list_active_courses(self, term_code: str = "") -> list[dict[str, Any]]:
        """The department's own list of courses, with how the portal knows each.

        For one semester when `term_code` (a portal term) is said: the courses active in it,
        and its CRNs — the register's and the portal's — in that term alone.
        """
        term = _text(term_code)
        params = {"term": term} if term else {}
        only = (
            " WHERE EXISTS (SELECT 1 FROM active_course_terms t"
            " WHERE t.course_code = a.course_code AND t.term_code = :term)"
            if term
            else ""
        )
        register_term = " AND r.term_code = :term" if term else ""
        portal_term = " AND c.term_code = :term" if term else ""
        with self.engine.connect() as connection:
            rows = (
                connection.execute(
                    text(f"""SELECT a.*,
                                   (SELECT count(*) FROM active_course_crns r
                                     WHERE r.course_code = a.course_code{register_term}) AS crn_count,
                                   (SELECT count(*) FROM portal_courses c
                                     WHERE upper(c.course_code) = a.course_code{portal_term}) AS portal_crn_count,
                                   (SELECT count(DISTINCT c.term_code) FROM portal_courses c
                                     WHERE upper(c.course_code) = a.course_code) AS term_count,
                                   (SELECT max(c.term_code) FROM portal_courses c
                                     WHERE upper(c.course_code) = a.course_code) AS last_term,
                                   (SELECT coalesce(json_agg(t.term_code ORDER BY t.term_code), '[]')
                                      FROM active_course_terms t WHERE t.course_code = a.course_code) AS terms
                            FROM active_courses a{only}
                            ORDER BY a.course_code"""),  # noqa: S608 - fixed clauses
                    params,
                )
                .mappings()
                .all()
            )
            parents = {row["course_code"]: _parent_row(connection, row["course_code"]) for row in rows}
        return [_active_course(row, parents.get(row["course_code"])) for row in rows]

    def add_active_courses(
        self, *, course_codes: list[str], by_hand: list[dict[str, str]], term_code: str = "", actor: str = ""
    ) -> dict[str, int]:
        """Choose courses from the portal's list, or add one the portal does not list yet.

        One code, one row, however many CRNs or terms the portal lists it in: the title
        is the portal's latest word for it. A code the portal list does not hold is
        skipped rather than invented — that is what the by-hand path is for.

        Into the semester `term_code` (a portal term) when it is said: the course is active
        in it, and brings that term's CRNs alone into the register. A course already on the
        list from another semester is made active in this one too, and counts as added.
        """
        now = _now()
        term = _text(term_code)
        added = skipped = 0
        with self.engine.begin() as connection:
            held = {
                row[0]
                for row in connection.execute(text("SELECT course_code FROM active_courses"))
            }
            active_in = (
                {
                    row[0]
                    for row in connection.execute(
                        text("SELECT course_code FROM active_course_terms WHERE term_code = :t"), {"t": term}
                    )
                }
                if term
                else set()
            )

            def take(code: str) -> None:
                if term:
                    connection.execute(
                        text("""INSERT INTO active_course_terms (course_code, term_code) VALUES (:code, :t)
                                ON CONFLICT DO NOTHING"""),
                        {"code": code, "t": term},
                    )
                    active_in.add(code)
                self._take_in_crns(connection, code, now, actor, term)

            for raw in course_codes:
                code = _text(raw).upper()
                if not code:
                    skipped += 1
                    continue
                if code in held:
                    if term and code not in active_in:
                        take(code)
                        added += 1
                    else:
                        skipped += 1
                    continue
                title = _course_title(connection, code)
                if title is None:
                    skipped += 1
                    continue
                self._insert_active_course(connection, code, title, now, actor)
                take(code)
                held.add(code)
                added += 1
            for record in by_hand:
                code = _text(record.get("courseCode")).upper()
                if not code:
                    skipped += 1
                    continue
                if code in held:
                    if term and code not in active_in:
                        take(code)
                        added += 1
                    else:
                        skipped += 1
                    continue
                self._insert_active_course(connection, code, _text(record.get("title")), now, actor)
                take(code)
                held.add(code)
                added += 1
        return {"added": added, "skipped": skipped}

    @staticmethod
    def _take_in_crns(connection: Connection, code: str, now: str, actor: str, term: str = "") -> None:
        """Every CRN the portal lists for this course — in one term when it is said — as the register's rows."""
        for term_code, crn in connection.execute(
            text(
                "SELECT term_code, crn FROM portal_courses WHERE upper(course_code) = :code"
                + (" AND term_code = :term" if term else "")
            ),
            {"code": code, "term": term},
        ):
            connection.execute(
                text("""INSERT INTO active_course_crns
                            (id, term_code, crn, course_code, parent_crn, added_at, added_by)
                        VALUES (:id, :term_code, :crn, :code, '', :now, :actor)
                        ON CONFLICT (term_code, crn) DO NOTHING"""),
                {"id": str(uuid4()), "term_code": term_code, "crn": crn, "code": code, "now": now, "actor": actor},
            )
            # A course with a CRN registered in a term is active in that term.
            connection.execute(
                text("""INSERT INTO active_course_terms (course_code, term_code) VALUES (:code, :t)
                        ON CONFLICT DO NOTHING"""),
                {"code": code, "t": term_code},
            )

    @staticmethod
    def _insert_active_course(connection: Connection, code: str, title: str, now: str, actor: str) -> None:
        connection.execute(
            text("""INSERT INTO active_courses (id, course_code, title, ue, added_at, added_by)
                    VALUES (:id, :code, :title, '', :now, :actor)"""),
            {"id": str(uuid4()), "code": code, "title": title, "now": now, "actor": _text(actor)},
        )

    def update_active_course(
        self, active_id: str, *, ue: str, mutualized: str = "", coefficient: str | None = None
    ) -> dict[str, Any]:
        """The course's own facts: its Sorbonne UE, whether it is taught to both degrees at
        once, and its coefficient. Not its name, which is the portal's and follows it on every
        sync. The parent CRN is a fact of each section, and lives on the register's CRN rows.

        The coefficient is kept as it is when not sent, so a page that edits the UE alone
        cannot blank it."""
        if mutualized not in ("", "yes", "no"):
            raise ValueError("A course is mutualized, not mutualized, or nobody has said.")
        fields = {"id": active_id, "ue": _text(ue), "mutualized": mutualized}
        assignments = "ue = :ue, mutualized = :mutualized"
        if coefficient is not None:
            fields["coefficient"] = _coefficient(coefficient)
            assignments += ", coefficient = :coefficient"
        with self.engine.begin() as connection:
            updated = connection.execute(
                text(f"UPDATE active_courses SET {assignments} WHERE id = :id"),  # noqa: S608
                fields,
            ).rowcount
        if updated == 0:
            raise ActiveCourseNotFound(active_id)
        return next(course for course in self.list_active_courses() if course["id"] == active_id)

    def remove_active_course(self, active_id: str, term_code: str = "") -> None:
        """Take a course off the department's list, with its CRNs in the register.

        From one semester when `term_code` is said: its CRNs of that term go, and no other
        term's. The course stays — with its UE — while another semester still has it or still
        holds CRNs of it, and goes with the last. Removing a course from Semester 2's list
        used to delete its CRNs in every term whenever Semester 2 was the last to have it.
        """
        term = _text(term_code)
        with self.engine.begin() as connection:
            code = connection.execute(
                text("SELECT course_code FROM active_courses WHERE id = :id"), {"id": active_id}
            ).scalar()
            if code and term:
                connection.execute(
                    text("DELETE FROM active_course_terms WHERE course_code = :code AND term_code = :t"),
                    {"code": code, "t": term},
                )
                connection.execute(
                    text("DELETE FROM active_course_crns WHERE course_code = :code AND term_code = :t"),
                    {"code": code, "t": term},
                )
                if connection.execute(
                    text("""SELECT 1 FROM active_course_terms WHERE course_code = :code
                            UNION ALL SELECT 1 FROM active_course_crns WHERE course_code = :code"""),
                    {"code": code},
                ).first():
                    return
            # Its CRNs go with it: they were in the register because the course was.
            if code:
                connection.execute(
                    text("DELETE FROM active_course_crns WHERE course_code = :code"), {"code": code}
                )
            removed = connection.execute(text("DELETE FROM active_courses WHERE id = :id"), {"id": active_id}).rowcount
        if removed == 0:
            raise ActiveCourseNotFound(active_id)

    # --------------------------------------------------------------- term links

    def term_links(self) -> dict[str, str]:
        with self.engine.connect() as connection:
            return dict(
                connection.execute(
                    text("SELECT term_id, portal_term_code FROM term_links WHERE portal_term_code <> ''")
                ).all()
            )

    def link_term(self, term_id: str, portal_term_code: str) -> dict[str, str]:
        code = _text(portal_term_code)
        with self.engine.begin() as connection:
            if code:
                connection.execute(
                    text("""INSERT INTO term_links (term_id, portal_term_code) VALUES (:t, :c)
                            ON CONFLICT (term_id) DO UPDATE SET portal_term_code = excluded.portal_term_code"""),
                    {"t": term_id, "c": code},
                )
            else:
                connection.execute(text("DELETE FROM term_links WHERE term_id = :t"), {"t": term_id})
        return {"termId": term_id, "portalTermCode": code}

    def semester_short_names(self) -> dict[str, str]:
        """Each semester's short name — S1, S2 — by the app's id for it."""
        with self.engine.connect() as connection:
            return dict(connection.execute(text("SELECT term_id, short_name FROM semester_short_names")).all())

    def set_semester_short_name(self, term_id: str, short_name: str) -> dict[str, str]:
        """Name a semester for the menus, or clear its name with an empty one."""
        short = _text(short_name)
        with self.engine.begin() as connection:
            if short:
                connection.execute(
                    text("""INSERT INTO semester_short_names (term_id, short_name) VALUES (:t, :s)
                            ON CONFLICT (term_id) DO UPDATE SET short_name = excluded.short_name"""),
                    {"t": term_id, "s": short},
                )
            else:
                connection.execute(text("DELETE FROM semester_short_names WHERE term_id = :t"), {"t": term_id})
        return {"termId": term_id, "shortName": short}

    def crns_for_term(self, term_id: str) -> dict[str, Any]:
        """Every portal CRN of the term a Hub semester is linked to, keyed by CRN."""
        code = self.term_links().get(term_id, "")
        if not code:
            return {"portalTermCode": "", "crns": {}}
        return {
            "portalTermCode": code,
            "crns": {
                course["crn"]: {
                    "courseCode": course["courseCode"],
                    "title": course["title"],
                    "teacherName": course["teacherName"],
                    "status": course["status"],
                }
                for course in self.list_courses(code)
            },
        }

    # ---------------------------------------------------------- the comparison

    def registration_check(
        self,
        cohort_id: str,
        database: StudentDatabase,
        facilities: FacilityWindows | None = None,
        on: str = "",
        reads: "_TermReads | None" = None,
    ) -> RegistrationReport:
        """Where the portal's registrations differ from the groups we placed a cohort in.

        Judged per course of our blocks, per student the registrations pull has returned:
        placed and not registered is *missing*; registered in another section is *wrong*;
        registered in ours and another is *extra*; registered while in no group of ours is
        *unplaced*. A CRN in no set of ours is not our business and is not mentioned — but
        the shared sets count as ours: a language group on another cohort's row that this
        cohort's student sits in is expected of them like any tutorial, which is the
        seventh line a student's record showed and this list did not. A student no pull
        has returned is still not judged.

        But now they are COUNTED. The silence is unchanged and the verdicts are unchanged;
        what is new is that the answer says how much of the cohort it rests on. Two things
        used to vanish without a word: a semester nobody had linked to a portal term, which
        this walked straight past, and a student no pull had returned, which it skipped
        without recording. Both produced the same clean Warnings column as a cohort that
        was genuinely correct.

        The walk is the union of the semesters this cohort is on and the linked ones. Both
        halves earn their place: `scope_terms` adds the unlinked semesters, which is the
        point, and the links are kept so that every mismatch found today is still found —
        `_doubled_in_a_set` reads the whole semester, not just this cohort's part of it.
        Coverage, though, is reported only for the semesters the cohort is actually on: a
        linked semester it has no part in has nothing to say, and "0 of 145 checked" about
        a semester a cohort is not taught in is a false alarm, not a floor.

        `facilities` makes the expectation date-aware — see `_expected_on`. Optional, and
        absent it behaves exactly as before: every section our planning holds for a course
        code is expected every day, including a half that is over. `on` is the day being
        judged, today unless a caller says otherwise.
        """
        today = on or _today()
        reads = reads or _TermReads(self, database, facilities)
        switches = self.check_settings(cohort_id)
        links = self.term_links()
        present = set(database.scope_terms(cohort_id))
        found: list[Mismatch] = []
        coverage: list[TermCoverage] = []
        electives: list[Elective] = []
        for term_id in sorted(present | set(links)):
            term_code = links.get(term_id, "")
            # The cohort's students in this semester: it holds them semester by semester.
            members = database.cohort_members(cohort_id, term_id)
            # Two sections of one set, before anything about placement is asked.
            pulled_here = reads.pulled(term_code)
            found.extend(self._doubled_in_a_set(term_id, term_code, reads, members, pulled_here))
            # And the students caught between one of our sections and a department's we do
            # not own. Switched on and floored by the department — see services/checks.py.
            found.extend(self._collided(term_id, term_code, switches, members, reads))
            cohort = next((entry for entry in reads.publication(term_id) if entry["cohortId"] == cohort_id), None)
            # The cohort's own sets, and the shared ones it takes part in — the languages,
            # which sit on one cohort's row and were never asked about for the others. A
            # student placed in French A0-F6 is expected in its section like any other.
            groups = (
                {group["id"]: group for group in [*cohort["groups"], *cohort.get("sharedGroups", [])]} if cohort else {}
            )
            placements = [*cohort["assignments"], *cohort.get("sharedAssignments", [])] if cohort else []
            ours = sorted(
                {crn for group in groups.values() for crns in _every_cell(group).values() for crn in crns if crn}
            )
            # When the registrar's timetable is on hand, a section that has finished is
            # not expected. When it is not, every section stays expected and the coverage
            # says which ones that fallback applied to.
            windows = reads.windows(term_code, ours)
            if term_id in present:
                # Every student of the cohort, against everyone the term's pulls returned.
                # Not `cohort["students"]`: a cohort with no sets of its own on this
                # semester has no entry below at all, and it is precisely that cohort whose
                # coverage nobody has ever seen.
                # A whole pull judges everybody: a member it did not mention is registered
                # in nothing, which is a verdict and not a gap in what we can see.
                judged = sorted(members if reads.whole(term_code) else members & pulled_here)
                skipped = sorted(set() if reads.whole(term_code) else members - pulled_here)
                coverage.append(
                    TermCoverage(
                        term_id=term_id,
                        term_code=term_code,
                        members=len(members),
                        judged=len(judged),
                        blind=len(skipped),
                        skipped=skipped,
                        pulled_in_term=len(pulled_here),
                        undated_crns=[crn for crn in ours if crn not in windows],
                    )
                )
            if cohort is None:
                continue
            course_codes = sorted({code for group in groups.values() for code in _every_cell(group)})
            # A student in the group who does not take one of its courses — credit from
            # elsewhere, a course already passed. Their absence from that section is a
            # decision of ours, not a difference to report, and it reads identically to a
            # real one: on the copied production data one student was missing one course of
            # five and another was missing all five.
            exempt = reads.exempt(term_id)
            # student -> course -> set -> its CRNs. Kept per SET, because the date rule may
            # only ever choose between sections that stand in for one another.
            expected: dict[str, dict[str, dict[str, set[str]]]] = {}
            for row in placements:
                group = groups.get(row["groupId"])
                if group is None:
                    continue
                # What THEIR sub-row comes to, not the whole group's: a mathematician in
                # CM 1 is expected in the maths lecture and not in the physics one.
                for code, crns in _crns_for(group, row.get("majorId", "")).items():
                    # A student is in several sets at once — a lecture group and a tutorial
                    # group — and each may carry the same course. All of their sections are
                    # expected, not whichever was read last; and a section taught in two
                    # halves is two CRNs of one course, both of which they are in.
                    expected.setdefault(row["studentId"], {}).setdefault(code, {}).setdefault(
                        group["scopeId"], set()
                    ).update(crn for crn in crns if crn)
            # Every CRN each set gives a course, whichever group and sub-row: the sections a
            # student exempt from that set's part must be neither expected nor in.
            set_crns: dict[str, dict[str, set[str]]] = {}
            for group in groups.values():
                for code, crns in _every_cell(group).items():
                    set_crns.setdefault(group["scopeId"], {}).setdefault(code, set()).update(crn for crn in crns if crn)
            registered = reads.registered(term_code)
            # What is always allowed outside our groups, and what a coordinator has approved
            # for one student — the two things that keep an elective from being a verdict.
            allowed = database.get_cohort(cohort_id).get("allowedCodes", [])
            approved = reads.approved(term_code)
            # A student the pull never mentioned, when the pull brought the whole term:
            # the registrar has them in nothing, and every section their groups give them
            # is missing. That is the same verdict anybody else gets for a section they are
            # not in, so it reaches the admissions worklist as the lines that would put
            # them right — which is the only form of this fact anybody can act on.
            #
            # When the pull was NOT whole, they are passed over exactly as before. Absence
            # from a short pull is a page that went missing, and the portal's paging is
            # known to drop rows; add-lines invented from that would be pasted into the
            # registrar before anybody noticed.
            whole = reads.whole(term_code)
            for student in cohort["students"]:
                if student not in pulled_here and not whole:
                    continue
                excused = exempt.get(student, {})
                for code in course_codes:
                    found.extend(
                        _judge_course(
                            (student, term_id, term_code, code),
                            expected.get(student, {}).get(code, {}),
                            registered.get(student, {}).get(code, []),
                            excused.get(code, {}),
                            set_crns,
                            windows,
                            today,
                        )
                    )
                electives.extend(
                    _electives(
                        student,
                        term_id,
                        term_code,
                        registered.get(student, {}),
                        set(course_codes),
                        allowed,
                        approved.get(student, set()),
                    )
                )
        return RegistrationReport(
            mismatches=[mismatch for mismatch in found if mismatch is not None],
            coverage=coverage,
            electives=electives,
        )

    def _collided(  # noqa: PLR0913 - what the caller has already read, handed on
        self,
        term_id: str,
        term_code: str,
        switches: dict[str, Setting],
        members: set[str],
        reads: "_TermReads",
    ) -> list[Mismatch]:
        """Students in one of our sections and another department's at the same hour.

        The same fact `section_collisions` reports per SECTION on Active Courses, said once
        per student here — because the two pages answer different questions. There the
        question is "what do we do about this slot", and the remedies are the section's:
        move ours, accept it, refer it. Here it is "is anything wrong with this student",
        and a coordinator working down a cohort wants to know that this one loses their
        language hour every Tuesday.

        Floored, because most of them are not worth saying. On the semester this was
        written against, seven students were caught and four of them by a quarter of an
        hour at the end of a class against a sport session — true, and not a thing anybody
        will ever move a lecture over.
        """
        setting = switches.get("collision")
        if not setting or not setting.enabled or not term_code:
            return []
        rows = reads.collisions(term_code)
        if not rows:
            return []
        found: list[Mismatch] = []
        for row in rows:
            if row["minutes"] < setting.threshold:
                continue
            for student in sorted(set(row["students"]) & members):
                found.append(
                    Mismatch(
                        student_id=student,
                        term_id=term_id,
                        term_code=term_code,
                        course_code=row["ourCourse"] or row["ourCrn"],
                        kind="collides",
                        expected=[row["ourCrn"]],
                        registered=[other["crn"] for other in row["theirs"]],
                        scope_code=f"{row['weekday']} {row['startsAt']}–{row['endsAt']}",
                    )
                )
        return found

    def _doubled_in_a_set(  # noqa: PLR0913 - what the caller has already read, handed on
        self,
        term_id: str,
        term_code: str,
        reads: "_TermReads",
        members: set[str],
        pulled: set[str],
    ) -> list[Mismatch]:
        """Students the registrar has in two groups of one set, which nobody can attend.

        A set is a way of splitting a cohort — the lectures, the tutorials, the languages —
        and a student sits in exactly one of its groups. Two groups of one set against one
        name is a contradiction in the registration itself: it needs no opinion from us
        about where they ought to be, and it is wrong whether or not we have placed them.

        Down to the group and not to the set, because a set carries several courses and one
        group of it hands a student a CRN for each — a tutorial group with four courses is
        four registrations and entirely correct.

        Every set of the semester is looked at, not this cohort's. A set open to every
        cohort is filed under whichever cohort happens to hold its row, so reading a
        semester cohort by cohort is exactly how the languages have gone unchecked.
        """
        sets = reads.scope_crns(term_id)
        if not sets:
            return []

        registered = reads.registered(term_code)
        found: list[Mismatch] = []
        for student in sorted(members & pulled):
            theirs = {crn for crns in registered.get(student, {}).values() for crn in crns}
            if not theirs:
                continue
            for entry in sets:
                # Asked as containment, not as attribution.
                #
                # This used to file each CRN under one group — "the first claim stands" —
                # and call two groups a contradiction. That reading holds only while every
                # set teaches one course, because then no CRN can be in two of its groups.
                # The moment a set carries a course every group of it teaches, the CRN they
                # share is filed under whichever was read first, and everybody in the other
                # group looks doubled: on the real data, every physics student in the year.
                #
                # What is actually wrong is a registration no single group could produce. So
                # that is the question, and it answers the original one unchanged — two
                # groups of one set are two groups no third one covers.
                covered = {crn for group in entry["groups"] for crn in group["crns"]} & theirs
                if not covered or any(covered <= set(group["crns"]) for group in entry["groups"]):
                    continue
                touched = sorted(
                    group["label"] for group in entry["groups"] if set(group["crns"]) & covered
                )
                found.append(
                    Mismatch(
                        student_id=student,
                        term_id=term_id,
                        term_code=term_code,
                        course_code=", ".join(touched),
                        kind="doubled",
                        expected=[],
                        registered=sorted(covered),
                        scope_code=entry["code"],
                    )
                )
        return found


def _today() -> str:
    """The day being judged, as the ISO date the meetings are stored as.

    UTC, because that is what the rest of this file stamps with and the university is four
    hours ahead of it — so this can only ever be a few hours behind local midnight, and a
    section's window is weeks wide. A timezone would be precision the data does not have.
    """
    return datetime.now(timezone.utc).date().isoformat()


def _expected_on(crns: list[str], windows: dict[str, tuple[str, str]], on: str) -> list[str]:
    """Which sections of one course a student is expected in on one day.

    Every section that has not finished. For a course taught in two halves — MATH-351's
    lecture is 23436 to 26 October and 24311 from 19 October — that is BOTH halves from
    the first day of the semester, because the registrar registers a student in both at
    the start and a missing second half has to be asked for before it begins, not on the
    day it does. Narrowing to the half running today hid exactly that: a student
    registered in the first half and not the second was clean until the second started,
    so the line asking for it never reached the registrar's worklist.

    A half that HAS finished is no longer expected. Nobody can be registered into a class
    that is over, and a student who joined after it would otherwise be reported missing
    from it for the rest of the year.

    Two fall-backs, and both keep it safe:

    - **Everything**, when every section has finished. That is a term that has ended, or
      one the registrar's timetable has run past. Narrowing to nothing would be far worse:
      an empty `expected` turns every registration into `unplaced`, and the screen would
      fill with warnings about students who are perfectly placed.
    - A section with **no window** is kept whatever — fail open. We have not asked the
      registrar about it, or the registrar said nothing, and neither is a reason to stop
      expecting a section our own planning holds. `TermCoverage.undated_crns` says which
      ones, so the fail-open is declared rather than silent.
    """
    dated = [crn for crn in crns if crn in windows]
    undated = [crn for crn in crns if crn not in windows]
    unfinished = [crn for crn in dated if on <= windows[crn][1]]
    if not unfinished:
        return sorted(crns)
    return sorted({*unfinished, *undated})


def _unfinished(by_set: dict[str, set[str]], windows: dict[str, tuple[str, str]], on: str) -> list[str]:
    """The sections of one course a student is expected in today — decided set by set.

    The date rule only ever drops the finished half of a handover, which is a part of one
    cell in one set. A course's lecture, tutorial and practical sit in different sets and
    run side by side, so the fall-back is judged per set too: a lecture whose sections have
    all finished falls back to all of them, as a term that has ended does, rather than
    dropping out of the course while its tutorial goes on.
    """
    return sorted({crn for crns in by_set.values() for crn in _expected_on(sorted(crns), windows, on)})


def _every_section(by_set: dict[str, set[str]]) -> list[str]:
    """Every section of one course our planning holds for a student, whenever it runs."""
    return sorted({crn for crns in by_set.values() for crn in crns})


def _judge(  # noqa: PLR0913 - one argument per part of the verdict
    student: str,
    term_id: str,
    term_code: str,
    code: str,
    now: list[str],
    ever: list[str],
    registered: list[str],
) -> Mismatch | None:
    """One student, one course: what we placed them in against what the registrar has.

    Both sides are lists, because a course taught as a lecture and a tutorial puts a
    student in two of its sections and the registrar registers them in both. What matters
    is the difference either way: a section of ours they are not registered in, and a
    section they are registered in that is not one of ours.

    The two sides are asked of DIFFERENT lists, and that asymmetry is the whole of the
    handover fix:

    - **absent** is judged against `now`, the sections that have not finished. A half
      that is over is not something to be registered into.
    - **surplus** is judged against `ever`, every section our planning holds for this
      student. A half that has finished is still one of ours, and the registrar keeps them
      registered in it for the grade — so it is not a section "that is no group of theirs".

    Judging both against `now` was the first version of this and it was no better than
    being date-blind: it turned every student who had come through a handover into an
    `extra`, sixteen of them on a single course in the real data. One false warning for
    another is not a fix.
    """
    current = sorted(set(now))
    mine = sorted(set(ever))
    held = sorted(set(registered))
    absent = [crn for crn in current if crn not in held]
    surplus = [crn for crn in held if crn not in mine]
    if not mine:
        # Placed in nothing at all, ever — not merely nothing that has yet to finish.
        kind = "unplaced" if held else ""
    elif absent and surplus:
        kind = "wrong"
    elif absent:
        kind = "missing"
    elif surplus:
        kind = "extra"
    else:
        kind = ""
    if not kind:
        return None
    # The sections they should be in from now on, because that is what the sentence is
    # about — and every section we hold for them beside it, which is what decides a removal.
    return Mismatch(student, term_id, term_code, code, kind, current, held, ever_expected=mine)


def _judge_course(  # noqa: PLR0913 - one argument per part of the verdict
    who: tuple[str, str, str, str],
    by_set: dict[str, set[str]],
    held: list[str],
    off: dict[str, str],
    set_crns: dict[str, dict[str, set[str]]],
    windows: dict[str, tuple[str, str]],
    today: str,
) -> list[Mismatch | None]:
    """One student and one course: what is missing, wrong or extra, and what they are exempt from.

    An exemption says they do not take the course — or, set by set, one part of it. It
    stops us EXPECTING them in those sections; it must not also hide the fact that the
    registrar still has them in one, which is the only half anybody can act on.
    """
    student, term_id, term_code, code = who
    if off and set(by_set) <= set(off):
        # Every set of theirs that carries it: the whole course, every section of it, ours included.
        return [_exempted(student, term_id, term_code, code, held)]
    found: list[Mismatch | None] = []
    if off:
        # One part: that set's sections are neither expected nor allowed, and the course's
        # other parts are judged as ever.
        part = {crn for scope in off for crn in set_crns.get(scope, {}).get(code, set())}
        by_set = {scope: crns for scope, crns in by_set.items() if scope not in off}
        in_part = [crn for crn in held if crn in part]
        found.append(_exempted(student, term_id, term_code, code, in_part, scope_code=", ".join(sorted(off.values()))))
        held = [crn for crn in held if crn not in part]
    found.append(
        _judge(student, term_id, term_code, code, _unfinished(by_set, windows, today), _every_section(by_set), held)
    )
    return found


def _exempted(  # noqa: PLR0913 - one argument per part of the verdict
    student: str, term_id: str, term_code: str, code: str, registered: list[str], scope_code: str = ""
) -> Mismatch | None:
    """A course we recorded them as not taking, that the registrar still has them in.

    The exemption was built to stop the register reporting a student as missing from a
    section that was never theirs to be in, and it does that by skipping the course
    entirely — which threw away the other half with it. On the real data one L1 student was
    exempt from four courses while the registrar still held nine of their sections, and the
    platform said nothing in either direction, so nobody could have known to un-register
    them.

    Every section of the course, ours included. An exemption is about the COURSE: if they
    do not take it, our own lecture section is as wrong as anybody else's tutorial. Which
    of the two is the mistake — the exemption or the registration — is not ours to guess,
    and saying so is what lets somebody decide.
    """
    held = sorted(set(registered))
    if not held:
        return None
    # `scope_code` names the part they do not take — "MTP" — where it is one part and not the course.
    return Mismatch(student, term_id, term_code, code, "exempt", [], held, scope_code=scope_code)


def _electives(  # noqa: PLR0913 - one argument per part of the listing
    student: str,
    term_id: str,
    term_code: str,
    registered: dict[str, list[str]],
    ours: set[str],
    allowed: list[str],
    approved: set[str],
) -> list[Elective]:
    """Every course a student holds that no set of their cohort teaches.

    `_judge` only ever asks about the courses of our sets, so a Spanish registration on a
    student placed in a French group was never mentioned at all: the course was in no set,
    so nothing looked at it. This is what fills that silence — but as a LIST, not a verdict.
    The first version made each one a warning, and a cohort whose every student takes sport
    came out with thirty faults against it, which is worse than saying nothing.

    So all of them are returned, the routine ones included, each carrying only how routine
    it is: covered by the cohort's allowed list, approved for this student, or neither.

    A row the pull returned with no course code is named by its CRN, so it is not lost in a
    blank; it cannot be on anybody's allowed list, and is approved by that same name.
    """
    found: list[Elective] = []
    for code, crns in sorted(registered.items()):
        name = code or (crns[0] if crns else "")
        if not name or code in ours:
            continue
        status = "allowed" if allows(allowed, name) else "approved" if name in approved else "open"
        found.append(Elective(student, term_id, term_code, name, sorted(crns), status))
    return found


def _registration_changes(
    before: dict[str, dict[str, str]], now: dict[str, dict[str, str]], term: str
) -> list[dict[str, Any]]:
    """History lines for the registrations a pull added or took away, per returned student.

    A student the term had never seen gets no lines: their first pull is the baseline, not
    a change to it.
    """
    changes: list[dict[str, Any]] = []
    for student, crns in now.items():
        was = before.get(student)
        if was is None:
            continue
        for crn, code in crns.items():
            if crn not in was:
                changes.append(_registration_line(student, "registered", term, crn, code))
        for crn, code in was.items():
            if crn not in crns:
                changes.append(_registration_line(student, "dropped", term, crn, code))
    return changes


def _registration_line(student: str, kind: str, term: str, crn: str, code: str) -> dict[str, Any]:
    return {"studentId": student, "kind": kind, "detail": {"termCode": term, "crn": crn, "courseCode": code}}


def _kind(kind: str) -> None:
    if kind not in KINDS:
        raise UnknownKind(kind)


def _people(value: object) -> str:
    """The teachers of a course, as a portal course row writes them.

    The portal ends the list with a comma whether or not anybody follows: one teacher
    arrives as "Bilal Maaz,". Read it as the list it is, so a name shown beside a CRN
    reads like a name.
    """
    names = [_text(name) for name in str(value or "").split(",")]
    return ", ".join(name for name in names if name)


def _int(value: object) -> int:
    try:
        return int(str(value or "0").strip() or 0)
    except ValueError:
        return 0


def _course(row: Any) -> dict[str, Any]:
    return {
        "termCode": row["term_code"],
        "crn": row["crn"],
        "courseCode": row["course_code"],
        "title": row["title"],
        "subject": row["subject"],
        "sequence": row["sequence"],
        "partOfTerm": row["part_of_term"],
        "partOfTermDesc": row["part_of_term_desc"],
        "credits": row["credits"],
        "department": row["department"],
        "level": row["level"],
        "college": row["college"],
        "contactHours": row["contact_hours"],
        "teacherName": row["teacher_name"],
        "registered": row["registered"],
        "begins": row["begins"],
        "ends": row["ends"],
        "status": row["status"],
        "firstSeenAt": row["first_seen_at"],
        "lastSeenAt": row["last_seen_at"],
    }


def _teacher(row: Any) -> dict[str, Any]:
    return {
        "teacherId": row["teacher_id"],
        "fullName": row["full_name"],
        "teacherStatus": row["teacher_status"],
        "category": row["category"],
        "type": row["type"],
        "lastTerm": row["last_term"],
        "credits": row["credits"],
        "coursesCount": row["courses_count"],
        "periodsCount": row["periods_count"],
        "studentsCount": row["students_count"],
        "department": row["department"],
        "rank": row["rank"],
        "courses": row["courses"],
        "institution": row["institution"],
        "psuadEmail": row["psuad_email"],
        "status": row["status"],
        "firstSeenAt": row["first_seen_at"],
        "lastSeenAt": row["last_seen_at"],
    }


# A section's title says which group it is — "Pre-Calculus 1 G.A-CM", "Analysis 1-TD".
# The course's own row says none of that, which is how the two are told apart.
#
# The group marker needs its dot or its digit: "G.1", "G.A-CM", "G2". Without that, a G
# and some letters is just a word, and "Geometric Optics" was being read as a section of
# something — which is exactly how Geometric Optics lost its parent CRN.
_SECTION_TITLE = re.compile(
    r"(\bG\.\s*[0-9A-Z]+\b|\bG\s*[0-9]\w*\b|[-–]\s*(CM|TD|TP)\b|\b(CM|TD|TP)\s*$)",
    re.IGNORECASE,
)


def _parent_row(connection: Connection, code: str) -> Any:
    """The portal's own row for the course rather than for one of its sections.

    The registrar makes one CRN per course that the sections hang from: it carries the
    course's plain name, no teacher and nobody registered. That CRN is the Parent CRN of
    the timetable workbook, so finding it here is what lets the register propose one.
    """
    rows = (
        connection.execute(
            text("""SELECT term_code, crn, title, teacher_name, registered FROM portal_courses
                    WHERE upper(course_code) = :code AND status = 'in_portal'
                    ORDER BY term_code DESC, crn"""),
            {"code": code},
        )
        .mappings()
        .all()
    )
    parents = [
        row
        for row in rows
        if not _text(row["teacher_name"])
        and not int(row["registered"] or 0)
        and not _SECTION_TITLE.search(row["title"] or "")
    ]
    # More than one, and none is the obvious answer: say nothing rather than pick blind.
    return parents[0] if len(parents) == 1 else None


def _course_title(connection: Connection, code: str) -> str | None:
    """What to call the course: the name on its own row, else the newest section's.

    A section's name carries its group and its kind — "Algebra 1-CM", "Mechanics Physics 1
    G.1-TD" — and those are the section's, not the course's. Left on, the first section
    taken in named the course for good: MATH-223 read "Algebra 1-CM" long after the portal
    had a row of its own calling it "Algebra 1".
    """
    parent = _parent_row(connection, code)
    if parent is not None:
        return _text(parent["title"])
    title = connection.execute(
        text("""SELECT title FROM portal_courses WHERE upper(course_code) = :code
                ORDER BY term_code DESC, crn LIMIT 1"""),
        {"code": code},
    ).scalar()
    return None if title is None else _without_section_marks(_text(title))


def _without_section_marks(title: str) -> str:
    """"Algebra 1-CM" → "Algebra 1": a section's name, less what makes it one section."""
    kept = _SECTION_TITLE.sub("", title)
    return re.sub(r"\s{2,}", " ", kept).strip(" -–") or title


def _follow_the_portal(connection: Connection) -> int:
    """Every course in the register, called what the portal calls it now.

    The register used to keep the name a course had on the day it was taken in, and nothing
    ever moved it: a course the registrar renamed read one way on Active CRNs and another on
    the portal, and a coordinator could not tell which was current. Nobody here names
    courses — on production thirty of thirty-one carried the portal's name word for word,
    and the thirty-first was a section's name taken in by mistake — so the copy did no work
    except go stale. It follows the portal now, on every sync of the courses.

    A course the portal has no row for keeps what it has: one added by hand was named by
    whoever added it, and one the registrar has dropped keeps the last name it had.
    """
    renamed = 0
    for active_id, code, held in connection.execute(text("SELECT id, course_code, title FROM active_courses")).all():
        current = _course_title(connection, _text(code).upper())
        if current and current != _text(held):
            connection.execute(
                text("UPDATE active_courses SET title = :title WHERE id = :id"), {"title": current, "id": active_id}
            )
            renamed += 1
    return renamed


def _synced_terms(connection: Connection, filter_id: str, terms: set[str], now: str, actor: str) -> None:
    """Say that a filter's list was pulled for these terms, now."""
    for term in sorted(each for each in terms if each):
        connection.execute(
            text("""INSERT INTO portal_filter_terms (filter_id, term_code, last_synced_at, last_synced_by)
                    VALUES (:f, :t, :now, :by)
                    ON CONFLICT (filter_id, term_code)
                    DO UPDATE SET last_synced_at = excluded.last_synced_at, last_synced_by = excluded.last_synced_by"""),
            {"f": filter_id, "t": term, "now": now, "by": actor},
        )


def _terms_synced(connection: Connection) -> dict[str, dict[str, tuple[str, str]]]:
    """`filter id -> {portal term -> (when it was last pulled, by whom)}`."""
    held: dict[str, dict[str, tuple[str, str]]] = {}
    for filter_id, term, at, by in connection.execute(
        text("SELECT filter_id, term_code, last_synced_at, last_synced_by FROM portal_filter_terms")
    ):
        held.setdefault(filter_id, {})[term] = (at, by or "")
    return held


def _active_crn(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "termCode": row["term_code"],
        "crn": row["crn"],
        "courseCode": row["course_code"],
        "parentCrn": row["parent_crn"],
        # What the course says, the same on every CRN of it.
        "courseTitle": row["course_title"] or "",
        "ue": row["ue"] or "",
        # Whether both degrees sit in it together — the course's own fact, on every CRN.
        "mutualized": row["mutualized"] or "",
        # What the portal says about this CRN, or nothing when it lists it no longer.
        "portalTitle": row["portal_title"] or "",
        "teacherName": row["teacher_name"] or "",
        "registered": int(row["registered"] or 0),
        "portalStatus": row["portal_status"] or "not_listed",
        "sequence": row["sequence"] or "",
        "partOfTerm": row["part_of_term_desc"] or "",
        "credits": row["credits"] or "",
        "contactHours": row["contact_hours"] or "",
        # The parent as the portal knows it, so a link that leads nowhere shows as one.
        "parentTitle": row["parent_title"] or "",
        "parentStatus": ("" if not row["parent_crn"] else (row["parent_status"] or "not_listed")),
        "parentCourseCode": (row["parent_course_code"] or "").upper(),
        # How many of the register's CRNs hang from this one, which is what makes it a parent.
        "childCount": int(row["child_count"] or 0),
        # How many sections of a course card teach under it.
        "usedBy": int(row["used_by"] or 0),
        "addedAt": row["added_at"],
        "addedBy": row["added_by"],
    }


#: The most a coefficient can sensibly be, and the decimals it may carry.
MOST_COEFFICIENT = 100


def _coefficient(value: str) -> str:
    """A coefficient as it will be shown: a number, or blank. "15", "1.5"; "1,5" reads as 1.5."""
    cleaned = _text(value).replace(",", ".")
    if not cleaned:
        return ""
    try:
        number = float(cleaned)
    except ValueError as exc:
        raise ValueError("A coefficient is a number, like 15 or 1.5.") from exc
    if not 0 <= number <= MOST_COEFFICIENT:
        raise ValueError(f"A coefficient is between 0 and {MOST_COEFFICIENT}.")
    return f"{number:g}"


def _active_course(row: Any, parent: Any = None) -> dict[str, Any]:
    return {
        "id": row["id"],
        "courseCode": row["course_code"],
        "title": row["title"],
        "ue": row["ue"],
        # "" unsaid · "yes" taught to both degrees at once · "no" to one of them alone.
        "mutualized": row["mutualized"] or "",
        # As the department writes it — "15", "4" — or blank while nobody has.
        "coefficient": row["coefficient"] or "",
        "addedAt": row["added_at"],
        "addedBy": row["added_by"],
        # How many of its CRNs the register holds, and how many the portal lists.
        "crnCount": int(row["crn_count"] or 0),
        "portalCrnCount": int(row["portal_crn_count"] or 0),
        "termCount": int(row["term_count"] or 0),
        "lastTerm": row["last_term"] or "",
        # The CRN the portal's own row for this course has, which the register offers as
        # each section's parent. Empty when the portal has no such row, or more than one.
        "portalParentCrn": "" if parent is None else parent["crn"],
        # The portal terms it is active in: 262710, 262720.
        "terms": list(row.get("terms") or []),
    }


# Titles the registrar and the department disagree about, which are not part of a name.
_TITLES = {"dr", "pr", "prof", "professor", "mr", "ms", "mrs", "mme", "m"}


#: What people write in a teacher column when there is no teacher yet. Not names, and
#: treating them as names turns "nobody has been assigned" into "the registrar disagrees",
#: which is a different problem with a different answer.
_PLACEHOLDERS = {"tbd", "tba", "na", "n a", "none", "unknown", "vacant", "staff", "?", "-", "--"}


def _section_in_term(section: str, term: str) -> str:
    """SQL saying a section row (`section`, a `group_crns` alias) is in the portal term `term`.

    Through its set's semester, since a section row carries no term of its own. A CRN number
    is not a section: the registrar reuses numbers from term to term — 23304 is French in
    Semester 1 and MATH-114 in Semester 2 — so a match on the number alone mixed the two.
    A section whose semester is linked to no portal term still matches on its number, as
    everything did before, rather than vanishing.
    """
    return f"""EXISTS (SELECT 1 FROM scope_courses sc_t JOIN cohort_scopes cs_t ON cs_t.id = sc_t.scope_id
                       LEFT JOIN term_links tl_t ON tl_t.term_id = cs_t.term_id
                       WHERE sc_t.id = {section}.course_id
                         AND (tl_t.portal_term_code IS NULL OR tl_t.portal_term_code = {term}))"""


def named(name: str) -> bool:
    """Whether this teacher column actually names somebody."""
    key = _name_key(name)
    return bool(key) and key not in _PLACEHOLDERS


def _runs(name: str) -> set[str]:
    """The name's letters with every space closed up, in both orders the two sides use it.

    The registrar and the department disagree about where the space falls in a good half of
    the Arabic and French surnames here — El Sayed/Elsayed, El Dakkak/ElDakkak, De
    Masi/Demasi, El Rifai/ElRifai, El Sawy/Elsawy. Five of the eleven disagreements in the
    real data are nothing but that, and reporting them would bury the four that are real.

    Closing the spaces has to happen BEFORE the words are sorted, or it does not work at
    all: "Omar El Dakkak" sorts to `dakkak el omar` and "Omar ElDakkak" to `eldakkak omar`,
    and joining those gives two different strings. So the letters are kept in the order
    they were written, and the reversed order is offered as well — which is the one
    reordering that actually happens, the registrar writing some people family-name-first.

    Deliberately not a sorted multiset of letters. That would match these and every anagram
    besides, and a rule that can silently declare two different teachers to be one person
    has no business in a timetable.
    """
    # From `_name_words`, not `_name_key`: the key SORTS, and sorting before the spaces
    # close up is exactly what stops this working — "Safaa El Sayed" sorts to
    # `el safaa sayed` and "Safaa Elsayed" to `elsayed safaa`, which join to two different
    # strings however they are compared afterwards.
    words = _name_words(name)
    return {"".join(words), "".join(reversed(words))} if words else set()


def _words(name: str) -> set[str]:
    return set(_name_key(name).split())


def names_agree(ours: str, theirs: str) -> bool:
    """Whether two teacher columns name the same person, allowing for how each spells it.

    Both sides are LISTS: the registrar ends a teacher column with a comma whether or not
    anybody follows, and a section really can be taught by two people. So this asks whether
    the two lists have anyone in common, not whether they are equal.

    Three ways to be the same person, and each earns its place on the real data:

    - the same key outright;
    - the same letters with the spaces closed up, for the surnames the two sides break
      differently;
    - one name's words inside the other's, for a middle name only one side carries —
      "Claude Vishnu Spaak" is "Claude Spaak".

    What it deliberately does NOT do is measure how close two spellings are. "Wafaa Ahmed"
    against "Wafa Ahmed" is one letter and almost certainly one person; "Sara Khaled"
    against "Diaa Mereib" is two people, and no distance that accepts the first while
    refusing the second is one anybody should trust with a timetable. Those stay on the
    list for a person to settle.
    """
    mine = [part for part in ours.split(",") if named(part)]
    yours = [part for part in theirs.split(",") if named(part)]
    if not mine or not yours:
        return False
    if {_name_key(part) for part in mine} & {_name_key(part) for part in yours}:
        return True
    if {run for part in mine for run in _runs(part)} & {run for part in yours for run in _runs(part)}:
        return True
    return any(
        _words(a) <= _words(b) or _words(b) <= _words(a)
        for a in mine
        for b in yours
        if _words(a) and _words(b)
    )


def _sole(
    shown: str,
    free: list[Any],
    waiting: list[Any],
    row_id: str,
    same: Any,
) -> Any | None:
    """The one part-time record this row could be, under one rule, or nothing.

    Both directions, because reading it one way only would offer a record that fits two of
    the department's rows to each of them — and pressing both would fail on the second, after
    the first had already joined the wrong person.
    """
    candidates = [record for record in free if same(shown, _text(record["full_name"]))]
    if len(candidates) != 1:
        return None
    match = candidates[0]
    if any(
        other["id"] != row_id and same(_text(other["full_name"]), _text(match["full_name"]))
        for other in waiting
    ):
        return None
    return match


def _one_letter_apart(ours: str, theirs: str) -> bool:
    """Whether two names differ by a single character in a single word, and nothing else.

    Deliberately the narrowest rule that catches what production actually has. Not a
    distance over the whole name: "Sara Khaled" and "Diaa Mereib" are two edits apart per
    word and eight overall, and any threshold loose enough to be interesting starts merging
    people. Same word count, same words but one, and that one off by a letter.

    It decides nothing. Its whole output is a suggestion a person presses or ignores.
    """
    mine, yours = _name_words(ours), _name_words(theirs)
    if len(mine) != len(yours) or not mine:
        return False
    differing = [(a, b) for a, b in zip(mine, yours, strict=True) if a != b]
    if len(differing) != 1:
        return False
    return _one_edit(*differing[0])


def _one_edit(ours: str, theirs: str) -> bool:
    """One insertion, one deletion or one substitution — never two, never a transposition.

    A transposition ("Ronda"/"Rodna") is two edits here and stays a question for a person:
    it is also exactly how two different names look.
    """
    if abs(len(ours) - len(theirs)) > 1:
        return False
    if len(ours) == len(theirs):
        return sum(a != b for a, b in zip(ours, theirs, strict=True)) == 1
    longer, shorter = (ours, theirs) if len(ours) > len(theirs) else (theirs, ours)
    for at in range(len(longer)):
        if longer[:at] + longer[at + 1 :] == shorter:
            return True
    return False


def _planning_state(linked: str, written: str) -> str:
    """How firmly our own planning names a teacher for a section. Three states, not two.

    *planned* — linked to a row in the department's own teacher list, so the name follows
    the person when the registrar corrects it.
    *named* — written down as text and nobody has joined it to that list yet. This is the
    worklist, and on the real data it is 137 sections against 0 linked ones.
    *unplanned* — nobody at all.

    A boolean would report "not in our planning" for essentially every section in the
    department and read as a bug rather than as a backlog.
    """
    if named(linked):
        return "planned"
    return "named" if named(written) else "unplanned"


def _name_words(name: str) -> list[str]:
    """The words of a name, folded and stripped of titles, IN THE ORDER THEY WERE WRITTEN.

    Split out from `_name_key` because two different questions are asked of the same
    folding: which words a name has, and which order they came in. The key wants the first
    and sorts them; `_runs` wants the second and cannot use a sorted list at all.
    """
    folded = unicodedata.normalize("NFKD", _text(name).casefold())
    stripped = "".join(character for character in folded if not unicodedata.combining(character))
    # Split on anything that is not a letter or a digit, so "PR.Simone" is two words and
    # the title comes off with the rest.
    words = [word for word in re.split(r"[^\w]+", stripped) if word]
    return [word for word in words if word not in _TITLES]


def _name_key(name: str) -> str:
    """A name reduced to what two spellings of the same person have in common.

    Case, accents, punctuation and titles go; the words are sorted, because the registrar
    writes some people family-name-first and the part-time database does not. It is a key
    for offering a match, never for making one.
    """
    return " ".join(sorted(_name_words(name)))


def _active(row: Any) -> dict[str, Any]:
    source = (
        "both"
        if row["portal_teacher_id"] and row["part_time_teacher_id"]
        else "portal"
        if row["portal_teacher_id"]
        else "part-time"
    )
    return {
        "id": row["id"],
        "portalTeacherId": row["portal_teacher_id"],
        "partTimeTeacherId": row["part_time_teacher_id"],
        "fullName": row["shown_name"],
        "email": row["shown_email"],
        "source": source,
        "addedAt": row["added_at"],
        "addedBy": row["added_by"],
        "teacherStatus": row["teacher_status"] or "",
        "category": row["category"] or "",
        "type": row["type"] or "",
        # The department's word on it for the budget; blank goes by the portal's type.
        "staffStatus": row["staff_status"] or "",
        "lastTerm": row["last_term"] or "",
        "department": row["department"] or "",
        "rank": row["rank"] or "",
        "courses": row["courses"] or "",
        "institution": row["institution"] or "",
        "portalStatus": row["portal_status"] or "",
        # The portal terms it is active in: 262710, 262720.
        "terms": list(row.get("terms") or []),
    }


def _crns_for(group: dict[str, Any], major_id: str) -> dict[str, list[str]]:
    """A published group's CRNs as one placement sees them: the sub-row's, or the shared ones."""
    for major in group.get("majors", []):
        if major["id"] == major_id:
            return major.get("crns", {})
    return group.get("crns", {})


def _every_cell(group: dict[str, Any]) -> dict[str, list[str]]:
    """Every course and CRN anybody in the group is taught, shared cells and sub-rows alike."""
    held: dict[str, list[str]] = {code: list(crns) for code, crns in group.get("crns", {}).items()}
    for major in group.get("majors", []):
        for code, crns in major.get("crns", {}).items():
            held[code] = sorted(set(held.get(code, [])) | set(crns))
    return held
