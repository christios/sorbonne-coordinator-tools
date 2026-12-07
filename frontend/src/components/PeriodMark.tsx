import { periodIcon } from "@/components/periodIcons";

/** A period's icon, as its semester's settings chose it (7 Dec 2026): the clock for none. */
export function PeriodMark({ name, size = 14, className = "" }: { name: string | undefined; size?: number; className?: string }) {
  const Icon = periodIcon(name);
  return <Icon size={size} className={className} aria-hidden="true" />;
}
