import { apiFetch } from "@/services/http";
import type { AppId } from "@/routes/apps";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

/**
 * What somebody may do inside one app. An app they were not given is one they cannot open.
 * Students and Timetables also has a Head of Department and a Head of Programme (9 Dec 2026),
 * each seeing the pages Settings → Roles gives the role.
 */
export type AppRole = "admin" | "member" | "hod" | "hop";
export type AppAccess = Partial<Record<AppId, AppRole>>;

export type CoordinatorAccount = {
  email: string;
  /** What to call them: the name an administrator set, else Google's, else the address. */
  name: string;
  /** Only the name an administrator set, so the field can be edited without Google's in it. */
  displayName: string;
  isAdmin: boolean;
  isActive: boolean;
  invitedBy: string;
  createdAt: string;
  lastSeenAt: string | null;
  /** Which apps they may open, and what they may do in each. */
  apps?: AppAccess;
};

/** An owner is admitted by the environment; only their name can be set here. */
export type Owner = { email: string; name: string; apps?: AppAccess };

/** Invited accounts, plus the owners the deployment's environment lets in. */
export type StaffList = {
  accounts: CoordinatorAccount[];
  owners: Owner[];
  /** Every app the platform has, in the order Settings should offer them. */
  apps?: AppId[];
};

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) return body.detail;
  } catch {
    // fall through to the generic message
  }
  return "That change could not be saved. Try again in a moment.";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) throw new Error(await readError(response));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function fetchStaffList(): Promise<StaffList> {
  return request<StaffList>("/api/v1/users");
}

export function inviteCoordinator(input: { email: string; isAdmin: boolean; apps: AppAccess }): Promise<CoordinatorAccount> {
  return request<CoordinatorAccount>("/api/v1/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function updateCoordinator(
  email: string,
  patch: { isAdmin?: boolean; isActive?: boolean; displayName?: string; apps?: AppAccess },
): Promise<CoordinatorAccount> {
  return request<CoordinatorAccount>(`/api/v1/users/${encodeURIComponent(email)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export function removeCoordinator(email: string): Promise<void> {
  return request<void>(`/api/v1/users/${encodeURIComponent(email)}`, { method: "DELETE" });
}

/**
 * A token a coordinator makes for a script: their identity, in a string a program can
 * send. The token itself comes back once, from the request that made it, and the list
 * afterwards knows only its first characters.
 */
export type ApiToken = {
  id: string;
  name: string;
  prefix: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string;
  revokedAt: string;
  /** Reads what its maker can read and changes nothing: anything but a GET is refused. */
  readOnly: boolean;
};

export async function fetchApiTokens(): Promise<ApiToken[]> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/auth/tokens`);
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { tokens: ApiToken[] }).tokens;
}

export async function createApiToken(input: {
  name: string;
  days: number;
  readOnly: boolean;
}): Promise<{ token: string; record: ApiToken }> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/auth/tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { token: string; record: ApiToken };
}

/**
 * Claude, connected to read as somebody. Claude holds and renews the key itself, so the
 * list is all there is to see of it: whose, since when, last used, and the way to end it.
 */
export type ClaudeConnection = {
  id: string;
  clientName: string;
  email: string;
  createdAt: string;
  lastUsedAt: string;
  revokedAt: string;
  /** When it lapses unless Claude renews it first, which it does while it is in use. */
  expiresAt: string;
};

export async function fetchClaudeConnections(): Promise<{ connectorUrl: string; connections: ClaudeConnection[] }> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/auth/connections`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { connectorUrl: string; connections: ClaudeConnection[] };
}

export async function disconnectClaude(connectionId: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/auth/connections/${encodeURIComponent(connectionId)}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function revokeApiToken(tokenId: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/v1/auth/tokens/${encodeURIComponent(tokenId)}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(await readError(response));
}
