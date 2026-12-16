import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useReductionDraft } from "@/components/useReductionDraft";
import type { ReductionItem } from "@/services/hourReductions";

const item = (kind: string, group: ReductionItem["group"], amount: number, state: ReductionItem["state"]): ReductionItem => ({
  kind,
  group,
  label: kind,
  unit: "hours",
  rule: "",
  per: null,
  cap: null,
  amount,
  detail: "",
  hours: amount,
  state,
  updatedAt: "",
  updatedBy: "",
  validatedAt: "",
});

describe("a teacher's reductions as they type them", () => {
  it("takes off the department's and validated research ones; declared research waits (16 Dec 2026)", () => {
    const items = [item("hod", "department", 42, "set"), item("hdr", "safir", 10, "validated"), item("phd", "safir", 15, "declared")];
    const { result } = renderHook(() => useReductionDraft(items, 192));
    expect([result.current.total, result.current.pending, result.current.owed]).toEqual([52, 15, 140]);

    // A validated figure changed by the teacher is to be checked again: it waits too.
    act(() => result.current.set("hdr", { amount: 12 }));
    expect([result.current.total, result.current.pending, result.current.owed]).toEqual([42, 27, 150]);
  });
});
