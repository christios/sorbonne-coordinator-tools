import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CourseHours } from "@/components/CourseRequest";
import type { CardSet } from "@/services/courseCards";
import type { CoursePlan } from "@/services/coursePlans";
import * as database from "@/services/studentDatabase";
import { EMPTY_REQUEST, EMPTY_SECTION } from "@/services/studentDatabase";

const set = (id: string, code: string, hours = "", duration = "", weeks = ""): CardSet =>
  ({
    scope: { id: `scope-${id}`, code },
    course: { id, code: "MATH-001", name: "Pre Calculus 1", component: code, request: { ...EMPTY_REQUEST, hours, duration, weeks } },
    rows: [],
  }) as unknown as CardSet;

const PLAN = {
  courseCode: "MATH-001",
  components: {
    CM: { hours: 50, length: 1.5, issue: "", source: "sections", exceptions: [] },
    TD: { hours: 50, length: 1.5, issue: "", source: "asks", exceptions: ["TD 3 says 45 h"] },
    TP: { hours: null, length: null, issue: "", source: "", exceptions: [] },
  },
} as unknown as CoursePlan;

const form = (sets: CardSet[], onSaved = vi.fn()) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CourseHours sets={sets} plan={PLAN} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return onSaved;
};

beforeEach(() => vi.restoreAllMocks());

describe("the course's hours, set in the open (23 Nov 2026)", () => {
  it("says where the plan reads them from, and the sections with their own", () => {
    form([set("cm", "CM"), set("td", "TD", "50", "1.5")]);

    // The CM asks nothing here: its sections' 50 h, offered as the figure to type.
    expect((screen.getByRole("textbox", { name: "Hours for CM" }) as HTMLInputElement).placeholder).toBe("50");
    expect(screen.getByText(/From its sections, which agree/)).toBeTruthy();
    expect(screen.getByText("Own figure: TD 3 says 45 h")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save the hours" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves the hours and session length into what the set asks, keeping the rest of it", async () => {
    const update = vi.spyOn(database, "updateCourseRequest").mockResolvedValue(undefined);
    const saved = form([set("cm", "CM", "", "", "1-14"), set("td", "TD", "50", "1.5")]);

    fireEvent.change(screen.getByRole("textbox", { name: "Hours for CM" }), { target: { value: "50" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Session length for CM" }), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the hours" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith("cm", { ...EMPTY_REQUEST, hours: "50", duration: "1.5", weeks: "1-14" }));
    expect(update).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saved).toHaveBeenCalled());
  });
});

/** A set whose groups hold sections: each [group, CRN, hours, length, teacher]. */
const withSections = (base: CardSet, sections: [string, string, string, string, string?][]): CardSet =>
  ({
    ...base,
    rows: sections.map(([label, crn, hours, duration, teacherId = ""]) => ({
      scope: base.scope,
      group: { id: `g-${label}`, label },
      course: base.course,
      section: { ...EMPTY_SECTION, crn, hours, duration, teacherId, comments: "keep me" },
      parentCrn: "",
    })),
  }) as unknown as CardSet;

describe("each set's CRNs, in a dialog over the record (user, 30 Nov 2026)", () => {
  it("says how many CRNs say their own figures, and clears them once the course says it", async () => {
    const course = vi.spyOn(database, "updateCourseRequest").mockResolvedValue(undefined);
    const section = vi.spyOn(database, "updateSection").mockResolvedValue(undefined);
    const saved = form([withSections(set("td", "TD"), [["1", "24001", "45", "2", "t-1"], ["2", "24002", "45", "2"]])]);

    expect(screen.getByRole("button", { name: "The CRNs of TD" }).textContent).toBe("2 CRNs· 2 own");
    // Said once on the course.
    fireEvent.change(screen.getByRole("textbox", { name: "Hours for TD" }), { target: { value: "45" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Session length for TD" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the hours" }));
    await waitFor(() => expect(course).toHaveBeenCalledWith("td", { ...EMPTY_REQUEST, hours: "45", duration: "2" }));
    expect(section).not.toHaveBeenCalled();
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));

    // Then cleared on each CRN, which follows it.
    fireEvent.click(screen.getByRole("button", { name: "The CRNs of TD" }));
    const dialog = await screen.findByRole("dialog", { name: "CRNs of TD" });
    expect((within(dialog).getByRole("textbox", { name: "Hours for TD 1 · CRN 24001" }) as HTMLInputElement).value).toBe("45");
    for (const crn of ["TD 1 · CRN 24001", "TD 2 · CRN 24002"]) {
      fireEvent.change(within(dialog).getByRole("textbox", { name: `Hours for ${crn}` }), { target: { value: "" } });
      fireEvent.change(within(dialog).getByRole("textbox", { name: `Session length for ${crn}` }), { target: { value: "" } });
    }
    expect(within(dialog).getAllByText("Follows the course")).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the CRNs" }));

    await waitFor(() => expect(section).toHaveBeenCalledTimes(2));
    // Everything else the section asks is kept: its teacher, its comments.
    expect(section).toHaveBeenCalledWith("g-1", "td", expect.objectContaining({ hours: "", duration: "", teacherId: "t-1", comments: "keep me", part: 1, majorId: "" }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
  });

  it("shows the course's figure where a CRN says none, and gives one its own hours", async () => {
    const section = vi.spyOn(database, "updateSection").mockResolvedValue(undefined);
    form([withSections(set("td", "TD", "45", "2"), [["1", "24001", "", ""], ["3", "24003", "", ""]])]);

    expect(screen.getByRole("button", { name: "The CRNs of TD" }).textContent).toBe("2 CRNs");
    fireEvent.click(screen.getByRole("button", { name: "The CRNs of TD" }));
    const dialog = await screen.findByRole("dialog", { name: "CRNs of TD" });
    const hours = within(dialog).getByRole("textbox", { name: "Hours for TD 3 · CRN 24003" }) as HTMLInputElement;
    expect(hours.placeholder).toBe("45");
    fireEvent.change(hours, { target: { value: "40" } });
    expect(within(dialog).getByText("Its own figure")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save the CRNs" }));

    await waitFor(() => expect(section).toHaveBeenCalledTimes(1));
    expect(section).toHaveBeenCalledWith("g-3", "td", expect.objectContaining({ hours: "40", duration: "" }));
  });
});
