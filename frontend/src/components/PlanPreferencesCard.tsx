import { KIND_PREFIX, LEVEL_NAME, activeIn, describeLine, type WishTeacher, type Wishes } from "@/services/teacherWishes";

type Line = Wishes["lines"][number];

/** A block of hours, as against a limit on the week: only a block can be for some weeks and not others. */
const isBlock = (line: Line): line is Extract<Line, { kind: "constraint" | "preference" }> =>
  line.kind === "constraint" || line.kind === "preference";

/**
 * The preferences of a class's teacher, in the class's hover on the Semester plan (user, 9 Dec
 * 2026: they showed only in the class dialog and the Preferences tab, so it took a click to see
 * them). The hard constraints first, then the soft ones: the blocks that hold in the week the
 * class is in, then the limits on the week, each with the teacher's reason, and the ones this
 * class breaks said so in red.
 */
export function PlanPreferencesCard({
  teacherName,
  teacher,
  monday,
  broken,
}: {
  /** As Groups & CRNs names the class's teacher; "" for nobody yet. */
  teacherName: string;
  /** Their row of the semester's preferences, if they are on it. */
  teacher: WishTeacher | null;
  /** The Monday of the class's week: a block for some weeks only counts in them. */
  monday: string;
  /** The keys of the preferences this class breaks. */
  broken: ReadonlySet<string>;
}) {
  const name = teacher?.name || teacherName;
  const wishes = teacher?.wishes;
  if (!name) return <p className="mt-2 border-t border-[#eef1f5] pt-2 text-[#667085]">No teacher yet, so no preferences.</p>;
  if (!wishes) {
    return <p className="mt-2 border-t border-[#eef1f5] pt-2 text-[#667085]">{name} hasn&rsquo;t given their preferences for this semester.</p>;
  }
  const all = [...wishes.lines].sort((left, right) => Number(left.level !== "must") - Number(right.level !== "must"));
  const lines = all.filter((line) => !isBlock(line) || activeIn({ ...line, id: line.key, comment: "" }, monday));
  // The rest hold in other weeks only — days away, mostly: counted, by how hard.
  const later = all.filter((line) => !lines.includes(line));
  const hard = later.filter((line) => line.level === "must").length;
  const soft = later.length - hard;
  const elsewhere = [hard ? `${hard} hard` : "", soft ? `${soft} soft` : ""].filter(Boolean).join(" and ");
  return (
    <div data-preferences="" className="mt-2 grid gap-1.5 border-t border-[#eef1f5] pt-2">
      <p className="font-semibold text-[#344054]">
        {name}&rsquo;s preferences{wishes.status === "draft" ? <span className="font-normal text-[#98a2b3]"> (a draft)</span> : null}
      </p>
      {lines.length ? (
        <ul className="grid gap-1" aria-label={`${name}'s preferences`}>
          {lines.map((line) => (
            <li key={line.key} className="flex items-start gap-1.5">
              <span
                className={`mt-px shrink-0 rounded px-1.5 text-[11px] font-semibold leading-[18px] ${
                  line.level === "must" ? "bg-[#fdf3f3] text-[#a6292f]" : "bg-[#fdf6e3] text-[#8a6116]"
                }`}
              >
                {LEVEL_NAME[line.level]}
              </span>
              <span className="min-w-0">
                <span className="text-[#344054]">{describeLine(line).replace(KIND_PREFIX, "")}</span>
                {broken.has(line.key) ? <span className="font-medium text-[#a6292f]"> — this class breaks it</span> : null}
                {line.comment ? <span className="block text-[#667085]">&ldquo;{line.comment}&rdquo;</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[#667085]">{all.length ? "None that hold this week." : "No constraints on the week."}</p>
      )}
      {elsewhere ? (
        <p className="text-[#98a2b3]">
          And {elsewhere} constraint{later.length === 1 ? "" : "s"} in other weeks.
        </p>
      ) : null}
    </div>
  );
}
