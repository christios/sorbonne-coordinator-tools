import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StaffSettings } from "@/components/StaffSettings";
import { StaffContext } from "@/components/useStaffUser";
import * as lists from "@/services/portalLists";
import * as rolePages from "@/services/rolePages";
import * as directory from "@/services/staffDirectory";

const ADMIN = { email: "coordinator@sorbonne.ae", name: "Coordinator", isAdmin: true };
const COLLEAGUE: directory.CoordinatorAccount = {
  email: "colleague@sorbonne.ae",
  name: "Dr Colleague",
  displayName: "",
  isAdmin: false,
  isActive: true,
  invitedBy: ADMIN.email,
  createdAt: "2026-08-01T09:00:00+00:00",
  lastSeenAt: "2026-08-20T09:00:00+00:00",
};

function renderSettings(user: typeof ADMIN & { apps?: Record<string, string> } = ADMIN) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <StaffContext.Provider value={user}>
        <StaffSettings />
      </StaffContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.history.replaceState(null, "", "#/settings");
  vi.spyOn(lists, "fetchChecks").mockResolvedValue([]);
  vi.spyOn(directory, "fetchStaffList").mockResolvedValue({
    accounts: [COLLEAGUE],
    owners: [{ email: ADMIN.email, name: ADMIN.email }],
  });
});

afterEach(() => vi.restoreAllMocks());

describe("StaffSettings", () => {
  it("shows who has been invited and who the environment always lets in", async () => {
    renderSettings();

    expect(await screen.findByText("Dr Colleague")).toBeTruthy();
    expect(screen.getByText(/last signed in/)).toBeTruthy();
    expect(screen.getByText("Owners")).toBeTruthy();
    expect(screen.getByText(ADMIN.email)).toBeTruthy();
  });

  it("invites a colleague by e-mail, as an administrator when asked", async () => {
    const invite = vi.spyOn(directory, "inviteCoordinator").mockResolvedValue({
      ...COLLEAGUE,
      email: "new@sorbonne.ae",
      isAdmin: true,
    });
    renderSettings();

    fireEvent.change(await screen.findByLabelText(/Invite a colleague/), {
      target: { value: "new@sorbonne.ae" },
    });
    fireEvent.click(screen.getByLabelText("Administrator"));
    fireEvent.click(screen.getByRole("button", { name: /Invite/ }));

    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({ email: "new@sorbonne.ae", isAdmin: true, apps: {} }),
    );
  });

  it("promotes and suspends an account", async () => {
    const update = vi.spyOn(directory, "updateCoordinator").mockResolvedValue(COLLEAGUE);
    renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Make admin/ }));
    fireEvent.click(screen.getByRole("button", { name: "Suspend" }));

    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenNthCalledWith(1, COLLEAGUE.email, { isAdmin: true });
    expect(update).toHaveBeenNthCalledWith(2, COLLEAGUE.email, { isActive: false });
  });

  it("asks before removing somebody's access", async () => {
    const remove = vi.spyOn(directory, "removeCoordinator").mockResolvedValue();
    renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: `Remove ${COLLEAGUE.email}` }));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(COLLEAGUE.email));
  });

  it("says plainly when the server refuses a change", async () => {
    vi.spyOn(directory, "updateCoordinator").mockRejectedValue(
      new Error("You cannot change your own access here."),
    );
    renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Make admin/ }));

    expect((await screen.findByRole("alert")).textContent).toContain("You cannot change your own access here.");
  });

  it("offers anybody but a platform administrator only their own two pages, an app's administrator too (17 Dec 2026)", async () => {
    window.history.replaceState(null, "", "#/settings");
    renderSettings({ ...ADMIN, isAdmin: false, apps: { database: "admin", syllabus: "admin" } });

    expect(await screen.findByRole("button", { name: /This browser/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Claude/ })).toBeTruthy();
    for (const name of [/Users/, /Roles/, /API tokens/, /Checks/, /Programmes/, /Exemption reasons/, /Department/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(lists.fetchChecks).not.toHaveBeenCalled();
    expect(directory.fetchStaffList).not.toHaveBeenCalled();
  });

  it("says a page is a platform administrator's to somebody else sent a link to it, and opens nothing of it", async () => {
    window.history.replaceState(null, "", "#/settings/users");
    renderSettings({ ...ADMIN, isAdmin: false });

    expect((await screen.findByRole("status")).textContent).toContain("Users is a platform administrator's to see and change");
    expect(directory.fetchStaffList).not.toHaveBeenCalled();
    // So is a link to the programmes, which everybody could read before.
    window.history.replaceState(null, "", "#/settings/programmes");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect((await screen.findByRole("status")).textContent).toContain("Programmes is a platform administrator's");
  });
});

