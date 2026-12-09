/**
 * Which pages of Students and Timetables each role sees (9 Dec 2026): a member, a Head of
 * Department, a Head of Programme. An administrator chooses them in Settings → Roles; an admin
 * of the app sees every page. `null` is every page, the ones added later included.
 */

import { apiFetch, API_BASE_URL } from "@/services/http";

const BASE = `${API_BASE_URL}/api/v1/role-pages`;

export type PagedRole = "member" | "hod" | "hop";
export type RolePages = Record<PagedRole, string[] | null>;

/** The roles, in the order Settings lists them, and what each is. */
export const PAGED_ROLES: { role: PagedRole; name: string; short: string; about: string }[] = [
  // Called a coordinator on screen (user, 9 Dec 2026); still "member" underneath, as Settings → Users keeps it.
  { role: "member", name: "Coordinator", short: "Coordinator", about: "Everybody given Students and Timetables as a coordinator." },
  {
    role: "hod",
    name: "Head of Department",
    short: "HoD",
    about: "Also sets the full-timers' hour reductions, as an admin of the app does.",
  },
  { role: "hop", name: "Head of Programme", short: "HoP", about: "A programme's head: the semester as it is planned." },
];

async function answer<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = "That could not be saved. Try again in a moment.";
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

export async function fetchRolePages(): Promise<RolePages> {
  return (await answer<{ roles: RolePages }>(await apiFetch(BASE))).roles;
}

export async function saveRolePages(role: PagedRole, pages: string[] | null): Promise<RolePages> {
  const response = await apiFetch(`${BASE}/${role}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pages }),
  });
  return (await answer<{ roles: RolePages }>(response)).roles;
}
