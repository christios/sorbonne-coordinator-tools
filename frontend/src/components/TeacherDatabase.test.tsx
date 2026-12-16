import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PhoneField,
  ProfileOverview,
  RequisitionDetails,
  RequisitionHistory,
  RequisitionReview,
  TeacherAvatar,
  TeacherRequisitionEditor,
} from "./TeacherDatabase";
import * as payRates from "@/services/payRates";

const teacherService = vi.hoisted(() => ({
  getTeacherRequisition: vi.fn(),
  getTeacher: vi.fn(),
  listCourseCatalogue: vi.fn(),
  updateTeacherRequisition: vi.fn(),
}));

vi.mock("@/services/teachers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/teachers")>()),
  getTeacherRequisition: teacherService.getTeacherRequisition,
  getTeacher: teacherService.getTeacher,
  listCourseCatalogue: teacherService.listCourseCatalogue,
  updateTeacherRequisition: teacherService.updateTeacherRequisition,
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverMock);
Object.defineProperty(Element.prototype, "scrollIntoView", {
  value: vi.fn(),
  writable: true,
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("ProfileOverview", () => {
  it("shows profile information until the coordinator chooses to edit it", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ProfileOverview
          teacher={{
            id: "teacher-private-id",
            folderId: null,
            fullName: "Marie Curie",
            email: "marie@example.edu",
            phone: "+33 1 23 45 67 89",
            notes: "Available for physics modules.",
            archivedAt: null,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          }}
          onSave={onSave}
        />
        ,
      </QueryClientProvider>,
    );

    expect(screen.getByText("marie@example.edu")).toBeTruthy();
    expect(screen.getByText("Available for physics modules.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Full name" })).toBeNull();
    expect(screen.queryByText(/Internal ID/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Full name" }), {
      target: { value: "Marie Skłodowska-Curie" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        fullName: "Marie Skłodowska-Curie",
        email: "marie@example.edu",
        phone: "+33 1 23 45 67 89",
        notes: "Available for physics modules.",
        highestDegree: "",
      }),
    );
  });

  it("says the degree they are paid by, and their degree's rates for the year from Settings", async () => {
    vi.spyOn(payRates, "fetchPayRates").mockResolvedValue({
      [payRates.academicYearOf(new Date())]: { bachelors: { "TD-TP": 150, OTHER: 100 } },
    });
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ProfileOverview
          teacher={{
            id: "teacher-private-id",
            folderId: null,
            fullName: "Marie Curie",
            email: "marie@example.edu",
            phone: "",
            notes: "",
            highestDegree: "bachelors",
            archivedAt: null,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          }}
          onSave={onSave}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Bachelors")).toBeTruthy();
    // A Bachelors gives no lectures: the table has no CM rate for them.
    expect(await screen.findByText("CM not paid · TD/TP 150 · Other work 100 AED / h")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit profile" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Highest degree" }));
    fireEvent.click(await screen.findByRole("option", { name: "PhD" }));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ highestDegree: "phd" })));
  });
});

describe("TeacherAvatar", () => {
  it("provides an accessible profile photo placeholder for a teacher", () => {
    render(<TeacherAvatar fullName="Marie Curie" />);

    expect(
      screen.getByRole("img", {
        name: "Profile photo placeholder for Marie Curie",
      }),
    ).toBeTruthy();
  });
});

describe("PhoneField", () => {
  it("uses the searchable country-code combobox from Zenith alongside a telephone input", () => {
    const onChange = vi.fn();
    render(<PhoneField value="" onChange={onChange} />);

    fireEvent.click(screen.getByRole("combobox", { name: "Country code" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Search country" }), {
      target: { value: "France" },
    });
    fireEvent.click(screen.getByRole("option", { name: /France \+33/i }));

    const phoneNumber = screen.getByRole("textbox", { name: "Phone number" });
    expect(phoneNumber.getAttribute("type")).toBe("tel");
    fireEvent.change(phoneNumber, { target: { value: "1 23 45 67 89" } });

    expect(onChange).toHaveBeenLastCalledWith("+33 1 23 45 67 89");
  });
});

// A card's approval tag asks who may approve, so the cards need a query client around them.
const renderWithClient = (ui: Parameters<typeof render>[0]) =>
  render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
    ),
  });

