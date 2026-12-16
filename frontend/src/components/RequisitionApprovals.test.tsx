import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RequisitionApprovals } from "@/components/RequisitionApprovals";
import * as departmentRoles from "@/services/departmentRoles";
import { semesterApprovals } from "@/services/requisitionApproval";
import * as requisitionDrafts from "@/services/requisitionDrafts";
import * as semesterPlans from "@/services/semesterPlans";
import * as teachers from "@/services/teachers";
import type { TeacherRequisition } from "@/services/teachers";
import { StaffContext } from "@/components/useStaffUser";

// Plain functions, not vi.fn: restoring the spies between tests would empty a vi.fn.
vi.mock("@/services/portalLists", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/portalLists")>()),
  fetchTermLinks: async () => ({}),
}));

const S1 = { termCode: "262710", semesterId: "plan:262710", name: "Semester 1 2026-27", weekOne: "2026-08-31", weeks: 15, sections: 0, series: 0 };
const S2 = { termCode: "262720", semesterId: "plan:262720", name: "Semester 2 2026-27", weekOne: "2027-01-25", weeks: 15, sections: 0, series: 0 };
const TEACHERS = [
  { id: "pt-jane", fullName: "Jane Doe", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
  { id: "pt-sam", fullName: "Sam Lee", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
  { id: "pt-old", fullName: "Old Timer", folderId: null, email: "", phone: "", notes: "", archivedAt: "2026-10-01T00:00:00Z", createdAt: "", updatedAt: "" },
];

function requisition(id: string, teacherId: string, approvedAt = "", contract: [string, string] = ["2027-01-25", "2027-05-31"]): TeacherRequisition {
  return {
    id,
    teacherId,
    label: "Semester 2",
    academicYear: "2026-2027",
    revision: 1,
    createdAt: "2026-12-16T00:00:00Z",
    updatedAt: "2026-12-16T00:00:00Z",
    approvedAt,
    approvedBy: approvedAt ? "hod@sorbonne.ae" : "",
    approvalLapsedAt: "",
    content: {
      department: "Department of Sciences and Engineering",
      program: "Foundation year in Sciences",
      jobTitle: "Part Time Lecturer",
      classType: "TD",
      employeeType: "PT",
      contractFrom: contract[0],
      contractTo: contract[1],
      courses: [{ id: "c1", crn: "24001", courseCode: "MATH-001", subjectCode: "MATH", courseNumber: "001", level: "Foundation Year", title: "Pre-Calculus 1 G.2-TD", hours: "50", classType: "TD" }],
      admin: [],
    },
  };
}

const EVERY = [
  requisition("req-jane", "pt-jane"),
  requisition("req-sam", "pt-sam", "2026-12-14T08:00:00Z"),
  requisition("req-old", "pt-old"),
  requisition("req-autumn", "pt-jane", "", ["2026-08-31", "2026-12-31"]),
];

function setUp({ hod = false, linkedSemester = "" } = {}) {
  vi.spyOn(semesterPlans, "fetchPlans").mockResolvedValue([S1, S2]);
  vi.spyOn(teachers, "listTeachers").mockResolvedValue(TEACHERS);
  vi.spyOn(teachers, "listEveryRequisition").mockResolvedValue({ items: EVERY, canApprove: hod });
  vi.spyOn(departmentRoles, "fetchHeadOfDepartment").mockResolvedValue({ activeTeacherId: "", fullName: "", email: "", updatedAt: "", updatedBy: "", updatedByName: "" });
  const closed = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StaffContext.Provider value={{ email: hod ? "hod@sorbonne.ae" : "coordinator@sorbonne.ae", name: "", isAdmin: !hod, apps: { database: hod ? "hod" : "admin" } }}>
        <RequisitionApprovals className="" linkedSemester={linkedSemester} onLinkClosed={closed} />
      </StaffContext.Provider>
    </QueryClientProvider>,
  );
  return { closed };
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("semesterApprovals", () => {
  it("lists a semester's saved requisitions, waiting ones first, without archived teachers'", () => {
    const listed = semesterApprovals(EVERY, TEACHERS, [S1, S2], "plan:262720");
    expect(listed.map((entry) => [entry.teacher, entry.waiting, entry.hours])).toEqual([
      ["Jane Doe", true, 50],
      ["Sam Lee", false, 50],
    ]);
  });
});

describe("Approvals", () => {
  it("opens from the HoD's link on the semester's requisitions waiting for approval, and gives the address back on close", async () => {
    const { closed } = setUp({ hod: true, linkedSemester: "plan:262720" });
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    await within(dialog).findByText("Jane Doe");
    expect(within(dialog).getByRole("tab", { name: "Waiting for approval (1)" }).getAttribute("aria-selected")).toBe("true");
    // Sam's is approved, so it waits for nobody; All shows it.
    expect(within(dialog).queryByText("Sam Lee")).toBeNull();
    fireEvent.click(within(dialog).getByRole("tab", { name: "All (2)" }));
    expect(within(dialog).getByText("Sam Lee")).toBeTruthy();
    // The Head of Department is not offered the link meant for them.
    expect(within(dialog).queryByRole("button", { name: /Copy link for the HoD/ })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(closed).toHaveBeenCalled();
  });

  it("lets the Head of Department approve every waiting requisition at once", async () => {
    const approve = vi.spyOn(teachers, "setRequisitionApproval").mockResolvedValue(EVERY[0]);
    setUp({ hod: true, linkedSemester: "plan:262720" });
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    await within(dialog).findByText("Jane Doe");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve all waiting (1)" }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith("req-jane", true));
    expect(await within(dialog).findByText("Approved 1 requisition.")).toBeTruthy();
  });

  it("shows a coordinator where each stands, with no approving and the link to send", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
    setUp();
    fireEvent.click(await screen.findByRole("button", { name: /Approvals/ }));
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    fireEvent.click(await within(dialog).findByRole("tab", { name: "All (2)" }));
    expect(within(dialog).getByText("Not approved")).toBeTruthy();
    expect(within(dialog).getByText(/HoD approved/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /Approve all waiting/ })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: /Copy link for the HoD/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toMatch(/#\/database\/part-time-teachers\/approve:plan:262720$/);
    expect(await within(dialog).findByText("Link copied")).toBeTruthy();
  });

  it("shows the link to copy by hand where the browser refuses the clipboard", async () => {
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) }, configurable: true });
    setUp({ linkedSemester: "plan:262720" });
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    await within(dialog).findByText("Jane Doe");
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy link for the HoD/ }));
    const field = (await within(dialog).findByRole("textbox", { name: "Link for the HoD" })) as HTMLInputElement;
    expect(field.value).toMatch(/#\/database\/part-time-teachers\/approve:plan:262720$/);
  });

  it("badges a requisition whose sections changed in Groups & CRNs since it was filed, and counts it on the button (16 Dec 2026)", async () => {
    vi.spyOn(requisitionDrafts, "planningChanges").mockReturnValue(new Map([["pt-sam", ["PHYS-213 TD (24122): 15h → 20h"]]]));
    setUp({ hod: true });
    const button = await screen.findByRole("button", { name: /Approvals/ });
    await waitFor(() => expect(button.querySelector("[data-changed]")?.textContent).toBe("1 changed"));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    fireEvent.click(await within(dialog).findByRole("tab", { name: "All (2)" }));
    const sam = within(dialog).getByText("Sam Lee").closest("li") as HTMLElement;
    expect(within(sam).getByText("Groups & CRNs changed")).toBeTruthy();
    expect(sam.textContent).toContain("Since it was filed: PHYS-213 TD (24122): 15h → 20h. Update it from Export requisitions.");
    const jane = within(dialog).getByText("Jane Doe").closest("li") as HTMLElement;
    expect(within(jane).queryByText("Groups & CRNs changed")).toBeNull();
  });

  it("opens a requisition to its course lines", async () => {
    setUp({ linkedSemester: "plan:262720" });
    const dialog = await screen.findByRole("dialog", { name: "Approvals" });
    await within(dialog).findByText("Jane Doe");
    fireEvent.click(within(dialog).getByRole("button", { name: "Show the course lines" }));
    expect(within(dialog).getByRole("table")).toBeTruthy();
    expect(within(dialog).getByText("Pre-Calculus 1 G.2-TD")).toBeTruthy();
  });
});
