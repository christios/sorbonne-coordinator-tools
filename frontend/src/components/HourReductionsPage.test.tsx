import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HourReductionsPage } from "@/components/HourReductionsPage";
import * as reductions from "@/services/hourReductions";
import type { ReductionItem, ReductionRule, ReductionYear } from "@/services/hourReductions";

vi.mock("@/components/PortalSemesterMenu", () => ({
  usePortalSemester: () => ({ semesters: [], semester: { id: "s1", name: "Semester 1" }, setTermId: () => {}, term: "262710", settled: true }),
  PortalSemesterMenu: () => null,
}));

const RULES: ReductionRule[] = [
  { kind: "phd", group: "safir", label: "PhD students", unit: "students", per: 5, cap: 20, rule: "5 h for each PhD student, up to 20 h." },
  {
    kind: "hod", group: "department", label: "Head of department", unit: "choice", per: 0, cap: null, rule: "",
    options: [{ key: "hod", label: "Department of up to 200 students", hours: 32 }, { key: "hod-200", label: "Department of over 200 students", hours: 42 }],
  },
];
const sheetOf = (phd: Partial<ReductionItem>, hod: Partial<ReductionItem>) => {
  const items: ReductionItem[] = [
    { ...RULES[0], amount: 0, detail: "", hours: 0, state: "", updatedAt: "", updatedBy: "", validatedAt: "", ...phd },
    { ...RULES[1], amount: 0, detail: "", hours: 0, state: "", updatedAt: "", updatedBy: "", validatedAt: "", ...hod },
  ];
  const total = items.reduce((sum, item) => sum + item.hours, 0);
  return { year: "2026-2027", service: 192, serviceDefault: 192, ownService: false, items, total, owed: 192 - total, declaredAt: "", declaredBy: "", note: "" };
};
const YEAR = (canChange: boolean, canChangeRules = canChange): ReductionYear => ({
  year: "2026-2027",
  service: 192,
  rules: RULES,
  canChange,
  canChangeRules,
  teachers: [
    {
      teacherId: "t-lama", name: "Lama Tarsissi", fullTime: true, head: true,
      ...sheetOf({ amount: 2, hours: 10, state: "declared" }, { detail: "hod-200", amount: 1, hours: 42, state: "set" }),
      declaredAt: "2026-11-16T09:00:00Z", note: "Two theses",
    },
    { teacherId: "t-grace", name: "Grace Younes", fullTime: true, head: false, ...sheetOf({}, {}) },
  ],
});

const page = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HourReductionsPage />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.restoreAllMocks();
  // The search and the filters are kept for the page; every test starts without them.
  window.localStorage.clear();
});

describe("Hour reductions, every full-timer's year", () => {
  it("lists every full-timer with each figure in hours and what it is made of", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(false));
    page();

    const lama = (await screen.findByText("Lama Tarsissi")).closest("[role=listitem]") as HTMLElement;
    // PhD: 10 h, made of 2 students, still to validate; HoD 42 h; total 52 h, 140 h owed.
    expect(within(lama).getByLabelText("PhD students, Lama Tarsissi: 10 h, 2 students, declared by the teacher, to validate with SAFIR")).toBeTruthy();
    expect(within(lama).getByText("2 students")).toBeTruthy();
    expect(within(lama).getByLabelText("Head of department, Lama Tarsissi: 42 h, Over 200")).toBeTruthy();
    expect(within(lama).getByText("52 h")).toBeTruthy();
    expect(within(lama).getByText("140 h")).toBeTruthy();
    // The teacher's note and when they declared, on the row itself.
    expect(within(lama).getByText(/“Two theses”/)).toBeTruthy();
    expect(within(lama).getByText(/Declared 16 Nov/)).toBeTruthy();
    expect(screen.getByText(/1 research figure to validate/)).toBeTruthy();
    expect((screen.getByText("Grace Younes").closest("[role=listitem]") as HTMLElement).textContent).toContain("Not declared yet");
    // Reading only: no figure opens, no rules to change.
    expect(screen.queryByRole("button", { name: /^PhD students/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Rules/ })).toBeNull();
  });
});

