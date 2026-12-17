/**
 * The pages of Settings, in the order the account menu and the page itself list them.
 *
 * One list for both, so the menu can never offer a page the page does not have.
 *
 * Every setting of the apps is a platform administrator's or an owner's, to read as to change
 * (user, 17 Dec 2026: "allow only platform admins/owners to access settings, not the platform
 * specific admin, the full admin thing"): an app's own administrator is offered none of them.
 * Two pages are a person's own and stay everybody's: what their browser holds, and their
 * Claude connection.
 */

import {
  Building2,
  HardDrive,
  KeyRound,
  Layers,
  MessageSquareText,
  MinusCircle,
  SlidersHorizontal,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";

import type { SettingsSection } from "@/routes/toolRoute";

export const SETTINGS_SECTIONS: { section: SettingsSection; label: string; Icon: LucideIcon; adminOnly: boolean }[] = [
  { section: "users", label: "Users", Icon: Users, adminOnly: true },
  // Which pages of Students and Timetables a member, a Head of Department and a Head of
  // Programme see (9 Dec 2026); an administrator's to choose.
  { section: "roles", label: "Roles", Icon: UserCog, adminOnly: true },
  { section: "tokens", label: "API tokens", Icon: KeyRound, adminOnly: true },
  { section: "checks", label: "Checks", Icon: SlidersHorizontal, adminOnly: true },
  // The students' programmes — official names, the codes that mean the same, the courses under
  // each — which placing students and every Program filter read; an administrator's to change.
  { section: "programmes", label: "Programmes", Icon: Layers, adminOnly: true },
  // What the Exempt button offers — "LEA track", "Repeater"; everybody's to read.
  { section: "exemption-reasons", label: "Exemption reasons", Icon: MinusCircle, adminOnly: true },
  // Who the Head of Department is, which every Part Time Sheet is signed with; an administrator's to set.
  { section: "department", label: "Department", Icon: Building2, adminOnly: true },
  // What this browser holds and nobody else does: the portal's names and their history.
  { section: "this-browser", label: "This browser", Icon: HardDrive, adminOnly: false },
  // Connecting Claude to read as you: everybody's own, and it needs nothing installed.
  { section: "claude", label: "Claude", Icon: MessageSquareText, adminOnly: false },
];

/** The pages this person may open, in menu order. */
export function sectionsFor(isAdmin: boolean): typeof SETTINGS_SECTIONS {
  return SETTINGS_SECTIONS.filter((entry) => isAdmin || !entry.adminOnly);
}

/** The page an address names, whoever may open it: a link to one of an administrator's says so to anybody else. */
export function sectionNamed(hash: string): (typeof SETTINGS_SECTIONS)[number] | undefined {
  const written = hash.replace(/^#\/?/, "").split("/").filter(Boolean)[1] ?? "";
  const named = written === "programme-codes" || written === "course-programs" ? "programmes" : written;
  return SETTINGS_SECTIONS.find((entry) => entry.section === named);
}

/** Which page an address names, or the first this person may open when it names none of theirs. */
export function sectionFrom(hash: string, isAdmin: boolean): SettingsSection {
  const written = hash.replace(/^#\/?/, "").split("/").filter(Boolean)[1] ?? "";
  // Programme codes and course programs were two pages; a link to either opens the one.
  const named = written === "programme-codes" || written === "course-programs" ? "programmes" : written;
  const mine = sectionsFor(isAdmin);
  return mine.find((entry) => entry.section === named)?.section ?? mine[0].section;
}
