import { fireEvent, render, screen, within } from "@testing-library/react";
import { BookMarked, BookOpen, RefreshCw, Users } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

import { SidePane } from "@/components/SidePane";

const ITEMS = [
  { id: "students", name: "Students", icon: Users, group: "Portal validation" },
  { id: "active-courses", name: "Active CRNs", icon: BookMarked, group: "Portal validation" },
];

describe("the page menu on a phone", () => {
  it("says which page this is, opens as a drawer, and closes on the page chosen", () => {
    const onSelect = vi.fn();
    render(<SidePane label="Pages" heading="Students and timetables" items={ITEMS} activeId="students" onSelect={onSelect} />);

    const opener = screen.getByRole("button", { name: "Open the Students and timetables menu" });
    expect(opener.textContent).toBe("Students");
    fireEvent.click(opener);

    const drawer = screen.getByRole("dialog", { name: "Pages" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Active CRNs" }));

    expect(onSelect).toHaveBeenCalledWith("active-courses");
    expect(screen.queryByRole("dialog", { name: "Pages" })).toBeNull();
  });

  it("closes on Escape without choosing anything", () => {
    const onSelect = vi.fn();
    render(<SidePane label="Pages" heading="Students and timetables" items={ITEMS} activeId="students" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: "Open the Students and timetables menu" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Pages" })).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("the page menu", () => {
  // A family's label is never pressed; every page, the first of a family included, is a
  // button of the same kind (user, 8 Dec 2026: the first page read as a heading).
  it("labels each family once and lists every page as a button beneath it", () => {
    const items = [
      { id: "courses", name: "Portal courses", icon: BookOpen, group: "Courses", badge: RefreshCw },
      { id: "active-courses", name: "Active CRNs", icon: BookMarked, group: "Courses" },
      { id: "students", name: "Portal students", icon: Users, group: "Students", badge: RefreshCw },
    ];
    render(<SidePane label="Pages" heading="Students and timetables" items={items} activeId="active-courses" onSelect={vi.fn()} />);

    const pane = screen.getByRole("complementary", { name: "Pages" });
    expect(within(pane).getAllByText(/^(Courses|Students)$/).map((label) => label.tagName)).toEqual(["P", "P"]);
    expect(within(pane).getAllByRole("button", { name: /Portal|Active/ }).map((button) => button.getAttribute("title"))).toEqual([
      "Portal courses",
      "Active CRNs",
      "Portal students",
    ]);
    const open = within(pane).getByRole("button", { name: "Active CRNs" });
    expect(open.getAttribute("aria-current")).toBe("page");
    expect(within(pane).getByRole("button", { name: "Portal courses" }).className).toBe(open.className.replace("bg-[#e8edf3] font-semibold text-[#1f4e79]", "font-medium text-[#424956] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"));
  });
});
