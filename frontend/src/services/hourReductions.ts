/**
 * Hour reductions ("décharges"): the teaching a full-timer is let off, year by year.
 *
 * A full-timer owes 192 hours a year. Research through SAFIR buys some back — the teacher
 * declares it, the Head of Department checks it with SAFIR — and so do the department's own
 * responsibilities, which the Head of Department sets. A full-timer goes through theirs as
 * the first step of the timetable preferences request; the Head of Department sees every
 * full-timer's on a page of their own.
 *
 * The server works the hours out from the rules; `hoursOf` does the same here so a figure
 * typed shows its hours at once, before anything is saved.
 */

import { apiFetch, API_BASE_URL } from "@/services/http";

const BASE = `${API_BASE_URL}/api/v1/hour-reductions`;

export type ReductionGroup = "safir" | "department";
/** What a kind counts: students, hours, a yes, which committees, or one option from a list. */
export type ReductionUnit = "students" | "hours" | "yes" | "committees" | "choice";
/**
 * Not set; the teacher's word not yet checked; checked with SAFIR; the Head of Department's
 * own. A kind set to nothing — "0 students", "No", "None" — is "set": somebody said so, which
 * is not the same as nobody having said anything.
 */
export type ReductionState = "" | "declared" | "validated" | "set";

export type ReductionOption = { key: string; label: string; hours: number };

export type ReductionRule = {
  kind: string;
  group: ReductionGroup;
  label: string;
  unit: ReductionUnit;
  /** The rule in words, written from its figures. */
  rule: string;
  per: number | null;
  cap: number | null;
  /** IRG: what the project's three years share. */
  threeYears?: number;
  options?: ReductionOption[];
};

export type ReductionItem = ReductionRule & {
  amount: number;
  /** Which committees ("budget,ethics"), or which option. */
  detail: string;
  hours: number;
  /** Taken off the teaching owed: the department's, and research ones once validated with SAFIR (16 Dec 2026). */
  counted?: boolean;
  state: ReductionState;
  updatedAt: string;
  updatedBy: string;
  validatedAt: string;
  /** IRG: what this year may still take of the project's hours. */
  available?: number;
};

/** One teacher's year. */
export type ReductionSheet = {
  year: string;
  /** What the teacher owes before reductions: their own, where it was set, else the rules'. */
  service: number;
  /** The rules' yearly service, which everybody owes unless given their own. */
  serviceDefault: number;
  /** Whether the Head of Department gave this teacher a service of their own this year. */
  ownService: boolean;
  items: ReductionItem[];
  /** The reductions taken off: the department's, and research ones validated with SAFIR. */
  total: number;
  /** Research reductions declared and still to validate with SAFIR: not taken off until they are. */
  pending?: number;
  /** What is left to teach: never below nothing. */
  owed: number;
  declaredAt: string;
  declaredBy: string;
  note: string;
};

export type ReductionYear = {
  year: string;
  service: number;
  rules: ReductionRule[];
  teachers: (ReductionSheet & { teacherId: string; name: string; fullTime: boolean; head: boolean })[];
  /** The teachers' reductions: the Head of Department named in Settings, or an administrator. */
  canChange: boolean;
  /** The rules they are worked out from (192 h, rates, caps): an administrator alone. */
  canChangeRules?: boolean;
};

/**
 * What a kind is given: how many, which, and — the Head of Department's — whether SAFIR
 * confirmed it. From the Head of Department a zero is kept as a zero; `amount: null` with
 * nothing chosen puts the kind back to not set.
 */
export type ReductionInput = { amount?: number | null; detail?: string | string[]; validated?: boolean };

export type ReductionRules = { service: number; rules: ReductionRule[] };

/** "2026–2027", as a page says a year. */
export const yearWords = (year: string) => year.replace("-", "–");

/**
 * A number of hours as it was typed: 192, 2.5, 2.25 — never rounded to one decimal, and with
 * the float's dust taken off a sum (0.1 + 0.2 reads 0.3). Reductions take any decimal (9 Dec 2026).
 */
export function hourFigure(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/**
 * Whether a reduction is taken off the teaching owed (user, 16 Dec 2026: "only once validated"):
 * the department's own always; a research one once validated with SAFIR, not while declared.
 */
export function countsNow(item: { group: ReductionGroup; state: ReductionState }): boolean {
  return item.group !== "safir" || item.state === "validated";
}

/** The hours a kind gives for what it is given, as the server works them out. */
export function hoursOf(rule: ReductionRule, amount: number, detail: string): number {
  const cap = rule.cap ?? Number.POSITIVE_INFINITY;
  switch (rule.unit) {
    case "students":
      return Math.min(cap, amount * (rule.per ?? 0));
    case "hours":
      return Math.min(cap, amount);
    case "yes":
      return amount ? (rule.per ?? 0) : 0;
    case "committees":
      return (rule.per ?? 0) * detail.split(",").filter(Boolean).length;
    default:
      return rule.options?.find((option) => option.key === detail)?.hours ?? 0;
  }
}

/** What a kind holds, in a few words: "3 students", "Budget, Ethics", "Foundation Year". */
export function heldWords(item: Pick<ReductionItem, "unit" | "amount" | "detail" | "options">): string {
  if (item.unit === "students") return item.amount ? `${item.amount} student${item.amount === 1 ? "" : "s"}` : "";
  if (item.unit === "hours") return item.amount ? `${item.amount} h` : "";
  if (item.unit === "yes") return item.amount ? "Yes" : "";
  const keys = item.detail.split(",").filter(Boolean);
  return keys.map((key) => item.options?.find((option) => option.key === key)?.label ?? key).join(", ");
}

/** What a kind set to nothing reads as: "0 students", "0 h", "No", "None". */
export function noneWords(unit: ReductionUnit): string {
  if (unit === "students") return "0 students";
  if (unit === "hours") return "0 h";
  if (unit === "yes") return "No";
  return "None";
}

/** What a state reads as, beside a kind. */
export function stateWords(state: ReductionState): string {
  if (state === "declared") return "Declared, to be validated";
  if (state === "validated") return "Validated with SAFIR";
  if (state === "set") return "Set by the Head of Department";
  return "";
}

async function answer<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = "That could not be done. Try again in a moment.";
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    } catch {
      // the fallback stands
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** The year a portal term is in, with every full-timer of it. */
export async function fetchReductionYear(termCode: string): Promise<ReductionYear> {
  return answer(await apiFetch(`${BASE}?term=${encodeURIComponent(termCode)}`));
}

export async function saveDepartmentReductions(
  year: string,
  teacherId: string,
  items: Record<string, ReductionInput>,
  /** The teacher's own yearly service; null puts them back on the rules'. Left out: untouched. */
  service?: number | null,
): Promise<ReductionSheet> {
  const body = service === undefined ? { items } : { items, service };
  return answer(await apiFetch(`${BASE}/${encodeURIComponent(year)}/${encodeURIComponent(teacherId)}`, json("PUT", body)));
}

export async function fetchReductionRules(): Promise<ReductionRules> {
  return answer(await apiFetch(`${BASE}/rules`));
}

/** An administrator's figures: the service, and per kind the figures that change. */
export async function saveReductionRules(input: {
  service?: number;
  /** A headship's options as a list: a key kept keeps its teachers; one without a key is new. */
  rules: Record<string, { per?: number; cap?: number; threeYears?: number; options?: { key?: string; label: string; hours: number }[] }>;
}): Promise<ReductionRules> {
  return answer(await apiFetch(`${BASE}/rules`, json("PUT", input)));
}
