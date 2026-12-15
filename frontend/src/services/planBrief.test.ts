import { describe, expect, it } from "vitest";

import { pdfText } from "@/services/pdfText.testing";

import { buildPlanWithBriefPdf, keptSheets, planWithBriefFilename } from "@/services/planBrief";
import { clockHours, type Plan } from "@/services/semesterPlans";
import { briefOf } from "@/services/timetableBrief";
import type { RequestSheet } from "@/services/timetableExport";

describe("hours on the Semester plan (15 Dec 2026)", () => {
  it("says them as a clock does, never as a decimal", () => {
    expect(clockHours(2.75)).toBe("2h45");
    expect(clockHours(30)).toBe("30h");
    expect(clockHours(1.5)).toBe("1h30");
    expect(clockHours(0.75)).toBe("45 min");
    expect(clockHours(0)).toBe("0h");
    // Rounded to the minute: a third of an hour is 20 minutes, not 0.33.
    expect(clockHours(10 / 3)).toBe("3h20");
  });
});

describe("the plan's weeks and the brief in one file (15 Dec 2026)", () => {
  const row = (crn: string, courseCode: string) => ({ crn, courseCode, subject: courseCode.split("-")[0], courseNumber: courseCode.split("-")[1] }) as RequestSheet["rows"][number];
  const sheets: RequestSheet[] = [
    { title: "L1", heading: "L1", semester: "S2", rows: [row("23304", "MATH-114"), row("23431", "MATH-177"), row("", "PHYS-119")] },
    { title: "L2", heading: "L2", semester: "S2", rows: [row("23357", "MATH-225")] },
  ];

  it("keeps the classes the filters keep, by CRN or by course without one, and drops a sheet left empty", () => {
    const kept = keptSheets(sheets, (each) => (each.crn ? each.crn === "23431" : each.courseCode === "PHYS-119"));
    expect(kept.map((sheet) => sheet.title)).toEqual(["L1"]);
    expect(kept[0].rows.map((each) => each.courseCode)).toEqual(["MATH-177", "PHYS-119"]);
  });

  it("puts the brief after the weeks, its pages numbered through both", async () => {
    const plan = { weekOne: "2027-01-25", weeks: 2, without: [], holidays: [], periods: [], sections: [], series: [], classes: [] } as unknown as Plan;
    const brief = briefOf({ sheets: [], semester: "Semester 2", scope: "All cohorts", wishes: null, plans: null, plan });
    const input = { semester: "Semester 2", layout: "days" as const, sections: [], source: "plan" as const };
    const made = await buildPlanWithBriefPdf(input, { paper: "a4", maxPages: 1 }, brief);
    const text = pdfText(made);
    // The weeks' page first (landscape), then the brief's (portrait), counted as one file.
    const numbered = [...text.matchAll(/Page (\d+) of (\d+)/g)].map((match) => [Number(match[1]), Number(match[2])]);
    const total = numbered[0][1];
    expect(total).toBeGreaterThan(1);
    expect(numbered.map(([page]) => page).sort((a, b) => a - b)).toEqual(Array.from({ length: total }, (_, at) => at + 1));
    expect(numbered.every(([, of]) => of === total)).toBe(true);
    const boxes = [...text.matchAll(/MediaBox \[0 0 (\d+)\.\d+ (\d+)\.\d+\]/g)].map((match) => `${match[1]}×${match[2]}`);
    expect(boxes[0]).toBe("841×595");
    expect(boxes.slice(1).every((box) => box === "595×841")).toBe(true);
    expect(text).toContain("Timetabling brief");
    // Compressed (15 Dec 2026): a semester's plan and brief came to 2.5 MB without.
    expect(new TextDecoder("latin1").decode(new Uint8Array(made))).toContain("/FlateDecode");
    expect(planWithBriefFilename(input)).toBe("Semester-2-plan-timetable-and-brief.pdf");
  });
});
