/**
 * A filed requisition's course lines against what Update filed makes of them, in one table
 * (user, 16 Dec 2026: "rows in table should show colored diff"): a line kept is plain, a line
 * changed is amber with the old value struck beside the new, a line added is green, a line
 * removed is red and struck. The hours are totalled before and after.
 */

import type { ReactNode } from "react";

import { ClockHours } from "@/components/ClockHours";
import type { LineChange, LineField } from "@/services/requisitionDrafts";
import type { CourseRow } from "@/services/requisitions";

const CELL = "border-b border-[#eef1f5] px-2 py-1 align-top";

const TONE: Record<LineChange["kind"], { row: string; tag: string; word: string }> = {
  same: { row: "text-[#667085]", tag: "", word: "" },
  changed: { row: "bg-[#fdf6e3] text-[#344054]", tag: "border-[#f0c36d] bg-white text-[#8a6116]", word: "Changed" },
  added: { row: "bg-[#eef7f0] text-[#1e5a2c]", tag: "border-[#a9d5b5] bg-white text-[#2f6b3d]", word: "Added" },
  removed: { row: "bg-[#fdf3f3] text-[#a6292f]", tag: "border-[#efc9cb] bg-white text-[#a6292f]", word: "Removed" },
};

const hoursIn = (line: CourseRow) => Number(String(line.hours).replace(",", ".")) || 0;
const codeOf = (line: CourseRow) => line.courseCode || [line.subjectCode, line.courseNumber].filter(Boolean).join("-");

/** A field of a changed line: the old value struck, then the new one, when that field changed. */
function Field({ change, field, show }: { change: Extract<LineChange, { kind: "changed" }>; field: LineField; show: (line: CourseRow) => ReactNode }) {
  if (!change.fields.includes(field)) return <>{show(change.after)}</>;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1">
      <span className="text-[#98a2b3] line-through">{show(change.before)}</span>
      <span aria-hidden="true">→</span>
      <span className="font-semibold text-[#8a6116]">{show(change.after)}</span>
    </span>
  );
}

export function RequisitionLinesDiff({ changes }: { changes: LineChange[] }) {
  if (!changes.length) return <p className="text-xs text-[#667085]">No course lines.</p>;
  const before = changes.reduce((sum, change) => sum + (change.kind === "added" ? 0 : hoursIn(change.kind === "changed" ? change.before : change.line)), 0);
  const after = changes.reduce((sum, change) => sum + (change.kind === "removed" ? 0 : hoursIn(change.kind === "changed" ? change.after : change.line)), 0);
  return (
    <div className="overflow-x-auto rounded-md border border-[#e4e8ef] bg-white">
      <table className="w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr className="bg-[#f8fafc] text-left text-[11px] font-semibold text-[#475467]">
            <th className={CELL}>
              <span className="sr-only">Change</span>
            </th>
            <th className={CELL}>CRN</th>
            <th className={CELL}>Code</th>
            <th className={CELL}>Level</th>
            <th className={CELL}>Section</th>
            <th className={`${CELL} text-right`}>Hours</th>
            <th className={CELL}>Type</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change, index) => {
            const tone = TONE[change.kind];
            const line = change.kind === "changed" ? change.after : change.line;
            const show = (field: LineField, value: (row: CourseRow) => ReactNode) =>
              change.kind === "changed" ? <Field change={change} field={field} show={value} /> : value(line);
            // A removed line is struck through, all but its tag.
            const cell = `${CELL}${change.kind === "removed" ? " line-through decoration-[#a6292f]/60" : ""}`;
            return (
              <tr key={`${line.id}-${index}`} data-change={change.kind} className={tone.row}>
                <td className={`${CELL} whitespace-nowrap`}>
                  {tone.word ? <span className={`inline-block rounded border px-1.5 text-[10px] font-semibold leading-4 ${tone.tag}`}>{tone.word}</span> : null}
                </td>
                <td className={`${cell} tabular-nums`}>{show("crn", (row) => row.crn || "—")}</td>
                <td className={`${cell} whitespace-nowrap`}>{show("courseCode", codeOf)}</td>
                <td className={`${cell} whitespace-nowrap`}>{show("level", (row) => row.level || "Not set")}</td>
                <td className={cell}>{show("title", (row) => row.title)}</td>
                <td className={`${cell} text-right`}>{show("hours", (row) => <ClockHours hours={hoursIn(row)} />)}</td>
                <td className={cell}>{show("classType", (row) => row.classType ?? "")}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="text-[#344054]">
            <td className="px-2 py-1 text-[11px] font-semibold text-[#475467]" colSpan={5}>
              Total
            </td>
            <td className="px-2 py-1 text-right font-semibold">
              {Math.abs(before - after) > 0.001 ? (
                <span className="inline-flex items-baseline gap-1">
                  <span className="font-normal text-[#98a2b3] line-through">
                    <ClockHours hours={before} />
                  </span>
                  <span aria-hidden="true">→</span>
                  <ClockHours hours={after} />
                </span>
              ) : (
                <ClockHours hours={after} />
              )}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
