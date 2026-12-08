import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { TableFilterBar } from "@/components/TableFilterBar";
import type { ColumnMeta } from "@/services/studentColumns";
import { multiOptionFilterFn, type FilterModel } from "@/services/tableFilter";

const COLUMNS: ColumnMeta[] = [
  { id: "crn", displayName: "CRN", type: "option", defaultWidth: 80 },
  { id: "cohort", displayName: "Cohort", type: "multiOption", defaultWidth: 80 },
  { id: "name", displayName: "Name", type: "text", defaultWidth: 120 },
];
const OPTIONS: Record<string, { value: string; label: string }[]> = {
  crn: ["22229", "22869", "23417"].map((value) => ({ value, label: value })),
  cohort: ["FYS", "L1"].map((value) => ({ value, label: value })),
  name: [],
};

let latest: FilterModel[] = [];
function Bar({ start }: { start: FilterModel[] }) {
  const [filters, setFilters] = useState(start);
  latest = filters;
  return <TableFilterBar columns={COLUMNS} filters={filters} optionsFor={(column) => OPTIONS[column.id]} onChange={setFilters} />;
}

describe("the filter chips (8 Dec 2026)", () => {
  it("lets a list's values be typed rather than chosen, a comma between, matched to the list's spelling", () => {
    render(<Bar start={[{ columnId: "crn", type: "option", operator: "is", values: [] }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Type CRN values instead" }));
    const box = screen.getByRole("textbox", { name: "CRN values, typed" });
    fireEvent.change(box, { target: { value: "22229; 23417, 99999" } });
    expect(latest[0].values).toEqual(["22229", "23417", "99999"]);
    // A column pasted from a sheet, a value a line.
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.paste(box, { clipboardData: { getData: () => "22869\r\n23417\n" } });
    expect(latest[0].values).toEqual(["22869", "23417"]);
    expect((box as HTMLInputElement).value).toBe("22869, 23417");

    fireEvent.click(screen.getByRole("button", { name: "Choose CRN values from the list instead" }));
    expect(screen.getByRole("combobox", { name: "CRN value" })).toBeTruthy();
  });

  it("opens every menu with a search box: the columns, the operators and the values", () => {
    render(<Bar start={[{ columnId: "cohort", type: "multiOption", operator: "include", values: [] }]} />);

    fireEvent.click(screen.getByRole("button", { name: "Add filter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search the columns" }), { target: { value: "na" } });
    expect(screen.getByRole("button", { name: /Name/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^CRN/ })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Cohort operator" }));
    expect(screen.getByRole("textbox", { name: "Search Cohort operator" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    fireEvent.click(screen.getByRole("combobox", { name: "Cohort value" }));
    expect(screen.getByRole("textbox", { name: /search/i })).toBeTruthy();
  });

  it("reads typed list values with their case aside", () => {
    expect(multiOptionFilterFn(["FYS", "L1"], { columnId: "cohort", type: "multiOption", operator: "include", values: ["fys"] })).toBe(true);
    expect(multiOptionFilterFn(["FYS"], { columnId: "cohort", type: "multiOption", operator: "include all of", values: ["fys", "FYS"] })).toBe(true);
  });
});
