/**
 * "2h45", "30h", "45 min": hours as a clock says them, never as a decimal (user, 15 Dec 2026:
 * "still seeing 2.8 instead of 2h45"). Nought is "0h". The Semester plan's, Teaching loads'
 * and the requisition figures on Active teachers.
 */
export function clockHours(hours: number): string {
  const minutes = Math.round(hours * 60);
  if (minutes <= 0) return "0h";
  const whole = Math.floor(minutes / 60);
  const rest = minutes % 60;
  // "1,870h30": a thousands comma, as the styled figure has (16 Dec 2026).
  return whole ? `${whole.toLocaleString("en-GB")}h${rest ? String(rest).padStart(2, "0") : ""}` : `${rest} min`;
}
