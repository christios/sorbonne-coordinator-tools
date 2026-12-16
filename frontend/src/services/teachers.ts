import { RequisitionContent } from "@/services/requisitions";
import { apiFetch } from "@/services/http";

export type Teacher = {
  id: string;
  folderId: string | null;
  fullName: string;
  email: string;
  phone: string;
  notes: string;
  /** Which of the department's pay rates they are paid at; "" until somebody says. */
  highestDegree?: Degree | "";
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TeacherFolder = { id: string; name: string; parentId: string | null; createdAt: string; updatedAt: string };
export type TeacherRequisitionSummary = {
  id: string;
  teacherId: string;
  label: string;
  academicYear: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /**
   * The Head of Department's approval (16 Dec 2026): when, and by whom; "" while it is not
   * approved. `approvalLapsedAt` says when a change to its courses, hours or contract dates
   * took an approval away. Absent from a server older than the approval.
   */
  approvedAt?: string;
  approvedBy?: string;
  approvalLapsedAt?: string;
};
export type TeacherRequisition = TeacherRequisitionSummary & { content: RequisitionContent };
export type TeacherInput = Pick<Teacher, "fullName" | "email" | "phone" | "notes"> & {
  taskTemplateIds?: string[];
  /** Left out, the degree stays as it was; "" clears it. */
  highestDegree?: Degree | "";
};

export type Degree = "phd" | "masters" | "bachelors";
export type RequisitionInput = { label: string; academicYear: string; sourceRequisitionId?: string };
export type CourseCatalogueEntry = {
  id: string;
  crn: string;
  term: string;
  courseCode: string;
  courseTitle: string;
  sequence: string;
  credit: string;
  department: string;
  level: string;
  college: string;
  contactHours: string;
  isObsolete: boolean;
  importedAt: string;
  obsoleteAt: string | null;
};
export type TeacherDocumentFolder = { teacherId: string; driveFolderId: string; driveFolderUrl: string; responseFingerprint: string; responseTimestamp: string; syncedAt: string; createdAt: string; updatedAt: string };
export type TeacherDocumentIssue = { id: string; sourceEmail: string; sourceTimestamp: string; reason: "UNMATCHED_EMAIL" | "AMBIGUOUS_EMAIL" | "COPY_FAILED"; message: string; status: "OPEN" | "RESOLVED"; createdAt: string; updatedAt: string };
export type TeacherDocumentSyncResult = { updated: number; skipped: number; needsReview: number };

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string };
    throw new Error(body.detail ?? `Request failed with status ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function listTeachers(includeArchived = false): Promise<Teacher[]> { return (await request<{ items: Teacher[] }>(`/teachers?includeArchived=${includeArchived}`)).items; }
export function getTeacher(id: string): Promise<Teacher> { return request<Teacher>(`/teachers/${id}`); }
export function createTeacher(input: TeacherInput): Promise<Teacher> { return request<Teacher>("/teachers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export function updateTeacher(id: string, input: TeacherInput): Promise<Teacher> { return request<Teacher>(`/teachers/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export function archiveTeacher(id: string): Promise<Teacher> { return request<Teacher>(`/teachers/${id}/archive`, { method: "POST" }); }
export function restoreTeacher(id: string): Promise<Teacher> { return request<Teacher>(`/teachers/${id}/restore`, { method: "POST" }); }
export async function listTeacherFolders(): Promise<TeacherFolder[]> { return (await request<{ items: TeacherFolder[] }>("/teachers/folders")).items; }
export async function listCourseCatalogue(query = "", includeObsolete = false): Promise<CourseCatalogueEntry[]> { return (await request<{ items: CourseCatalogueEntry[] }>(`/teachers/courses?query=${encodeURIComponent(query)}&includeObsolete=${includeObsolete}`)).items; }
export function createTeacherFolder(input: { name: string; parentId?: string | null }): Promise<TeacherFolder> { return request<TeacherFolder>("/teachers/folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export async function deleteTeacherFolder(id: string): Promise<void> { await emptyRequest(`/teachers/folders/${id}`, { method: "DELETE" }); }
export function moveTeacherToFolder(id: string, folderId: string | null): Promise<Teacher> { return request<Teacher>(`/teachers/${id}/folder`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ folderId }) }); }
export async function listTeacherRequisitions(teacherId: string): Promise<TeacherRequisitionSummary[]> { return (await request<{ items: TeacherRequisitionSummary[] }>(`/teachers/${teacherId}/requisitions`)).items; }
export function createTeacherRequisition(teacherId: string, input: RequisitionInput): Promise<TeacherRequisition> { return request<TeacherRequisition>(`/teachers/${teacherId}/requisitions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export function getTeacherRequisition(id: string): Promise<TeacherRequisition> { return request<TeacherRequisition>(`/teacher-requisitions/${id}`); }
export function updateTeacherRequisition(requisition: TeacherRequisition): Promise<TeacherRequisition> { return request<TeacherRequisition>(`/teacher-requisitions/${requisition.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expectedRevision: requisition.revision, label: requisition.label, academicYear: requisition.academicYear, content: requisition.content }) }); }
export async function deleteTeacherRequisition(id: string): Promise<void> { await emptyRequest(`/teacher-requisitions/${id}`, { method: "DELETE" }); }

