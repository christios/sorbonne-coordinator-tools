from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from sorbonne.api.auth import router as auth_router
from sorbonne.api.department_roles import router as department_roles_router
from sorbonne.api.hour_reductions import router as hour_reductions_router
from sorbonne.api.role_pages import router as role_pages_router
from sorbonne.api.course_plans import router as course_plans_router
from sorbonne.api.pay_rates import router as pay_rates_router
from sorbonne.api.bibliography_lookup import router as bibliography_lookup_router
from sorbonne.api.dev_tools import is_local as dev_is_local
from sorbonne.api.dev_tools import router as dev_router
from sorbonne.api.export import router as export_router
from sorbonne.api.restore import router as restore_router
from sorbonne.api.course_programs import router as course_programs_router
from sorbonne.api.programme_codes import router as programme_codes_router
from sorbonne.api.exemption_reasons import router as exemption_reasons_router
from sorbonne.api.rooms import router as rooms_router
from sorbonne.api.semester_plans import router as semester_plans_router
from sorbonne.api.teacher_wishes import router as teacher_wishes_router
from sorbonne.api.wish_invite import router as wish_invite_router
from sorbonne.api.term_weeks import router as term_weeks_router
from sorbonne.api.rosters import router as rosters_router
from sorbonne.api.portal import router as portal_router
from sorbonne.api.portal_pace import router as portal_pace_router
from sorbonne.api.publication import router as publication_router
from sorbonne.api.requests_app import router as requests_app_router
from sorbonne.api.student_database import router as student_database_router
from sorbonne.api.syllabus_catalogues import router as syllabus_catalogues_router
from sorbonne.api.syllabus_outcome_mode import router as syllabus_outcome_mode_router
from sorbonne.api.syllabi import router as syllabi_router
from sorbonne.api.teachers import requisition_router as teacher_requisitions_router
from sorbonne.api.team_rosters import router as team_roster_router
from sorbonne.api.teachers import router as teachers_router
from sorbonne.api.timesheets import router as timesheets_router
from sorbonne.api.teacher_documents import router as teacher_documents_router
from sorbonne.api.timetables import router as timetables_router
from sorbonne.api.users import router as users_router
from sorbonne.api.workflow import router as workflow_router
from sorbonne.api.connector import router as connector_router
from sorbonne.api.mcp import router as mcp_router
from sorbonne.config import config
from sorbonne.services.auth_gate import StaffAuthGate
from sorbonne.services.migrations import apply_schema_migrations
from sorbonne.services.no_store import NoStore
from sorbonne.services.student_database import NotACohortOfStudents


# Public pages the Google consent screen links to. They sit outside the sign-in
# gate on purpose: somebody deciding whether to sign in cannot be asked to sign in
# first.
LEGAL_PAGES = Path(__file__).resolve().parent / "assets" / "legal"


@asynccontextmanager
async def lifespan(_: FastAPI):
    apply_schema_migrations(config.database_url)
    yield


app = FastAPI(title="Sorbonne Coordinator Tools API", lifespan=lifespan)


@app.exception_handler(NotACohortOfStudents)
async def _not_a_cohort_of_students(_: Request, exc: NotACohortOfStudents) -> JSONResponse:
    """All cohorts asked to do what only a cohort of students does: a sentence, not a 500."""
    return JSONResponse(status_code=400, content={"detail": str(exc)})

