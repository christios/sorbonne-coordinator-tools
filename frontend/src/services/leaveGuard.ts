import { useEffect } from "react";

/**
 * A page holding work not yet saved, and the way out of it (user, 8 Dec 2026: "there is no
 * protection against not clicking save" on Semester settings).
 *
 * The page registers what it does when someone heads elsewhere: it asks "Discard your
 * changes?" and goes on only if told to. The ways out of a page — the sidebar, All apps —
 * pass through `leave`, so they stop and ask instead of dropping the work. Closing or
 * reloading the tab gets the browser's own question.
 */
type Guard = (proceed: () => void) => void;

let current: Guard | null = null;

/** Go on now, or — when a page holds unsaved work — once its owner lets go. */
export function leave(proceed: () => void): void {
  if (current) current(proceed);
  else proceed();
}

/** While `dirty`, ask through `ask` before anyone leaves the page, and before the tab closes. */
export function useLeaveGuard(dirty: boolean, ask: Guard): void {
  useEffect(() => {
    if (!dirty) return;
    const guard: Guard = (proceed) => ask(proceed);
    current = guard;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers ask only when this is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", unload);
    return () => {
      if (current === guard) current = null;
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, ask]);
}