/** Every teacher's requisitions, whole, and whether the person signed in may approve them. */
export async function listEveryRequisition(): Promise<{ items: TeacherRequisition[]; canApprove: boolean }> {
  return request<{ items: TeacherRequisition[]; canApprove: boolean }>("/teacher-requisitions");
}

export type NewRequisition = { teacherId: string; label: string; academicYear: string; content: RequisitionContent };
export type RewrittenRequisition = { id: string; expectedRevision: number; content: RequisitionContent };

/** New requisitions and rewritten ones for several teachers, saved together or not at all. */
export async function saveRequisitions(input: { creates: NewRequisition[]; updates: RewrittenRequisition[] }): Promise<TeacherRequisition[]> {
  return (
    await request<{ items: TeacherRequisition[] }>("/teacher-requisitions/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    })
  ).items;
}

/** Requisitions of any teachers as one zip, a form each: "Jane Doe - Semester 2 2026-2027.docx". */
export async function downloadRequisitionsById(ids: string[], name: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/teacher-requisitions/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, name }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Request failed with status ${response.status}`);
  }
  await saveResponse(response, `${name || "requisitions"}.zip`);
}

/** The Head of Department marks a requisition approved, or takes the mark away. */
export function setRequisitionApproval(id: string, approved: boolean): Promise<TeacherRequisition> {
  return request<TeacherRequisition>(`/teacher-requisitions/${id}/approval`, { method: approved ? "POST" : "DELETE" });
}

/**
 * A labelled link to a time sheet, which lives in OneDrive rather than here.
 *
 * The workbook belongs to whoever keeps it; all this profile holds is the label, the
 * academic year and the address, so the sheet is one click from the teacher's name.
 */
export type TeacherTimeSheet = {
  id: string;
  teacherId: string;
  label: string;
  academicYear: string;
  url: string;
  /**
   * The day the pay period this sheet covers begins, as a date. Empty where nobody has
   * said which period it is for, which is not the same as the sheet being overdue.
   */
  periodStart: string;
  /**
   * A coordinator chose this workbook as its period's record instead of the app's sheet:
   * it is what HR gets, and the app's is left out of HR's downloads. Every workbook linked
   * before the app took over starts chosen, because HR already has those.
   */
  chosenOverApp?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TimeSheetInput = { label: string; academicYear: string; url: string; periodStart: string; chosenOverApp?: boolean };

/**
 * What a teacher's row shows, asked once for everybody rather than once per row.
 *
 * Every fact here lives in a different table, so a list of two dozen people drawn from
 * the per-teacher routes would be fifty requests to paint one page.
 */
export type TeacherSummary = {
  requisitions: number;
  /** The teaching hours the requisitions pay for — what the planning is held against. */
  contractedHours: number;
  /** The admin hours they pay for, which nothing is taught in. */
  adminHours?: number;
  /** Both, per academic year ("2026-2027"). */
  byYear?: Record<string, { requisitions: number; teachingHours: number; adminHours: number }>;
  /**
   * Both, per requisition, with its contract dates, for a page about one semester: a
   * requisition counts in the semesters its dates cover (see semestersOfRequisition).
   * Absent from a server older than it.
   */
  requisitionList?: { academicYear: string; contractFrom: string; contractTo: string; teachingHours: number; adminHours: number }[];
  timeSheets: number;
  newestTimeSheet: TeacherTimeSheet | null;
  hasDocuments: boolean;
};

export async function fetchTeacherSummary(): Promise<Record<string, TeacherSummary>> {
  return (await request<{ summary: Record<string, TeacherSummary> }>("/teachers/summary")).summary;
}

/**
 * Which day of the month each semester's pay periods open on.
 *
 * Only the semesters somebody has decided about are listed; the rest are paid from
 * `default`, which travels with the answer so the browser keeps no second opinion about
 * the department's habit.
 */
export async function fetchPayCycles(): Promise<{ cycles: Record<string, number>; default: number }> {
  return request<{ cycles: Record<string, number>; default: number }>("/teachers/pay-cycles");
}

/** Say which day this semester's periods open on. */
export function setPayCycle(termId: string, opensOn: number): Promise<{ opensOn: number }> {
  return request<{ opensOn: number }>(`/teachers/pay-cycles/${encodeURIComponent(termId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ opensOn }),
  });
}