describe("RequisitionHistory", () => {
  it("opens a requisition when the coordinator clicks anywhere on its card outside its controls", () => {
    const onOpen = vi.fn();
    renderWithClient(
      <RequisitionHistory
        requisitions={[
          {
            id: "request-1",
            teacherId: "teacher-1",
            label: "Semester 1",
            academicYear: "2026-2027",
            revision: 1,
            createdAt: "2026-07-24T08:00:00Z",
            updatedAt: "2026-07-24T08:00:00Z",
          },
        ]}
        onOpen={onOpen}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        deleting={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open Semester 1" }));

    expect(onOpen).toHaveBeenCalledWith("request-1");
  });

  it("shows outlined requisition items and filters them by label or academic year", () => {
    renderWithClient(
      <RequisitionHistory
        requisitions={[
          {
            id: "request-1",
            teacherId: "teacher-1",
            label: "Physics lab",
            academicYear: "2026-2027",
            revision: 1,
            createdAt: "2026-07-24T08:00:00Z",
            updatedAt: "2026-07-24T08:00:00Z",
          },
          {
            id: "request-2",
            teacherId: "teacher-1",
            label: "Calculus tutorial",
            academicYear: "2027-2028",
            revision: 1,
            createdAt: "2026-07-24T08:00:00Z",
            updatedAt: "2026-07-24T08:00:00Z",
          },
        ]}
        onOpen={vi.fn()}
        onRename={vi.fn()}
        onDelete={vi.fn()}
        deleting={false}
      />,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByText("Physics lab").closest("article")?.className,
    ).toContain("border");

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search requisitions" }),
      { target: { value: "2027-2028" } },
    );

    expect(screen.queryByText("Physics lab")).toBeNull();
    expect(screen.getByText("Calculus tutorial")).toBeTruthy();
  });

  it("lets the coordinator rename a requisition directly from its history card", async () => {
    const onRename = vi.fn();
    renderWithClient(
      <RequisitionHistory
        requisitions={[
          {
            id: "request-1",
            teacherId: "teacher-1",
            label: "Semester 1",
            academicYear: "2026-2027",
            revision: 1,
            createdAt: "2026-07-24T08:00:00Z",
            updatedAt: "2026-07-24T08:00:00Z",
          },
        ]}
        onOpen={vi.fn()}
        onRename={onRename}
        onDelete={vi.fn()}
        deleting={false}
      />,
    );

    fireEvent.click(screen.getByText("Semester 1"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Requisition title" }),
      { target: { value: "Semester 1 tutorial" } },
    );
    fireEvent.blur(screen.getByRole("textbox", { name: "Requisition title" }));

    await waitFor(() =>
      expect(onRename).toHaveBeenCalledWith("request-1", "Semester 1 tutorial"),
    );
    expect(screen.queryByRole("button", { name: "Save title" })).toBeNull();
  });
});

describe("RequisitionDetails", () => {
  it("exposes every job title and the employee type defined by the approved form", () => {
    render(
      <RequisitionDetails
        content={{
          department: "",
          program: "",
          jobTitle: "",
          classType: "",
          employeeType: "PT",
          contractFrom: "",
          contractTo: "",
          courses: [],
        }}
        onChange={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("textbox", { name: "Hiring department" }),
    ).toHaveProperty("required", true);
    expect(
      screen
        .getByRole("combobox", { name: "Programme" })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      screen
        .getByRole("combobox", { name: "Job title" })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      screen
        .getByRole("combobox", { name: "Employee type" })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      screen
        .getByRole("combobox", { name: "Type of class" })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Requisition from" })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Requisition to" })
        .getAttribute("aria-required"),
    ).toBe("true");
    const requiredMarkers = screen.getAllByText("*", {
      selector: "span[aria-hidden='true']",
    });
    expect(requiredMarkers).toHaveLength(7);
    requiredMarkers.forEach((marker) =>
      expect(marker.className).toContain("text-[#a6292f]"),
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Job title" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      "Part Time Lecturer",
      "Researcher",
      "Research Assistant",
      "Teaching Assistant",
      "Research Support Assistant",
      "Administrative Role - PT",
    ]);
  });
});

