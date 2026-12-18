import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PlanVersionsDialog, VersionBanner } from "@/components/PlanVersions";
import * as planVersions from "@/services/planVersions";
import type { PlanVersion } from "@/services/planVersions";

const SAVED: PlanVersion = {
  id: "v-sent",
  kind: "named",
  name: "Sent to the TT team, 18 Dec",
  why: "",
  day: "",
  createdAt: "2026-12-18T06:44:00+00:00",
  createdBy: "Christian Khairallah",
  placed: 664,
  expiresAt: "",
  canDelete: true,
};
const THEIRS: PlanVersion = { ...SAVED, id: "v-lama", name: "Lama's draft", createdBy: "Lama Kassem", canDelete: false };
const BEFORE: PlanVersion = {
  ...SAVED,
  id: "v-before",
  kind: "automatic",
  name: "",
  why: "Before set TD of FYS was deleted",
  createdBy: "Lama Kassem",
  placed: 1,
  expiresAt: "2027-01-17T06:44:00+00:00",
  canDelete: false,
};
const DAY: PlanVersion = { ...BEFORE, id: "v-day", why: "", day: "2026-12-18", createdBy: "", placed: 640 };

function shown(props: Partial<Parameters<typeof PlanVersionsDialog>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onView = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <PlanVersionsDialog open termCode="262720" semester="Semester 2 2026-27" viewing="" onView={onView} onClose={() => {}} {...props} />
    </QueryClientProvider>,
  );
  return { onView };
}

describe("the Semester plan's versions (18 Dec 2026)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(planVersions, "fetchPlanVersions").mockResolvedValue([SAVED, THEIRS, BEFORE, DAY]);
  });

  it("lists the saved ones, then those kept automatically, each with when, who and how many classes", async () => {
    shown();
    const saved = await screen.findByRole("region", { name: "Saved versions" });
    expect(within(saved).getByText("Sent to the TT team, 18 Dec")).toBeTruthy();
    expect(within(saved).getByText("18 Dec 10:44 · by Christian Khairallah · 664 classes on the calendar")).toBeTruthy();
    const automatic = screen.getByRole("region", { name: "Versions kept automatically" });
    expect(within(automatic).getByText("Before set TD of FYS was deleted")).toBeTruthy();
    expect(within(automatic).getByText("18 Dec 10:44 · by Lama Kassem · 1 class on the calendar · kept until 17 Jan 2027")).toBeTruthy();
    expect(within(automatic).getByText("Start of 18 Dec, before the day's first change")).toBeTruthy();
  });

  it("offers to delete only the named ones the person may delete, and never an automatic one", async () => {
    shown();
    await screen.findByText("Sent to the TT team, 18 Dec");
    expect(screen.getByRole("button", { name: "Delete Sent to the TT team, 18 Dec" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete Lama's draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete Before set TD/ })).toBeNull();
  });

  it("deletes one after asking", async () => {
    const deleted = vi.spyOn(planVersions, "deletePlanVersion").mockResolvedValue(undefined);
    shown();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Sent to the TT team, 18 Dec" }));
    expect(screen.getByText("Delete this version?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted).toHaveBeenCalledWith("262720", "v-sent"));
  });

  it("saves one under the name typed, and only once there is a name", async () => {
    const saved = vi.spyOn(planVersions, "savePlanVersion").mockResolvedValue(SAVED);
    shown();
    const button = await screen.findByRole("button", { name: /Save version/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name of the version"), { target: { value: "Sent to the TT team, 18 Dec" } });
    fireEvent.click(button);
    await waitFor(() => expect(saved).toHaveBeenCalledWith("262720", "Sent to the TT team, 18 Dec"));
  });

  it("puts a version on the calendar, and says which one is there", async () => {
    const { onView } = shown({ viewing: "v-before" });
    fireEvent.click(await screen.findByRole("button", { name: "View Sent to the TT team, 18 Dec" }));
    expect(onView).toHaveBeenCalledWith("v-sent");
    const there = screen.getByRole("button", { name: "View Before set TD of FYS was deleted" }) as HTMLButtonElement;
    expect(there.disabled).toBe(true);
    expect(there.textContent).toContain("On the calendar");
  });

  it("says a version over the calendar, read-only, with the way back and its workbook", () => {
    const onBack = vi.fn();
    const onWorkbook = vi.fn();
    render(<VersionBanner version={SAVED} onBack={onBack} onWorkbook={onWorkbook} />);
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("Viewing version “Sent to the TT team, 18 Dec”, 18 Dec 10:44, by Christian Khairallah. Read-only.");
    fireEvent.click(screen.getByRole("button", { name: /Back to the live plan/ }));
    expect(onBack).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Timetabling workbook/ }));
    expect(onWorkbook).toHaveBeenCalled();
  });
});