/**
 * A period the Part-Time Timesheets app has had approved and pushed here.
 *
 * Not a link to a workbook: the sheet itself — what was claimed, the days it was worked
 * on, and who approved it. The record shows it against the period it is for, beside what
 * the registrar's timetable says was actually taught then.
 */
export type SubmittedTimeSheet = {
  periodId: string;
  version: number;
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  staff: { name: string; staffId: string; email: string; department: string; position: string };
  claimedHours: number;
  approvedBy: string;
  approvedByEmail: string;
  approvedOn: string;
  /** When the teacher submitted it, if the app said; "" otherwise. */
  submittedOn?: string;
  /** When its "Submitted to HR" task was ticked; "" while it is open. */
  hrSubmittedAt?: string;
  /**
   * A coordinator chose their own workbook as this period's record: that is what HR gets,
   * so this sheet is not sent and is left out of HR's downloads.
   */
  ownRecord?: boolean;
  /**
   * `kind` from October 2026; "" on a line from before, when the sheet never said.
   * `component` is the class's type when the app says it, and `sheet` which Part Time Sheet —
   * and so which rate — the line goes on.
   */
  days: {
    day: string;
    date: string;
    from: string;
    to: string;
    hours: number;
    details: string;
    kind?: "teaching" | "admin" | "";
    component?: string;
    sheet?: PartTimeSheetType;
    /**
     * This pre-filled line no longer matches the timetable: the teacher changed its time or
     * words or made it admin, or the class has since been cancelled, covered or removed.
     */
    changed?: boolean;
  }[];
  /** The Part Time Sheets the period makes: one per rate it has lines for. */
  partTimeSheets?: { type: PartTimeSheetType; lines: number; hours: number }[];
  /** What each of those sheets is paid at, from the department's rates, and what is missing. */
  pay?: SheetPay;
  sentAt: string;
  receivedAt: string;
};

export type PartTimeSheetType = "CM" | "TD-TP" | "OTHER";

/** Why a sheet goes out with no rate. */
export type PayIssue =
  | { kind: "no_degree" }
  | { kind: "no_rates"; year: string }
  | { kind: "not_paid"; sheet: PartTimeSheetType; degree: Degree };

export type SheetPay = {
  degree: Degree | "";
  /** The academic year the period is paid in: "2026-2027". */
  year: string;
  /** Each sheet's rate; null where it goes out blank. */
  rates: Partial<Record<PartTimeSheetType, number | null>>;
  issues: PayIssue[];
};

/** What each Part Time Sheet is called on screen. */
export const SHEET_WORDS: Record<PartTimeSheetType, string> = { CM: "CM", "TD-TP": "TD/TP", OTHER: "Other work" };

/** How many of its lines no longer match the timetable they were pre-filled from. */
export function editedLines(sheet: SubmittedTimeSheet): number {
  return sheet.days.filter((day) => day.changed).length;
}

/**
 * The admin hours of a claim: a test invigilated, a department job — lines that are claimed
 * and paid, but that the timetable never holds.
 *
 * Held against the timetable whole, a claim with any of these read as over it by exactly
 * that much: a sheet of 16 h of classes, matching the timetable to the hour, and two tests
 * invigilated was "Claim over 4 h". A line from before October 2026 says no kind and counts as
 * teaching, as the Part Time Sheets take it; a sheet with no lines is all teaching.
 */
export function claimedAdmin(sheet: Pick<SubmittedTimeSheet, "days">): number {
  const admin = (sheet.days ?? []).filter((day) => day.kind === "admin").reduce((sum, day) => sum + (day.hours || 0), 0);
  return Math.round(admin * 100) / 100;
}

/** The part of a claim the timetable can be held against: the whole of it, less its admin. */
export function claimedTeaching(sheet: Pick<SubmittedTimeSheet, "claimedHours" | "days">): number {
  return Math.round((sheet.claimedHours - claimedAdmin(sheet)) * 100) / 100;
}

