/**
 * Hours on screen as a clock says them, styled (user, 16 Dec 2026: "1870h30" was "too ugly"):
 * the hours at the figure's own size, with a thousands comma; a small, quieter "h"; the minutes
 * a step smaller — "1,870 h 30". The unit and minutes keep the figure's colour, only fainter, so
 * a red or amber figure stays red or amber. Its words are the text form's, clockHours(): copied
 * or read aloud it is "1,870h30".
 */
import { clockHours } from "@/services/clockHours";

export function ClockHours({ hours, className = "" }: { hours: number; className?: string }) {
  const minutes = Math.round(hours * 60);
  const whole = Math.floor(Math.max(0, minutes) / 60);
  const rest = Math.max(0, minutes) % 60;
  const unit = "ml-px text-[0.75em] font-normal opacity-60";
  return (
    <span className={`whitespace-nowrap tabular-nums ${className}`} data-hours={clockHours(hours)}>
      {whole || !rest ? (
        <>
          {whole.toLocaleString("en-GB")}
          <span className={unit}>h</span>
          {rest ? <span className="text-[0.8em] opacity-80">{String(rest).padStart(2, "0")}</span> : null}
        </>
      ) : (
        <>
          {rest}
          <span className={unit}> min</span>
        </>
      )}
    </span>
  );
}
