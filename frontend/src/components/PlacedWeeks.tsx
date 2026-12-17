import { AlertTriangle, Check } from "lucide-react";

import { clockHours } from "@/services/clockHours";
import { PeriodMark } from "@/components/PeriodMark";
import { withWeeksOff, type NotMadeUpCut, type TeachingWeek } from "@/services/coursePlans";
import { hoursOf, type Plan, type PlanClass, type PlanSection } from "@/services/semesterPlans";
import { formatDayAndMonth } from "@/services/weekSchedule";

const LABEL_REM = 10;
const WEEK_REM = 2;
const COMPONENT_ORDER = ["CM", "TD", "TP"];

/** "TD 1" before "TD 2" before "TD 10", lectures before tutorials before labs. */
function byClass(left: PlanSection, right: PlanSection): number {
  const rank = (section: PlanSection) => {
    const at = COMPONENT_ORDER.indexOf(section.component.toUpperCase());
    return at < 0 ? COMPONENT_ORDER.length : at;
  };
  return rank(left) - rank(right) || left.groupLabel.localeCompare(right.groupLabel, undefined, { numeric: true }) || left.crn.localeCompare(right.crn);
}

/**
 * A course's classes on the Semester plan, week by week (user, 17 Dec 2026: the course card's
 * week by week "still showing preferences even though toggle is on semester plan"): a row for
 * each class, the classes placed in each teaching week, and its hours placed against the full
 * hours it is asked, what a period took that the course needn't make up counted as placed (only
 * the Semester plan itself lowers what is asked). Read only: classes are placed on the Semester plan.
 */
