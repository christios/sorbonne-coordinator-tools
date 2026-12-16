import { useMemo, useState } from "react";

import { type ReductionInput, type ReductionItem, countsNow, hoursOf } from "@/services/hourReductions";

/** What a kind holds while it is being changed. */
export type ReductionDraft = Record<string, { amount: number; detail: string; validated: boolean }>;

/**
 * A year's reductions as they are being changed, and their totals as they stand.
 *
 * The totals are worked out here as the server works them out, so a figure typed shows what it
 * comes to before anything is saved.
 */
export function useReductionDraft(items: ReductionItem[], service: number) {
  const [draft, setDraft] = useState<ReductionDraft>(() =>
    Object.fromEntries(
      items.map((item) => [item.kind, { amount: item.amount, detail: item.detail, validated: item.state === "validated" }]),
    ),
  );
  /*
   * Taken off as the server will: the department's, and a research figure only while it is the
   * one validated — changed, it waits to be checked again (16 Dec 2026). The rest waits.
   */
  const [total, pending] = useMemo(() => {
    let taken = 0;
    let waiting = 0;
    for (const item of items) {
      const value = draft[item.kind];
      const hours = hoursOf(item, value?.amount ?? 0, value?.detail ?? "");
      const unchanged = value?.amount === item.amount && value?.detail === item.detail;
      if (countsNow(item) && (item.group !== "safir" || unchanged)) taken += hours;
      else waiting += hours;
    }
    return [taken, waiting];
  }, [items, draft]);
  const set = (kind: string, value: Partial<ReductionDraft[string]>) =>
    setDraft((current) => ({ ...current, [kind]: { ...current[kind], ...value } }));
  /** What changed, for the server: only the kinds `may` allows. */
  const changes = (may: (item: ReductionItem) => boolean, withValidation = false): Record<string, ReductionInput> =>
    Object.fromEntries(
      items
        .filter((item) => may(item))
        .map((item) => {
          const value = draft[item.kind];
          return [
            item.kind,
            { amount: value.amount, detail: value.detail, ...(withValidation ? { validated: value.validated } : {}) },
          ];
        }),
    );
  return { draft, set, total, pending, owed: Math.max(0, service - total), changes };
}
