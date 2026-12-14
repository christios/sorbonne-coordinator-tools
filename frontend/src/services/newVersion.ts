/**
 * A new version of Coordinator Tools under a page left open.
 *
 * A page opened before a deploy keeps asking for the files of its own version, and the live
 * site holds only the newest: exporting the Semester plan then failed with "Failed to fetch
 * dynamically imported module …/jspdf….js" (14 Dec 2026), the PDF maker being one of the files
 * a page fetches only when it needs it. When such a file cannot be had, the page reloads
 * itself, on the page it was on, and the new version answers the next click.
 *
 * The reload is the browser's own, so unsaved work still asks first (see leaveGuard). Once a
 * minute at most: a file that is really missing shows its error rather than reloading for ever.
 */
const KEY = "coordinator-tools:reloaded-for-new-version";
const ONCE_PER = 60_000;

type Reloadable = Pick<Window, "addEventListener" | "sessionStorage"> & { location: Pick<Location, "reload"> };

export function installNewVersionReload(target: Reloadable = window, now: () => number = () => Date.now()): void {
  target.addEventListener("vite:preloadError", (event: Event) => {
    let last = 0;
    try {
      last = Number(target.sessionStorage.getItem(KEY) || 0);
    } catch {
      // Storage refused: reload all the same, the minute's guard is only a guard.
    }
    if (now() - last < ONCE_PER) return;
    try {
      target.sessionStorage.setItem(KEY, String(now()));
    } catch {
      // As above.
    }
    event.preventDefault();
    target.location.reload();
  });
}
