/**
 * A teacher's card in Export requisitions and Approvals (user, 16 Dec 2026: "improve the UI of
 * the teacher cards", "more reader friendly"): their initials and name, what they teach under it
 * said once, the requisitions as rows with their hours lined up on the right, and an edge in the
 * colour of what the card asks: amber for a choice to make, red for a change in Groups & CRNs.
 */

import { FileCheck2, FilePlus2, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ClockHours } from "@/components/ClockHours";

export type CardTone = "plain" | "attention" | "changed";

const EDGE: Record<CardTone, string> = {
  plain: "before:bg-[#d8dee8]",
  attention: "before:bg-[#e0a526]",
  changed: "before:bg-[#d92d20]",
};

/** "AI" for Antonio Iovino, "SE" for Suzanne El Chehaly Abdelhamid: first and last name. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1][0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function TeacherCard({
  name,
  caption,
  tone = "plain",
  lead,
  aside,
  children,
}: {
  name: string;
  /** Under the name, said once for the whole card: the programme. */
  caption?: ReactNode;
  tone?: CardTone;
  /** Before the initials: the card's own opener, where it has one. */
  lead?: ReactNode;
  /** At the right of the name: the card's figure. */
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li
      data-tone={tone}
      className={`relative overflow-hidden rounded-lg border border-[#e4e8ef] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] before:absolute before:inset-y-0 before:left-0 before:w-1 ${EDGE[tone]}`}
    >
      <div className="flex items-center gap-3 py-3 pl-5 pr-4">
        {lead}
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-[#e8edf3] text-[13px] font-semibold text-[#1f4e79]">
          {initialsOf(name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-5 text-[#101828]">{name}</p>
          {caption ? <p className="mt-0.5 text-xs leading-4 text-[#667085]">{caption}</p> : null}
        </div>
        {aside}
      </div>
      {children ? <div className="divide-y divide-[#eef1f5] border-t border-[#eef1f5]">{children}</div> : null}
    </li>
  );
}

/** Hours and what they are made of, right-aligned so they line up from card to card. */
export function CardFigure({ hours, unit }: { hours: number; unit: string }) {
  return (
    <span className="flex w-24 shrink-0 flex-col items-end leading-tight">
      <ClockHours hours={hours} className="text-[15px] font-semibold text-[#1f4e79]" />
      <span className="text-[11px] text-[#667085]">{unit}</span>
    </span>
  );
}

const PILL = "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold";

const KIND: Record<"new" | "filed", { word: string; Icon: LucideIcon; tone: string }> = {
  new: { word: "New", Icon: FilePlus2, tone: "border-[#b9d0e5] bg-[#f2f7fb] text-[#1f4e79]" },
  filed: { word: "Filed", Icon: FileCheck2, tone: "border-[#d0d5dd] bg-[#f8fafc] text-[#475467]" },
};

/** A requisition to be made, or one already filed. */
export function KindPill({ kind }: { kind: "new" | "filed" }) {
  const { word, Icon, tone } = KIND[kind];
  return (
    <span className={`${PILL} ${tone}`}>
      <Icon size={12} aria-hidden="true" />
      {word}
    </span>
  );
}

/** Groups & CRNs no longer says what was filed: red, on the card it concerns. */
export function ChangedPill() {
  return (
    <span data-changed="" className={`${PILL} border-[#efc9cb] bg-[#fdf3f3] text-[#a6292f]`}>
      <TriangleAlert size={12} aria-hidden="true" />
      Groups &amp; CRNs changed
    </span>
  );
}

/** Something the card says needs reading: amber for what to fill in, red for what changed. */
export function CardNote({ tone, children }: { tone: "attention" | "changed"; children: ReactNode }) {
  const look = tone === "changed" ? "border-[#efc9cb] bg-[#fdf6f6] text-[#912018]" : "border-[#f1d9a6] bg-[#fdf8ec] text-[#7a5a1d]";
  return (
    <div className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-5 ${look}`}>
      <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
