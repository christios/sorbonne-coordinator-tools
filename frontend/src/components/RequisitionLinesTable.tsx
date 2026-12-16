/** A requisition's course lines as the form lists them: CRN, code, level, section, hours, type. */

import { ClockHours } from "@/components/ClockHours";
import type { CourseRow } from "@/services/requisitions";

const CELL = "border-b border-[#eef1f5] px-2 py-1 align-top";

export function RequisitionLinesTable({ lines, muted = false }: { lines: CourseRow[]; muted?: boolean }) {
  if (!lines.length) return <p className="text-xs text-[#667085]">No course lines.</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-[#e4e8ef] bg-white">
      <table className={`w-full border-separate border-spacing-0 text-xs ${muted ? "text-[#667085]" : "text-[#344054]"}`}>
        <thead>
          <tr className="bg-[#f8fafc] text-left text-[11px] font-semibold text-[#475467]">
            <th className={CELL}>CRN</th>
            <th className={CELL}>Code</th>
            <th className={CELL}>Level</th>
            <th className={CELL}>Section</th>
            <th className={`${CELL} text-right`}>Hours</th>
            <th className={CELL}>Type</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <td className={`${CELL} tabular-nums`}>{line.crn}</td>
              <td className={`${CELL} whitespace-nowrap`}>{line.courseCode || [line.subjectCode, line.courseNumber].filter(Boolean).join("-")}</td>
              <td className={`${CELL} whitespace-nowrap`}>
                {line.level || <span className="font-semibold text-[#8a6116]">Not set</span>}
              </td>
              <td className={CELL}>{line.title}</td>
              <td className={`${CELL} text-right`}>
                <ClockHours hours={Number(String(line.hours).replace(",", ".")) || 0} />
              </td>
              <td className={CELL}>{line.classType}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

