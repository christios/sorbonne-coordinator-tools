import { describe, expect, it, vi } from "vitest";

import { installNewVersionReload } from "@/services/newVersion";

/** A window of our own: events, a session's storage, and a reload to count. */
function fakeWindow() {
  const events = new EventTarget();
  const stored = new Map<string, string>();
  const reload = vi.fn();
  const target = {
    addEventListener: events.addEventListener.bind(events),
    sessionStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    } as unknown as Storage,
    location: { reload },
  };
  const failLoad = () => {
    const event = new Event("vite:preloadError", { cancelable: true });
    events.dispatchEvent(event);
    return event;
  };
  return { target, reload, failLoad };
}

describe("a page left open across a deploy (14 Dec 2026)", () => {
  it("reloads itself when a file it fetches on demand is gone, and keeps the error from showing", () => {
    const { target, reload, failLoad } = fakeWindow();
    installNewVersionReload(target as unknown as Window, () => 1_000_000);

    const event = failLoad();

    expect(reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("reloads once a minute at most, so a file really missing shows its error", () => {
    const { target, reload, failLoad } = fakeWindow();
    let clock = 1_000_000;
    installNewVersionReload(target as unknown as Window, () => clock);

    failLoad();
    clock += 30_000;
    const again = failLoad();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(again.defaultPrevented).toBe(false);

    clock += 31_000;
    failLoad();
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