describe("TeacherRequisitionEditor", () => {
  it("edits the requisition title inline and returns to text when focus leaves", async () => {
    const requisition = {
      id: "request-1",
      teacherId: "teacher-1",
      label: "Semester 1",
      academicYear: "2026-2027",
      revision: 1,
      createdAt: "2026-07-24T08:00:00Z",
      updatedAt: "2026-07-24T08:00:00Z",
      content: {
        department: "Science",
        program: "Foundation year in Sciences",
        jobTitle: "Part Time Lecturer",
        classType: "TD",
        employeeType: "PT" as const,
        contractFrom: "2026-09-01",
        contractTo: "2026-12-20",
        courses: [
          {
            id: "course-1",
            title: "Physics",
            subjectCode: "PHY",
            courseNumber: "101",
            level: "L1",
            hours: "24",
          },
        ],
      },
    };
    teacherService.getTeacherRequisition.mockResolvedValue(requisition);
    teacherService.getTeacher.mockResolvedValue({
      id: "teacher-1",
      fullName: "Sachin Valera",
    });
    teacherService.listCourseCatalogue.mockResolvedValue([]);

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <TeacherRequisitionEditor
          requisitionId="request-1"
          teacherId="teacher-1"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Semester 1" }));
    const title = screen.getByRole("textbox", { name: "Requisition title" });
    fireEvent.change(title, { target: { value: "Semester 1 tutorial" } });
    fireEvent.blur(title);

    expect(
      screen.queryByRole("textbox", { name: "Requisition title" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Semester 1 tutorial" }),
    ).toBeTruthy();
  });

  it("autosaves edits and replaces the manual save action with the syllabus-style status", async () => {
    const requisition = {
      id: "request-1",
      teacherId: "teacher-1",
      label: "Semester 1",
      academicYear: "2026-2027",
      revision: 1,
      createdAt: "2026-07-24T08:00:00Z",
      updatedAt: "2026-07-24T08:00:00Z",
      content: {
        department: "Science",
        program: "Foundation year in Sciences",
        jobTitle: "Part Time Lecturer",
        classType: "TD",
        employeeType: "PT" as const,
        contractFrom: "2026-09-01",
        contractTo: "2026-12-20",
        courses: [
          {
            id: "course-1",
            title: "Physics",
            subjectCode: "PHY",
            courseNumber: "101",
            level: "L1",
            hours: "24",
          },
        ],
      },
    };
    teacherService.getTeacherRequisition.mockResolvedValue(requisition);
    teacherService.getTeacher.mockResolvedValue({
      id: "teacher-1",
      fullName: "Sachin Valera",
    });
    teacherService.listCourseCatalogue.mockResolvedValue([]);
    teacherService.updateTeacherRequisition.mockImplementation(
      async (input) => ({
        ...input,
        revision: 2,
        updatedAt: "2026-07-24T09:00:00Z",
      }),
    );

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <TeacherRequisitionEditor
          requisitionId="request-1"
          teacherId="teacher-1"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const academicYear = await screen.findByRole("textbox", {
      name: "Academic year",
    });
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    fireEvent.change(academicYear, { target: { value: "2027-2028" } });
    expect(screen.getByText("Saved")).toBeTruthy();

    await waitFor(
      () =>
        expect(teacherService.updateTeacherRequisition).toHaveBeenCalledWith(
          expect.objectContaining({ academicYear: "2027-2028", revision: 1 }),
        ),
      { timeout: 1500 },
    );
    expect(screen.getByText("Saved")).toBeTruthy();
  });

  it("keeps one header and the steps down the side on every step", async () => {
    const requisition = {
      id: "request-1",
      teacherId: "teacher-1",
      label: "Semester 1",
      academicYear: "2026-2027",
      revision: 1,
      createdAt: "2026-07-24T08:00:00Z",
      updatedAt: "2026-07-24T08:00:00Z",
      content: {
        department: "Science",
        program: "Foundation year in Sciences",
        jobTitle: "Part Time Lecturer",
        classType: "TD",
        employeeType: "PT" as const,
        contractFrom: "2026-09-01",
        contractTo: "2026-12-20",
        courses: [
          { id: "course-1", title: "Physics", subjectCode: "PHY", courseNumber: "101", level: "L1", hours: "24", classType: "TD" },
        ],
      },
    };
    teacherService.getTeacherRequisition.mockResolvedValue(requisition);
    teacherService.getTeacher.mockResolvedValue({ id: "teacher-1", fullName: "Sachin Valera" });
    teacherService.listCourseCatalogue.mockResolvedValue([]);

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TeacherRequisitionEditor requisitionId="request-1" teacherId="teacher-1" onBack={vi.fn()} />
      </QueryClientProvider>,
    );

    const steps = await screen.findByRole("navigation", { name: "Requisition steps" });
    for (const step of ["Request details", "Teaching load", "Admin hours", "Review"]) {
      fireEvent.click(within(steps).getByRole("button", { name: new RegExp(step) }));
      expect(within(steps).getByRole("button", { name: new RegExp(step) }).getAttribute("aria-current")).toBe("step");
      const header = screen.getByTestId("editor-header");
      expect(within(header).getByRole("button", { name: "Semester 1" })).toBeTruthy();
      expect(within(header).getByText("Sachin Valera")).toBeTruthy();
      expect(within(header).getByText(/2026-2027/)).toBeTruthy();
      expect(within(header).getByRole("button", { name: "Export DOCX" })).toBeTruthy();
      expect(within(header).getByText("Saved")).toBeTruthy();
    }
    // The teaching total rides along in the steps, so it is seen from any step.
    expect(within(steps).getByText("24 h")).toBeTruthy();
  });

  it("takes export validation to the missing teaching-load field", async () => {
    const requisition = {
      id: "request-1",
      teacherId: "teacher-1",
      label: "Semester 1",
      academicYear: "2026-2027",
      revision: 1,
      createdAt: "2026-07-24T08:00:00Z",
      updatedAt: "2026-07-24T08:00:00Z",
      content: {
        department: "Science",
        program: "Foundation year in Sciences",
        jobTitle: "Part Time Lecturer",
        classType: "TD",
        employeeType: "PT" as const,
        contractFrom: "2026-09-01",
        contractTo: "2026-12-20",
        courses: [
          {
            id: "course-1",
            title: "",
            subjectCode: "PHY",
            courseNumber: "101",
            level: "",
            hours: "24",
          },
        ],
      },
    };
    teacherService.getTeacherRequisition.mockResolvedValue(requisition);
    teacherService.getTeacher.mockResolvedValue({
      id: "teacher-1",
      fullName: "Sachin Valera",
    });
    teacherService.listCourseCatalogue.mockResolvedValue([]);

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <TeacherRequisitionEditor
          requisitionId="request-1"
          teacherId="teacher-1"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await screen.findByRole("button", { name: "Export DOCX" });
    fireEvent.click(screen.getByRole("button", { name: "Export DOCX" }));

    const courseTitle = await screen.findByRole("textbox", {
      name: "Course title as per Sorbonne Space",
    });
    await waitFor(() => expect(document.activeElement).toBe(courseTitle));
  });
});

describe("RequisitionReview", () => {
  it("summarises the teacher, request details, load, and export readiness", () => {
    render(
      <RequisitionReview
        teacherName="Sachin Valera"
        requisition={{
          id: "request-1",
          teacherId: "teacher-1",
          label: "Semester 1",
          academicYear: "2026-2027",
          revision: 1,
          createdAt: "2026-07-24T08:00:00Z",
          updatedAt: "2026-07-24T08:00:00Z",
          content: {
            department: "Science",
            program: "Foundation year in Sciences",
            jobTitle: "Part Time Lecturer",
            classType: "TD",
            employeeType: "PT",
            contractFrom: "2026-09-01",
            contractTo: "2026-12-20",
            courses: [
              {
                id: "course-1",
                title: "Physics",
                subjectCode: "PHY",
                courseNumber: "101",
                level: "L1",
                hours: "24",
                classType: "TD",
              },
            ],
          },
        }}
        totalHours={24}
      />,
    );

    expect(screen.getByText("Sachin Valera")).toBeTruthy();
    expect(screen.getByText("Employee type")).toBeTruthy();
    expect(screen.getByText("Part Time Employee")).toBeTruthy();
    expect(screen.getByText("1 course · 24 hours")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Review" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Ready to export");
    expect(screen.getByText("Employee type").className).toContain(
      "text-[#1f4e79]",
    );
  });
});

describe("TeacherRequisitionEditor, coming back to a requisition", () => {
  const saved = {
    id: "request-1",
    teacherId: "teacher-1",
    label: "Semester 1",
    academicYear: "2026-2027",
    revision: 1,
    createdAt: "2026-07-24T08:00:00Z",
    updatedAt: "2026-07-24T08:00:00Z",
    content: {
      department: "Science",
      program: "Foundation year in Sciences",
      jobTitle: "Part Time Lecturer",
      classType: "TD",
      employeeType: "PT" as const,
      contractFrom: "2026-09-01",
      contractTo: "2026-12-20",
      courses: [
        { id: "course-1", title: "Physics", subjectCode: "PHY", courseNumber: "101", level: "L1", hours: "24" },
      ],
    },
  };

  function editor(client: QueryClient) {
    return (
      <QueryClientProvider client={client}>
        <TeacherRequisitionEditor requisitionId="request-1" teacherId="teacher-1" onBack={vi.fn()} />
      </QueryClientProvider>
    );
  }

  /**
   * The bug this covers lost people's work: the editor was seeded from the query cache,
   * the cache still held the version the save had replaced, and so a requisition that had
   * saved perfectly well opened again showing the old text. Editing from there sent a
   * revision the server had moved past, which is where "this changed elsewhere" came
   * from, and the work had to be typed again.
   */
  it("shows what was saved, not what the cache held when it was last opened", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    teacherService.getTeacherRequisition.mockResolvedValue(saved);
    teacherService.getTeacher.mockResolvedValue({ id: "teacher-1", fullName: "Sachin Valera" });
    teacherService.listCourseCatalogue.mockResolvedValue([]);
    teacherService.updateTeacherRequisition.mockImplementation(async (draft) => ({
      ...draft,
      revision: draft.revision + 1,
    }));

    const first = render(editor(client));
    const field = await screen.findByDisplayValue("Science");
    fireEvent.change(field, { target: { value: "Engineering" } });
    await waitFor(() => expect(teacherService.updateTeacherRequisition).toHaveBeenCalled(), { timeout: 3000 });

    // Leave, and come back to the same requisition with the same cache behind it.
    first.unmount();
    render(editor(client));

    expect(await screen.findByDisplayValue("Engineering")).toBeTruthy();
    expect(screen.queryByDisplayValue("Science")).toBeNull();
  });

  it("takes a newer revision from the server over an untouched draft", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // What some earlier visit left behind, one revision out of date.
    client.setQueryData(["teacher-requisition", "request-1"], saved);
    teacherService.getTeacherRequisition.mockResolvedValue({
      ...saved,
      revision: 2,
      content: { ...saved.content, department: "Changed by somebody else" },
    });
    teacherService.getTeacher.mockResolvedValue({ id: "teacher-1", fullName: "Sachin Valera" });
    teacherService.listCourseCatalogue.mockResolvedValue([]);

    render(editor(client));

    expect(await screen.findByDisplayValue("Changed by somebody else")).toBeTruthy();
  });

  it("never throws away an edit that has not been saved yet", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["teacher-requisition", "request-1"], saved);
    teacherService.getTeacherRequisition.mockResolvedValue({
      ...saved,
      revision: 2,
      content: { ...saved.content, department: "Changed by somebody else" },
    });
    teacherService.getTeacher.mockResolvedValue({ id: "teacher-1", fullName: "Sachin Valera" });
    teacherService.listCourseCatalogue.mockResolvedValue([]);
    teacherService.updateTeacherRequisition.mockImplementation(
      async (draft) => new Promise(() => draft),
    );

    render(editor(client));
    const field = await screen.findByDisplayValue("Science");
    fireEvent.change(field, { target: { value: "Half typed" } });

    // The refetch lands while this is unsaved; what the coordinator typed stays put.
    await waitFor(() => expect(screen.getByDisplayValue("Half typed")).toBeTruthy());
    expect(screen.queryByDisplayValue("Changed by somebody else")).toBeNull();
  });
});
