import {
  BookOpen,
  CalendarDays,
  Clock,
  Coffee,
  Flag,
  GraduationCap,
  Landmark,
  Moon,
  MoonStar,
  PartyPopper,
  Presentation,
  Sparkles,
  Star,
  Sun,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * The icons a period of the Semester settings can be shown by (user, 7 Dec 2026: "allow choose
 * the icon from the settings"): a moon for Ramadan, a book for an exam week. Kept by name, so the
 * server only stores the word; a name it doesn't know, or none, is the clock.
 */
export const PERIOD_ICONS: { name: string; label: string; Icon: LucideIcon }[] = [
  { name: "clock", label: "Clock", Icon: Clock },
  { name: "moon-star", label: "Moon and star", Icon: MoonStar },
  { name: "moon", label: "Moon", Icon: Moon },
  { name: "star", label: "Star", Icon: Star },
  { name: "sun", label: "Sun", Icon: Sun },
  { name: "book-open", label: "Book", Icon: BookOpen },
  { name: "graduation-cap", label: "Graduation cap", Icon: GraduationCap },
  { name: "presentation", label: "Presentation", Icon: Presentation },
  { name: "users", label: "People", Icon: Users },
  { name: "coffee", label: "Coffee", Icon: Coffee },
  { name: "flag", label: "Flag", Icon: Flag },
  { name: "party-popper", label: "Celebration", Icon: PartyPopper },
  { name: "landmark", label: "Landmark", Icon: Landmark },
  { name: "calendar-days", label: "Calendar", Icon: CalendarDays },
  { name: "sparkles", label: "Sparkles", Icon: Sparkles },
];

/** A period's icon by its name: the clock for none, or for a name no longer offered. */
export function periodIcon(name: string | undefined): LucideIcon {
  return PERIOD_ICONS.find((each) => each.name === name)?.Icon ?? Clock;
}