describe("changing a figure where it stands", () => {
  const open = async (name: RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

  it("validates a teacher's research figures from their row", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 2, hours: 10, state: "validated" }, { detail: "hod-200", amount: 1, hours: 42, state: "set" }));
    page();

    fireEvent.click(await screen.findByRole("button", { name: /Validate it with SAFIR/ }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-lama", { phd: { amount: 2, detail: "", validated: true } }));
  });

  it("validates one figure with the tick in its editor", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 2, hours: 10, state: "validated" }, {}));
    page();

    await open(/^PhD students, Lama Tarsissi/);
    expect(screen.getByText("students =").textContent).toContain("10 h");
    fireEvent.click(screen.getByRole("checkbox", { name: "Validated with SAFIR" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-lama", { phd: { amount: 2, detail: "", validated: true } }));
  });

  it("sets the department's own by choosing an option", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 2, hours: 10, state: "declared" }, { detail: "hod", amount: 1, hours: 32, state: "set" }));
    page();

    await open(/^Head of department, Lama Tarsissi/);
    fireEvent.click(screen.getByRole("radio", { name: /Department of up to 200 students/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-lama", { hod: { amount: 1, detail: "hod" } }));
  });

  it("saves a count when the editor closes, and shows the sums at once", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    let answer: (sheet: ReturnType<typeof sheetOf>) => void = () => {};
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockReturnValue(new Promise((resolve) => (answer = resolve)));
    page();

    await open(/^PhD students, Grace Younes/);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Students" }), { target: { value: "3" } });
    // What the count comes to, before it is saved.
    expect(screen.getByText("students =").textContent).toContain("15 h");
    fireEvent.submit(screen.getByRole("spinbutton", { name: "Students" }).closest("form") as HTMLFormElement);

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-grace", { phd: { amount: 3, detail: "", validated: false } }));
    const grace = screen.getByText("Grace Younes").closest("[role=listitem]") as HTMLElement;
    // Not ticked validated: the 15 h wait, and the whole 192 h is still owed (16 Dec 2026).
    await waitFor(() => expect(within(grace).getByText("+15 h to validate")).toBeTruthy());
    expect(within(grace).getByText("192 h")).toBeTruthy();
    expect(within(grace).getByText("3 students")).toBeTruthy();
    answer(sheetOf({ amount: 3, hours: 15, state: "declared" }, {}));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("keeps a 0 as a figure of its own, apart from a cell nobody has set", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 0, hours: 0, state: "set" }, {}));
    page();

    await open(/^PhD students, Grace Younes: not set/);
    const box = screen.getByRole("spinbutton", { name: "Students" }) as HTMLInputElement;
    expect([box.value, box.placeholder]).toEqual(["", "Not set"]);
    fireEvent.change(box, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-grace", { phd: { amount: 0, detail: "", validated: false } }));
    // Shown at once as 0 h over "0 students", no longer the empty cell's plus.
    const grace = screen.getByText("Grace Younes").closest("[role=listitem]") as HTMLElement;
    expect(within(grace).getByRole("button", { name: "PhD students, Grace Younes: 0 h, 0 students" })).toBeTruthy();
  });

  it("sets None on the department's own, apart from not set", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({}, { state: "set" }));
    page();

    await open(/^Head of department, Grace Younes: not set/);
    // Not set: no option is chosen, None included.
    expect(screen.getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /None/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-grace", { hod: { amount: 0, detail: "" } }));
    expect(await screen.findByRole("button", { name: "Head of department, Grace Younes: 0 h, None" })).toBeTruthy();
  });

  it("puts a figure back to not set with Clear", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 2, hours: 10, state: "declared" }, {}));
    page();

    await open(/^Head of department, Lama Tarsissi/);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-lama", { hod: { amount: null, detail: "" } }));
    expect(await screen.findByRole("button", { name: "Head of department, Lama Tarsissi: not set" })).toBeTruthy();
  });

  it("leaves a figure as it was on Cancel", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({}, {}));
    page();

    await open(/^PhD students, Lama Tarsissi/);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Students" }), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("button", { name: "Done" })).toBeNull());
    expect(save).not.toHaveBeenCalled();
  });

  it("says what the server refused, and for whom", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    vi.spyOn(reductions, "saveDepartmentReductions").mockRejectedValue(new Error("PhD students: give a whole number of students."));
    page();

    await open(/^PhD students, Grace Younes/);
    // A whole-number box will not submit 1.5 itself; a click elsewhere still closes it, and saves.
    fireEvent.change(screen.getByRole("spinbutton", { name: "Students" }), { target: { value: "1.5" } });
    fireEvent.submit(screen.getByRole("spinbutton", { name: "Students" }).closest("form") as HTMLFormElement);

    expect((await screen.findByRole("alert")).textContent).toBe("Grace Younes: PhD students: give a whole number of students.");
  });
});