app.add_middleware(StaffAuthGate)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # A browser can only read the headers it is told it may read, and the page and the API
    # are different origins here. Without this the name the server gives a download never
    # arrives, and every export saves under whatever fallback the browser was handed.
    expose_headers=["Content-Disposition", "X-Teachers-Without-Requisitions", "X-Lines-Not-Placed"],
)
# Added last, so it wraps everything above: the gate's refusals are marked too.
app.add_middleware(NoStore)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(rosters_router, prefix="/api/v1")
app.include_router(teachers_router, prefix="/api/v1")
app.include_router(timesheets_router, prefix="/api/v1")
app.include_router(portal_router, prefix="/api/v1")
app.include_router(portal_pace_router, prefix="/api/v1")
app.include_router(teacher_requisitions_router, prefix="/api/v1")
app.include_router(teacher_documents_router, prefix="/api/v1")
app.include_router(workflow_router, prefix="/api/v1")
app.include_router(syllabi_router, prefix="/api/v1")
app.include_router(syllabus_catalogues_router, prefix="/api/v1")
app.include_router(syllabus_outcome_mode_router, prefix="/api/v1")
app.include_router(bibliography_lookup_router, prefix="/api/v1")
app.include_router(timetables_router, prefix="/api/v1")
app.include_router(users_router, prefix="/api/v1")
app.include_router(student_database_router, prefix="/api/v1")
app.include_router(team_roster_router, prefix="/api/v1")
app.include_router(publication_router, prefix="/api/v1")
app.include_router(export_router, prefix="/api/v1")
app.include_router(restore_router, prefix="/api/v1")
app.include_router(programme_codes_router, prefix="/api/v1")
app.include_router(course_programs_router, prefix="/api/v1")
app.include_router(exemption_reasons_router, prefix="/api/v1")
app.include_router(rooms_router, prefix="/api/v1")
app.include_router(semester_plans_router, prefix="/api/v1")
app.include_router(teacher_wishes_router, prefix="/api/v1")
app.include_router(wish_invite_router, prefix="/api/v1")
app.include_router(term_weeks_router, prefix="/api/v1")
app.include_router(department_roles_router, prefix="/api/v1")
app.include_router(hour_reductions_router, prefix="/api/v1")
app.include_router(role_pages_router, prefix="/api/v1")
app.include_router(course_plans_router, prefix="/api/v1")
app.include_router(pay_rates_router, prefix="/api/v1")
app.include_router(requests_app_router, prefix="/api/v1")
# Claude's custom connector, at the addresses OAuth and MCP expect rather than under /api.
app.include_router(connector_router)
app.include_router(mcp_router)

# Developer conveniences, mounted ONLY when the database is on this machine — so in
# production they are a 404 rather than a guarded 403. A guard inside a mounted route is
# one bad condition away from replaying production into production; a route that was never
# added cannot be reached at all. See sorbonne/api/dev_tools.py.
if dev_is_local(config.database_url):
    app.include_router(dev_router, prefix="/api/v1")
app.mount("/handbook", StaticFiles(directory="handbook-dist", html=True, check_dir=False), name="handbook")
app.frontend("/", directory="frontend-dist", fallback="index.html", check_dir=False)


def frontend_entrypoint() -> FileResponse:
    return FileResponse("frontend-dist/index.html")


@app.get("/roster", include_in_schema=False)
async def roster_frontend() -> FileResponse:
    return frontend_entrypoint()


@app.get("/syllabus", include_in_schema=False)
async def syllabus_frontend() -> FileResponse:
    return frontend_entrypoint()


@app.get("/requisition", include_in_schema=False)
async def requisition_frontend() -> FileResponse:
    return frontend_entrypoint()


@app.get("/timetables", include_in_schema=False)
async def timetables_frontend() -> FileResponse:
    return frontend_entrypoint()


@app.get("/preferences/{code}", include_in_schema=False)
async def invited_teacher_frontend(code: str) -> FileResponse:
    """An invited teacher's emailed link: the app, which reads the code from the address."""
    del code
    return frontend_entrypoint()


@app.get("/preview/preferences/{term}", include_in_schema=False)
async def preferences_preview_frontend(term: str) -> FileResponse:
    """The coordinators' preview of a teacher's page: the app, which reads it with their sign-in."""
    del term
    return frontend_entrypoint()


@app.get("/privacy", include_in_schema=False)
async def privacy_policy() -> FileResponse:
    return FileResponse(LEGAL_PAGES / "privacy.html")


@app.get("/terms", include_in_schema=False)
async def terms_of_use() -> FileResponse:
    return FileResponse(LEGAL_PAGES / "terms.html")


@app.get("/healthcheck")
async def healthcheck() -> dict[str, str]:
    return {"status": "ok"}
