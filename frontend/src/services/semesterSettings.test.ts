import { describe, expect, it } from "vitest";

import type { Period } from "@/services/semesterPlans";
import { rulesShort } from "@/services/semesterSettings";

describe("a period's one-line row", () => {
  const meeting: Period = { label: "Department meeting 1", from: "2027-01-27", to: "2027-01-27", days: [3], blockFrom: "15:30", blockTo: "17:00" };

  it("names the teachers it is not for, or counts them past two", () => {
    expect(rulesShort(meeting)).toBe("none 15:30–17:00");
    expect(rulesShort({ ...meeting, notFor: [{ id: "a", name: "Sara Zaki" }] })).toBe("none 15:30–17:00 · not for Sara Zaki");
    const nine = Array.from({ length: 9 }, (_, at) => ({ id: `t${at}`, name: `Teacher ${at}` }));
    expect(rulesShort({ ...meeting, notFor: nine })).toBe("none 15:30–17:00 · not for 9 teachers");
  });
});
