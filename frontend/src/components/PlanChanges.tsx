import { AlertTriangle, ArrowRight, Hourglass, Link2, RefreshCw, type LucideIcon } from "lucide-react";

import { classNamed, type PlanEffect, type PlanTouch } from "@/services/planImpact";

const LOOK: Record<PlanEffect, { icon: LucideIcon; tone: string; edge: string }> = {
  stranded: { icon: AlertTriangle, tone: "text-[#a6292f]", edge: "border-[#f0c9cb] bg-[#fdf3f3]" },
  waits: { icon: Hourglass, tone: "text-[#7a5410]", edge: "border-[#f1dfb5] bg-[#fdf8ec]" },
  moves: { icon: ArrowRight, tone: "text-[#1f4e79]", edge: "border-[#cfdcea] bg-[#f2f7fb]" },
  shared: { icon: Link2, tone: "text-[#1f4e79]", edge: "border-[#cfdcea] bg-[#f2f7fb]" },
  changes: { icon: RefreshCw, tone: "text-[#344054]", edge: "border-[#e4e8ef] bg-[#fbfcfe]" },
};
const ORDER: PlanEffect[] = ["stranded", "waits", "moves", "shared", "changes"];

/**
 * The placed classes a change reaches, by what happens to them: what happens said once, in a box
 * coloured by how much it matters, and the classes it happens to under it, each with what it has
 * on the calendar (user, 18 Dec 2026). Red is a class left on the calendar with no row.
 */
export function PlanChanges({ touches }: { touches: PlanTouch[] }) {
  const boxes: { effect: PlanEffect; says: string[]; touches: PlanTouch[] }[] = [];
  for (const effect of ORDER) {
    for (const each of touches.filter((touch) => touch.effect === effect)) {
      const box = boxes.find((held) => held.effect === effect && held.says.join("\n") === each.says.join("\n"));
      if (box) box.touches.push(each);
      else boxes.push({ effect, says: each.says, touches: [each] });
    }
  }
  return (
    <div className="mt-3 max-h-[50vh] space-y-2 overflow-y-auto pr-1">
      {boxes.map((box) => {
        const look = LOOK[box.effect];
        const Icon = look.icon;
        return (
          <section key={`${box.effect}:${box.says.join("|")}:${box.touches[0].section.id}`} className={`rounded-md border px-3 py-2.5 ${look.edge}`}>
            <ul className="space-y-1">
              {box.touches.map((each) => (
                <li key={each.section.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-semibold text-[#171717]">{classNamed(each.section)}</span>
                  {each.section.crn ? <span className="text-xs tabular-nums text-[#667085]">CRN {each.section.crn}</span> : null}
                  {/* A count, not hours: the row's pill counts as placed what a period took that the course needn't make up. */}
                  <span className="ml-auto text-xs tabular-nums text-[#667085]">
                    {each.classes} class{each.classes === 1 ? "" : "es"} on the calendar
                  </span>
                </li>
              ))}
            </ul>
            <div className={`mt-1.5 flex gap-1.5 text-[13px] leading-5 ${look.tone}`}>
              <Icon size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                {box.says.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