describe("finding a teacher", () => {
  it("narrows the list to the names searched for", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(false));
    page();

    fireEvent.change(await screen.findByRole("searchbox", { name: "Search teachers" }), { target: { value: "grace" } });

    expect(screen.queryByText("Lama Tarsissi")).toBeNull();
    expect(screen.getByText("Grace Younes")).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
  });

  it("filters to whoever has a research figure still to validate", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(false));
    page();
    await screen.findByText("Grace Younes");

    fireEvent.click(screen.getByRole("button", { name: /^(Filter|Add filter)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Validation" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Validation value" }));
    fireEvent.click(await screen.findByRole("option", { name: "To validate" }));

    await waitFor(() => expect(screen.queryByText("Grace Younes")).toBeNull());
    expect(screen.getByText("Lama Tarsissi")).toBeTruthy();
  });
});

describe("the options of a headship, in Rules", () => {
  it("lets an administrator rename an option and add one", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveReductionRules").mockResolvedValue({ service: 192, rules: RULES });
    page();

    fireEvent.click(await screen.findByRole("button", { name: /Rules/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Head of department: name of option 1" }), {
      target: { value: "Department of up to 150 students" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add an option/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Head of department: name of option 3" }), {
      target: { value: "Acting head" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Head of department: hours for option 3" }), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].rules.hod).toEqual({
      options: [
        { key: "hod", label: "Department of up to 150 students", hours: 32 },
        { key: "hod-200", label: "Department of over 200 students", hours: 42 },
        // New: the server gives it a key.
        { label: "Acting head", hours: 20 },
      ],
    });
  });
});

describe("the hours a rule gives", () => {
  it("counts students up to the cap, and an option by its own hours", () => {
    expect(reductions.hoursOf(RULES[0], 3, "")).toBe(15);
    expect(reductions.hoursOf(RULES[0], 9, "")).toBe(20);
    expect(reductions.hoursOf(RULES[1], 1, "hod-200")).toBe(42);
    expect(reductions.hoursOf({ ...RULES[0], kind: "committees", unit: "committees", per: 3 }, 2, "budget,ethics")).toBe(6);
  });

  it("lets the Head of Department set reductions, but not the rules", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true, false));
    page();

    expect(await screen.findByRole("button", { name: /^PhD students, Lama Tarsissi/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Rules/ })).toBeNull();
  });
});

describe("decimals, and a teacher's own yearly service (9 Dec 2026)", () => {
  const open = async (name: RegExp) => fireEvent.click(await screen.findByRole("button", { name }));

  it("takes any decimal, half a student included, and saves it as typed", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(sheetOf({ amount: 2.25, hours: 11.25, state: "declared" }, {}));
    page();

    await open(/^PhD students, Grace Younes/);
    const box = screen.getByRole("spinbutton", { name: "Students" }) as HTMLInputElement;
    // No step for the browser to hold a decimal to ("the two nearest valid values are…").
    expect(box.step).toBe("any");
    fireEvent.change(box, { target: { value: "2.25" } });
    expect(screen.getByText("students =").textContent).toContain("11.25 h");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-grace", { phd: { amount: 2.25, detail: "", validated: false } }));
    const grace = screen.getByText("Grace Younes").closest("[role=listitem]") as HTMLElement;
    await waitFor(() => expect(within(grace).getByText("180.75 h")).toBeTruthy());
  });

  it("gives a teacher a yearly service of their own, and puts them back on the rules'", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(true));
    const own = { ...sheetOf({}, {}), service: 160.5, ownService: true, owed: 160.5 };
    const save = vi.spyOn(reductions, "saveDepartmentReductions").mockResolvedValue(own);
    page();

    await open(/^Teaching owed, Grace Younes/);
    const box = screen.getByRole("spinbutton", { name: "Yearly service in hours" }) as HTMLInputElement;
    // Empty is the rules', shown as the box's placeholder.
    expect([box.value, box.placeholder]).toEqual(["", "192"]);
    fireEvent.change(box, { target: { value: "160.5" } });
    expect(within(screen.getByRole("dialog", { name: "Yearly service, Grace Younes" })).getByText(/^Owes/).textContent).toContain("160.5 h");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("2026-2027", "t-grace", {}, 160.5));
    const grace = screen.getByText("Grace Younes").closest("[role=listitem]") as HTMLElement;
    expect(await within(grace).findByText("of 160.5")).toBeTruthy();

    save.mockResolvedValue(sheetOf({}, {}));
    await open(/^Teaching owed, Grace Younes: 160.5 h of their own yearly service/);
    fireEvent.click(screen.getByRole("button", { name: /Use the rules/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith("2026-2027", "t-grace", {}, null));
  });

  it("lets nobody but those who change reductions change a service", async () => {
    vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue(YEAR(false));
    page();

    expect(await screen.findByLabelText(/^Teaching owed, Grace Younes: 192 h of the rules' yearly service/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Teaching owed/ })).toBeNull();
  });
});