/** "2 lines differ from the timetable they were pre-filled from." */
export function editedSaid(count: number): string {
  return `${count} line${count === 1 ? " differs" : "s differ"} from the timetable ${count === 1 ? "it was" : "they were"} pre-filled from — edited by the teacher, or the class was cancelled, covered or removed since.`;
}

/** Every approved period the Part-Time Timesheets app has pushed, for a page judging all of them. */
export async function listEverySubmittedTimeSheet(): Promise<SubmittedTimeSheet[]> {
  return (await request<{ items: SubmittedTimeSheet[] }>("/timesheets/submitted")).items;
}

/** A teacher's thread, the same shape the students' one has. */
export type TeacherComment = {
  id: string;
  teacherId: string;
  body: string;
  authorEmail: string;
  authorName: string;
  createdAt: string;
};

export async function listTeacherComments(teacherId: string): Promise<TeacherComment[]> {
  return (await request<{ comments: TeacherComment[] }>(`/teachers/${teacherId}/comments`)).comments;
}

export function postTeacherComment(teacherId: string, body: string): Promise<TeacherComment> {
  return request<TeacherComment>(`/teachers/${teacherId}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
}

/** A line rewritten by whoever wrote it; it keeps its date and signature. */
export function editTeacherComment(commentId: string, body: string): Promise<TeacherComment> {
  return request<TeacherComment>(`/teachers/comments/${commentId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
}

export async function deleteTeacherComment(commentId: string): Promise<void> {
  await emptyRequest(`/teachers/comments/${commentId}`, { method: "DELETE" });
}

export async function fetchTeacherCommentCounts(): Promise<Record<string, { count: number; lastAt: string }>> {
  return (await request<{ counts: Record<string, { count: number; lastAt: string }> }>("/teachers/comment-counts")).counts;
}

/**
 * What the Part-Time Timesheets app last said of a period it closed: "closed" with nothing to
 * pay, and why — or "reopened" since. A closed period never arrives as a sheet.
 */
export type TimeSheetClosure = {
  periodId: string;
  periodStart: string;
  periodLabel: string;
  state: "closed" | "reopened";
  reason: string;
  /** What the draft still held when it was closed: shown, never paid. */
  hours: number | null;
  by: string;
  at: string;
};

export async function listTimeSheetClosures(teacherId: string): Promise<TimeSheetClosure[]> {
  return (await request<{ items: TimeSheetClosure[] }>(`/teachers/${teacherId}/time-sheet-closures`)).items;
}

export async function listSubmittedTimeSheets(teacherId: string): Promise<SubmittedTimeSheet[]> {
  return (await request<{ items: SubmittedTimeSheet[] }>(`/teachers/${teacherId}/submitted-time-sheets`)).items;
}

export async function listTeacherTimeSheets(teacherId: string): Promise<TeacherTimeSheet[]> { return (await request<{ items: TeacherTimeSheet[] }>(`/teachers/${teacherId}/time-sheets`)).items; }
export function createTeacherTimeSheet(teacherId: string, input: TimeSheetInput): Promise<TeacherTimeSheet> { return request<TeacherTimeSheet>(`/teachers/${teacherId}/time-sheets`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export function updateTeacherTimeSheet(teacherId: string, id: string, input: TimeSheetInput): Promise<TeacherTimeSheet> { return request<TeacherTimeSheet>(`/teachers/${teacherId}/time-sheets/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
export async function deleteTeacherTimeSheet(teacherId: string, id: string): Promise<void> { await emptyRequest(`/teachers/${teacherId}/time-sheets/${id}`, { method: "DELETE" }); }

/**
 * Which sheet is a period's record, and so the one that goes to HR: one of the teacher's
 * linked workbooks, or ("") the sheet approved in the Timesheets app.
 */
export async function chooseTimeSheetRecord(teacherId: string, periodStart: string, timeSheetId: string): Promise<TeacherTimeSheet[]> {
  return (
    await request<{ items: TeacherTimeSheet[] }>(`/teachers/${teacherId}/time-sheet-record`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ periodStart, timeSheetId }),
    })
  ).items;
}
/**
 * Several of one teacher's requisitions at once, as a zip of the same documents.
 *
 * One chosen still goes through the single export, so the common case lands as a
 * document you can open rather than an archive you have to unpack first.
 */
export async function downloadTeacherRequisitions(teacherId: string, ids: string[]): Promise<void> {
  if (ids.length === 1) return downloadTeacherRequisitionExport(ids[0]);
  const response = await apiFetch(`${API_BASE_URL}/api/v1/teachers/${teacherId}/requisitions/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Request failed with status ${response.status}`);
  }
  await saveResponse(response, "requisitions.zip");
}

/**
 * Every requisition of every teacher chosen, as one zip with a folder each.
 *
 * Returns how many of them had nothing to fetch, because a selection of twelve should
 * not fail over the one who has not been contracted yet, and the person who pressed the
 * button should still be told.
 */
export async function downloadTeachersRequisitions(teacherIds: string[]): Promise<{ withoutRequisitions: number }> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/teachers/export/requisitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ teacherIds }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Request failed with status ${response.status}`);
  }
  const withoutRequisitions = Number(response.headers.get("X-Teachers-Without-Requisitions") ?? 0);
  await saveResponse(response, "part-time-requisitions.zip");
  return { withoutRequisitions };
}

export async function downloadTeacherRequisitionExport(id: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/teacher-requisitions/${id}/export`);
  if (!response.ok) { const body = await response.json().catch(() => ({})) as { detail?: string }; throw new Error(body.detail ?? `Export failed with status ${response.status}`); }
  await saveResponse(response, "recruitment-request.docx");
}

/**
 * An approved period as the university's Part Time Sheet — or several, a workbook each, in
 * one zip. Says how many approved lines the template had no row for (a date outside the
 * period, or no start time), which is none on any sheet so far but must never be silent.
 */
export async function downloadPartTimeSheets(periodIds: string[]): Promise<{ notPlaced: number }> {
  const one = periodIds.length === 1;
  const response = await apiFetch(
    one
      ? `${API_BASE_URL}/api/v1/timesheets/submitted/${encodeURIComponent(periodIds[0])}/workbook`
      : `${API_BASE_URL}/api/v1/timesheets/workbooks`,
    one
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ periodIds }) },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw new Error(body.detail ?? `Download failed with status ${response.status}`);
  }
  const notPlaced = Number(response.headers.get("X-Lines-Not-Placed") ?? 0);
  await saveResponse(response, one ? "Part Time Sheet.xlsx" : "Part Time Sheets.zip");
  return { notPlaced };
}

/** Tick the "Submitted to HR" task of each of these approved sheets; how many were ticked now. */
export async function markSubmittedToHr(periodIds: string[]): Promise<{ marked: number }> {
  return request<{ marked: number }>("/timesheets/submitted-to-hr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ periodIds }),
  });
}

/**
 * The name a download was given: the UTF-8 one where the server sent it, so a name with an
 * accent is not saved with underscores in it.
 */
export function downloadName(disposition: string, fallbackName: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // A malformed one falls through to the plain name.
    }
  }
  return /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
}

/** Hand a downloaded response to the browser under the name the server gave it. */
async function saveResponse(response: Response, fallbackName: string): Promise<void> {
  const filename = downloadName(response.headers.get("content-disposition") ?? "", fallbackName);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/*
 * Teachers' documents are reached with the application's own sign-in: the server knows who
 * is asking from the session, and keeps them to its narrower allowlist. Only a sync needs
 * more — Google's permission to write the Drive folders — asked for at the moment of it.
 */
export async function getTeacherDocuments(teacherId: string): Promise<TeacherDocumentFolder | null> { return (await request<{ folder: TeacherDocumentFolder | null }>(`/teacher-documents/teachers/${teacherId}`)).folder; }
export async function listTeacherDocumentIssues(): Promise<TeacherDocumentIssue[]> { return (await request<{ items: TeacherDocumentIssue[] }>("/teacher-documents/issues")).items; }
export function syncTeacherDocuments(driveAccessToken: string): Promise<TeacherDocumentSyncResult> { return request<TeacherDocumentSyncResult>("/teacher-documents/sync", { method: "POST", headers: { "X-Google-Drive-Access-Token": driveAccessToken } }); }
export async function downloadTeacherDocuments(teacherId: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/teacher-documents/teachers/${teacherId}/download`);
  if (!response.ok) { const body = await response.json().catch(() => ({})) as { detail?: string }; throw new Error(body.detail ?? `Download failed with status ${response.status}`); }
  const filename = /filename="?([^";]+)"?/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "teacher-documents.zip";
  const url = URL.createObjectURL(await response.blob()); const link = document.createElement("a"); link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url);
}

async function emptyRequest(path: string, init: RequestInit): Promise<void> { const response = await apiFetch(`${API_BASE_URL}/api/v1${path}`, init); if (!response.ok) { const body = await response.json().catch(() => ({})) as { detail?: string }; throw new Error(body.detail ?? `Request failed with status ${response.status}`); } }