/*
 * The menu used to offer one entry, Users, and the other two pages were tabs inside it —
 * so the menu hid two pages behind the first one's name. Each has its own entry and its
 * own address now, and the page opens on whichever was asked for.
 */
describe("which page of Settings is open", () => {
  it("is the one the address names", async () => {
    window.history.replaceState(null, "", "#/settings/checks");
    renderSettings();

    await waitFor(() => expect(lists.fetchChecks).toHaveBeenCalled());
    expect(directory.fetchStaffList).not.toHaveBeenCalled();
  });

  it("offers an administrator all three, and writes the choice into the address", async () => {
    renderSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Checks/ }));

    expect(window.location.hash).toBe("#/settings/checks");
    expect(screen.getByRole("button", { name: /Users/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /API tokens/ })).toBeTruthy();
  });
});


describe("naming a colleague", () => {
  it("sends the name an administrator typed, and nothing else", async () => {
    const update = vi.spyOn(directory, "updateCoordinator").mockResolvedValue({
      ...COLLEAGUE,
      name: "Patricia Duval",
      displayName: "Patricia Duval",
    });
    renderSettings();
    await screen.findByText("Dr Colleague");

    // Two rows offer a name now — the colleague's and the owner's.
    fireEvent.click(screen.getAllByRole("button", { name: /Name/ })[0]);
    fireEvent.change(await screen.findByLabelText(`Name for ${COLLEAGUE.email}`), {
      target: { value: "Patricia Duval" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).toEqual({ displayName: "Patricia Duval" });
  });
});


describe("naming an owner", () => {
  it("offers a name for somebody the environment admits", async () => {
    const update = vi.spyOn(directory, "updateCoordinator").mockResolvedValue({
      ...COLLEAGUE,
      email: ADMIN.email,
      name: "Christian Cayralat",
      displayName: "Christian Cayralat",
    });
    renderSettings();
    await screen.findByText("Owners");

    // The owner's row is the last one that offers a name.
    const nameButtons = screen.getAllByRole("button", { name: /Name/ });
    fireEvent.click(nameButtons[nameButtons.length - 1]);
    fireEvent.change(await screen.findByLabelText(`Name for ${ADMIN.email}`), {
      target: { value: "Christian Cayralat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][0]).toBe(ADMIN.email);
    expect(update.mock.calls[0][1]).toEqual({ displayName: "Christian Cayralat" });
  });

  it("does not offer to suspend or remove an owner", async () => {
    renderSettings();
    await screen.findByText("Owners");

    // Their access comes from the environment; offering the controls would imply otherwise.
    expect(screen.queryByRole("button", { name: `Remove ${ADMIN.email}` })).toBeNull();
  });
});

describe("tokens for scripts", () => {
  const TOKEN: directory.ApiToken = {
    id: "t1",
    name: "Dashboard",
    prefix: "scen_abcdefg",
    email: ADMIN.email,
    createdAt: "2026-11-10T09:00:00+00:00",
    expiresAt: "2099-01-01T00:00:00+00:00",
    lastUsedAt: "",
    revokedAt: "",
    readOnly: true,
  };

  it("makes a read-only token unless asked for one that can change things, and says which each is", async () => {
    window.history.replaceState(null, "", "#/settings/tokens");
    vi.spyOn(directory, "fetchApiTokens").mockResolvedValue([TOKEN, { ...TOKEN, id: "t2", name: "Data load", readOnly: false }]);
    const create = vi.spyOn(directory, "createApiToken").mockResolvedValue({ token: "scen_secret", record: TOKEN });
    renderSettings();

    // The list says what each can do.
    const dashboard = (await screen.findByText("Dashboard")).closest("tr") as HTMLElement;
    expect(dashboard.textContent).toContain("Read only");
    expect((screen.getByText("Data load").closest("tr") as HTMLElement).textContent).toContain("Read and change");

    // A program that only reads should not hold the means to change anything.
    expect((screen.getByLabelText("What the token can do") as HTMLSelectElement).value).toBe("read");
    fireEvent.change(screen.getByLabelText("Token name"), { target: { value: "Dashboard" } });
    fireEvent.click(screen.getByRole("button", { name: "Make a token" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: "Dashboard", days: 90, readOnly: true }));
    expect((await screen.findByText(/anyone holding it can read what you can read/)).textContent).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Token name"), { target: { value: "Data load" } });
    fireEvent.change(screen.getByLabelText("What the token can do"), { target: { value: "change" } });
    fireEvent.click(screen.getByRole("button", { name: "Make a token" }));
    await waitFor(() => expect(create).toHaveBeenLastCalledWith({ name: "Data load", days: 90, readOnly: false }));
  });
});

describe("Claude, reading as you", () => {
  const CONNECTION: directory.ClaudeConnection = {
    id: "g1",
    clientName: "Claude",
    email: "colleague@sorbonne.ae",
    createdAt: "2026-11-10T09:00:00+00:00",
    lastUsedAt: "2026-11-10T10:00:00+00:00",
    revokedAt: "",
    expiresAt: "2099-01-01T00:00:00+00:00",
  };

  it("is every coordinator's: the address to paste into Claude, and their own connection to end", async () => {
    window.history.replaceState(null, "", "#/settings/claude");
    vi.spyOn(directory, "fetchClaudeConnections").mockResolvedValue({
      connectorUrl: "https://coordinator.example/mcp",
      connections: [CONNECTION],
    });
    const disconnect = vi.spyOn(directory, "disconnectClaude").mockResolvedValue();
    renderSettings({ ...ADMIN, email: "colleague@sorbonne.ae", isAdmin: false });

    expect(await screen.findByText("https://coordinator.example/mcp")).toBeTruthy();
    expect(screen.getByText(/Add custom connector/)).toBeTruthy();
    expect(screen.getByText("Your connections")).toBeTruthy();
    // Opened from the menu by somebody who administers nothing.
    expect(screen.getByRole("button", { name: "Claude" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Disconnect/ }));
    // Asked first, since Claude stops at once.
    const asked = await screen.findByText("Disconnect Claude?");
    fireEvent.click(within(asked.closest("[role=dialog], [role=alertdialog]") as HTMLElement).getByRole("button", { name: "Disconnect" }));

    await waitFor(() => expect(disconnect).toHaveBeenCalledWith("g1"));
  });

  it("says so when Claude is not connected yet", async () => {
    window.history.replaceState(null, "", "#/settings/claude");
    vi.spyOn(directory, "fetchClaudeConnections").mockResolvedValue({ connectorUrl: "https://x/mcp", connections: [] });
    renderSettings();

    expect(await screen.findByText("Claude is not connected yet.")).toBeTruthy();
    expect(screen.getByText("Everybody's connections")).toBeTruthy();
  });
});

describe("roles in Students and Timetables (9 Dec 2026)", () => {
  it("gives a colleague the Head of Programme's role", async () => {
    const update = vi.spyOn(directory, "updateCoordinator").mockResolvedValue({ ...COLLEAGUE, apps: { database: "hop" } });
    renderSettings();

    await screen.findByText("Dr Colleague");
    // The invitation offers the roles too; the colleague's row is the last.
    const hop = screen.getAllByRole("button", { name: "HoP" });
    expect(screen.getAllByRole("button", { name: "HoD" })).toHaveLength(hop.length);
    fireEvent.click(hop[hop.length - 1]);

    await waitFor(() => expect(update).toHaveBeenCalledWith(COLLEAGUE.email, { apps: { database: "hop" } }));
  });

  it("chooses the pages each role sees, saving each tick", async () => {
    window.history.replaceState(null, "", "#/settings/roles");
    vi.spyOn(directory, "fetchStaffList").mockResolvedValue({
      accounts: [{ ...COLLEAGUE, apps: { database: "hop" } }],
      owners: [],
    });
    vi.spyOn(rolePages, "fetchRolePages").mockResolvedValue({ member: null, hod: null, hop: ["plan"] });
    const save = vi.spyOn(rolePages, "saveRolePages").mockResolvedValue({ member: null, hod: null, hop: ["course-plans", "plan"] });
    renderSettings();

    const hop = await screen.findByRole("region", { name: "Head of Programme" });
    expect(within(hop).getByText(/^1 of \d+ pages$/)).toBeTruthy();
    expect(within(hop).getByText("Dr Colleague")).toBeTruthy();
    expect((within(hop).getByRole("checkbox", { name: "HoP: Semester plan" }) as HTMLInputElement).checked).toBe(true);
    expect((within(hop).getByRole("checkbox", { name: "HoP: Hour reductions" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(hop).getByRole("checkbox", { name: "HoP: Active courses" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("hop", ["course-plans", "plan"]));
    // A Head of Department sees every page until told otherwise.
    const hod = screen.getByRole("region", { name: "Head of Department" });
    expect((within(hod).getByRole("checkbox", { name: "Every page, the ones added later too" }) as HTMLInputElement).checked).toBe(true);
  });

  it("is an administrator's alone", async () => {
    window.history.replaceState(null, "", "#/settings/roles");
    renderSettings({ ...ADMIN, isAdmin: false });

    await screen.findByText("Settings");
    expect(screen.queryByRole("button", { name: /Roles/ })).toBeNull();
  });
});