export function PlacedWeeks({
  plan,
  courseCode,
  weeks,
  cuts = new Map(),
}: {
  plan: Pick<Plan, "sections" | "classes">;
  courseCode: string;
  weeks: TeachingWeek[];
  /** What a period's shorter sessions took that the course needn't make up: counted as placed. */
  cuts?: Map<string, NotMadeUpCut>;
}) {
  const code = courseCode.trim().toUpperCase();
  const sections = plan.sections.filter((section) => !section.gone && section.courseCode.toUpperCase() === code).sort(byClass);
  if (!sections.length) {
    return <p className="text-sm text-[#667085]">{courseCode} has no class on the Semester plan.</p>;
  }
  if (!weeks.length) {
    return (
      <p className="text-sm text-[#8a6116]">
        The semester&rsquo;s teaching weeks aren&rsquo;t set yet. Set Week 1 and the number of weeks in the Semester plan&rsquo;s settings.
      </p>
    );
  }
  const ids = new Set(sections.map((section) => section.id));
  const classesOf = new Map<string, PlanClass[]>();
  for (const entry of plan.classes) {
    if (!ids.has(entry.sectionId)) continue;
    const key = `${entry.sectionId}|${entry.week}`;
    classesOf.set(key, [...(classesOf.get(key) ?? []), entry]);
  }
  const columns = withWeeksOff(weeks);

  return (
    <div className="overflow-x-auto rounded-lg border border-[#d0d5dd]">
      <table
        aria-label={`${courseCode} on the Semester plan, week by week`}
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
        style={{ minWidth: `${LABEL_REM + columns.length * WEEK_REM}rem` }}
      >
        <thead>
          <tr className="bg-[#f5f7fa] text-[11px] text-[#475467]">
            <th
              scope="col"
              style={{ width: `${LABEL_REM}rem` }}
              className="sticky left-0 z-10 border-b border-r border-[#d0d5dd] bg-[#f5f7fa] px-3 py-1.5 text-left font-semibold uppercase tracking-wide"
            >
              Teaching week
            </th>
            {columns.map((column) =>
              column.off !== undefined ? (
                <th key={`off-${column.off}`} scope="col" title={`Week of ${formatDayAndMonth(column.off)}: no classes`} className="border-b border-[#d0d5dd] bg-[#f2f4f7] px-0 py-1.5 text-center font-normal">
                  <span className="block text-[10px] font-semibold uppercase leading-4 tracking-wide text-[#98a2b3]">Off</span>
                  <span className="block whitespace-nowrap text-[10px] tracking-tight text-[#98a2b3]">{formatDayAndMonth(column.off)}</span>
                </th>
              ) : (
                <th
                  key={column.week.week}
                  scope="col"
                  title={column.week.shorter ? `${column.week.shorter.label}: shorter sessions this week` : undefined}
                  className={`border-b border-[#d0d5dd] px-0 py-1.5 text-center font-semibold ${column.week.shorter ? "bg-[#e6f4f1]" : ""}`}
                >
                  <span className="block leading-4 text-[#171717]">{column.week.week}</span>
                  {column.week.monday ? (
                    <span className="block whitespace-nowrap text-[10px] font-normal tracking-tight text-[#667085]">{formatDayAndMonth(column.week.monday)}</span>
                  ) : null}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {sections.map((section) => {
            const cut = cuts.get(section.id);
            const placed = plan.classes.filter((entry) => entry.sectionId === section.id).reduce((sum, entry) => sum + hoursOf(entry), 0) + (cut?.hours ?? 0);
            const asked = section.hours ?? 0;
            const met = asked > 0 && Math.abs(placed - asked) <= 0.01;
            const over = asked > 0 && placed > asked + 0.01;
            const name = section.groupLabel || section.title;
            return (
              <tr key={section.id}>
                <th scope="row" className="sticky left-0 z-10 border-b border-r border-[#d0d5dd] bg-white px-3 py-2 text-left align-top font-normal">
                  <span className="block font-semibold text-[#344054]">
                    {name}
                    {section.crn ? <span className="ml-1.5 text-xs font-normal tabular-nums text-[#667085]">{section.crn}</span> : null}
                  </span>
                  <span
                    data-placed={section.id}
                    title={cut ? `${clockHours(placed - cut.hours)} placed + ${clockHours(cut.hours)} that ${cut.label} takes: no need to make it up` : undefined}
                    className={`mt-1 flex items-center gap-1 text-sm font-semibold tabular-nums ${met ? "text-[#2e7d55]" : over ? "text-[#a6292f]" : "text-[#8a6116]"}`}
                  >
                    {met ? <Check size={14} aria-hidden="true" /> : over ? <AlertTriangle size={14} aria-hidden="true" /> : null}
                    {clockHours(placed)}
                    {asked > 0 ? ` of ${clockHours(asked)}` : ""}
                    {cut ? <PeriodMark name={cut.icon} size={12} /> : null}
                  </span>
                </th>
                {columns.map((column) => {
                  if (column.off !== undefined) {
                    return <td key={`off-${column.off}`} className="border-b border-[#eef1f5] bg-[#f2f4f7]" />;
                  }
                  const { week } = column;
                  const held = classesOf.get(`${section.id}|${week.week}`) ?? [];
                  const hours = held.reduce((sum, entry) => sum + hoursOf(entry), 0);
                  const said = held.map((entry) => `${formatDayAndMonth(entry.meetsOn)} ${entry.startsAt}–${entry.endsAt}${entry.shortened ? ` (${entry.shortened.label})` : ""}`);
                  return (
                    <td
                      key={week.week}
                      title={held.length ? `${name}, week ${week.week}: ${clockHours(hours)}\n${said.join("\n")}` : `${name}: nothing placed in week ${week.week}`}
                      className={`border-b border-[#eef1f5] px-0.5 py-1 text-center align-middle tabular-nums ${
                        week.holidays.length ? "bg-[#fdf9ee]" : week.shorter ? "bg-[#f1f9f7]" : ""
                      } ${held.length ? "font-semibold text-[#1f4e79]" : "text-[#c8d0da]"}`}
                    >
                      {held.length || "·"}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
