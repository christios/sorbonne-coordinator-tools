/**
 * A semester plan's versions (18 Dec 2026): the plan and its Groups & CRNs kept together at one
 * moment, viewed on the calendar read-only and exported. Nothing is ever put back from one.
 *
 * Named ones are saved by whoever plans ("Sent to the TT team, 18 Dec") and kept until whoever saved
 * them, or a platform administrator, deletes them. Automatic ones are kept by the server before the
 * day's first change to the plan or its Groups & CRNs, and before a big change (a set, group or
 * course deleted, classes taken off the plan, the semester's settings saved); they go after 30 days.
 */

import { apiFetch } from "@/services/http";
import type { Plan } from "@/services/semesterPlans";
import type { CohortCatalogue } from "@/services/studentDatabase";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";
const BASE = `${API_BASE_URL}/api/v1/plans`;

export type PlanVersion = {
  id: string;
  kind: "named" | "automatic";
  /** A named one's name; "" for an automatic one. */
  name: string;
  /** Why an automatic one was kept, before a big change: "Before set TD of FYS was deleted". "" for the day's. */
  why: string;
  /** The day's own: the Abu Dhabi day, "2026-12-18", whose first change it was kept before. */
  day: string;
  createdAt: string;
  /** Who saved it, or whose big change it was kept before; "" for the day's. */
  createdBy: string;
  /** The classes on its calendar, holidays left out; null until the server has counted them. */
  placed: number | null;
  /** When an automatic one goes by itself; "" for a named one. */
  expiresAt: string;
  /** Whether the person looking may delete it: a named one they saved, or any named one for an administrator. */
  canDelete: boolean;
};

/** A version as the calendar reads a plan, with what it is and its Groups & CRNs as the cards read them. */
export type PlanVersionView = Plan & { version: PlanVersion; catalogues: CohortCatalogue[] };

async function answer<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = "That could not be done. Try again in a moment.";
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    } catch {
      // the default sentence stands
    }
    throw new Error(detail);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

const versionsOf = (termCode: string) => `${BASE}/${encodeURIComponent(termCode)}/versions`;

export async function fetchPlanVersions(termCode: string): Promise<PlanVersion[]> {
  return (await answer<{ versions: PlanVersion[] }>(await apiFetch(versionsOf(termCode)))).versions;
}

export async function savePlanVersion(termCode: string, name: string): Promise<PlanVersion> {
  return answer(
    await apiFetch(versionsOf(termCode), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }),
  );
}

export async function fetchPlanVersion(termCode: string, versionId: string): Promise<PlanVersionView> {
  return answer(await apiFetch(`${versionsOf(termCode)}/${encodeURIComponent(versionId)}`));
}

export async function deletePlanVersion(termCode: string, versionId: string): Promise<void> {
  return answer(await apiFetch(`${versionsOf(termCode)}/${encodeURIComponent(versionId)}`, { method: "DELETE" }));
}

/** The department's own clock: a day's version is the Abu Dhabi day's. */
const ZONE = "Asia/Dubai";

function parts(iso: string): Record<string, string> | null {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return null;
  const found = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: ZONE,
  }).formatToParts(when);
  return Object.fromEntries(found.map((part) => [part.type, part.value]));
}

/** "18 Dec 10:44"; with its year when it isn't this year's, "18 Dec 2025 10:44". */
export function versionWhen(iso: string, now: Date = new Date()): string {
  const at = parts(iso);
  if (!at) return "";
  const thisYear = parts(now.toISOString())?.year;
  return `${at.day} ${at.month}${at.year === thisYear ? "" : ` ${at.year}`} ${at.hour}:${at.minute}`;
}

/** "18 Dec", a day's version's day. */
export function dayWords(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return `${date} ${new Date(Date.UTC(year, month - 1, date)).toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`;
}

/** What a version is called in the list: its name, or why it was kept. */
export function versionTitle(version: PlanVersion): string {
  if (version.kind === "named") return version.name;
  if (version.why) return version.why;
  return `Start of ${dayWords(version.day)}, before the day's first change`;
}

/**
 * The version as the banner over the calendar names it: “Sent to the TT team, 18 Dec” for a named
 * one; "the version kept before set TD of FYS was deleted" for an automatic one.
 */
export function versionWords(version: PlanVersion): string {
  if (version.kind === "named") return `version “${version.name}”`;
  if (version.why) return `the version kept ${version.why.charAt(0).toLowerCase()}${version.why.slice(1)}`;
  return `the version kept before the first change of ${dayWords(version.day)}`;
}
