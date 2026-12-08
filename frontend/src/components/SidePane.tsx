import { Menu, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

export type SidePaneItem = {
  id: string;
  name: string;
  icon: LucideIcon;
  /** Pages that belong together. A new one starts a fresh label in the pane. */
  group?: string;
  /** A small mark in the icon's corner: the sync arrows on the pages Portal sync fills. */
  badge?: LucideIcon;
};

/**
 * The left pane, shared by the app picker and by any tool that has more than one page.
 * One component so the two never drift apart: the same width, the same type, the same
 * hover, and the same footer slot for whatever belongs at the bottom.
 *
 * Below `lg` it is a drawer instead: the screen belongs to the content, and a button at the
 * foot of it — saying which page this is — opens the menu over it. It used to hide there
 * with nothing in its place, so a phone could open a page and never reach another.
 */
export function SidePane({
  label,
  heading,
  items,
  activeId,
  onSelect,
  footer,
}: {
  label: string;
  heading: string;
  items: SidePaneItem[];
  /** Left undefined by the app picker, which has nothing open yet. */
  activeId?: string;
  onSelect: (id: string) => void;
  footer?: ReactNode;
}) {
  /*
   * Collapsed, the pane keeps its icons and gives up its words.
   *
   * Not hidden altogether: a screen with no navigation on it is a screen you cannot leave
   * without the browser's back button. Sixty-four pixels of icons is enough to move
   * around and little enough to give a wide table or a week-wide timetable the room it
   * was asking for.
   */
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const current = items.find((item) => item.id === activeId);
  useEffect(() => {
    if (!drawer) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [drawer]);

  /*
   * Two kinds of line, and only two (user, 8 Dec 2026): a family's label in small grey
   * capitals, which is never pressed, and a page, which always is — every page the same
   * row with its icon, the first of a family included. Pages used to hang indented under
   * the first page of their family, and that first page, flush left above them, read as a
   * heading: people did not know it could be opened.
   */
  const list = (narrow: boolean, picked: () => void = () => {}) =>
    items.map((item, index) => {
      const Icon = item.icon;
      const Badge = item.badge;
      const active = item.id === activeId;
      const startsGroup = Boolean(item.group) && item.group !== items[index - 1]?.group;
      return (
        <div key={item.id} className="contents">
          {startsGroup ? (
            narrow ? (
              // Narrowed to its icons, a family is a hairline above its first page.
              index > 0 ? <hr className="mx-2 my-1 border-[#edf0f4]" aria-hidden="true" /> : null
            ) : (
              <p className="px-3 pb-0.5 pt-3 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">{item.group}</p>
            )
          ) : null}
          <button
            type="button"
            onClick={() => {
              onSelect(item.id);
              picked();
            }}
            title={item.name}
            aria-current={active ? "page" : undefined}
            className={`group flex items-center rounded-md text-left ${narrow ? "justify-center px-2 py-2" : "gap-3 px-3 py-1 text-sm"} ${
              active ? "bg-[#e8edf3] font-semibold text-[#1f4e79]" : "font-medium text-[#424956] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
            }`}
          >
            <span className="relative inline-flex shrink-0">
              <Icon size={narrow ? 17 : 16} className="text-[#1f4e79]" aria-hidden="true" />
              {Badge ? (
                // Cut out of the row's own colour, as it stands: open, hovered or at rest.
                <span
                  className={`absolute -bottom-1 -right-1.5 inline-flex rounded-full p-px ${active ? "bg-[#e8edf3]" : "bg-white group-hover:bg-[#f2f7fb]"}`}
                  aria-hidden="true"
                >
                  <Badge size={10} strokeWidth={3} className="text-[#1f4e79]" />
                </span>
              ) : null}
            </span>
            {narrow ? <span className="sr-only">{item.name}</span> : <span className="truncate">{item.name}</span>}
          </button>
        </div>
      );
    });

  return (
    <>
      <aside
        aria-label={label}
        className={`hidden shrink-0 flex-col border-r border-[#d9dee7] bg-white lg:flex ${collapsed ? "w-16" : "w-64"}`}
      >
        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-3">
          <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between"} pb-1 pt-2`}>
            {collapsed ? null : (
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">{heading}</p>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((open) => !open)}
              aria-label={collapsed ? "Widen the menu" : "Narrow the menu"}
              aria-expanded={!collapsed}
              title={collapsed ? "Widen the menu" : "Narrow the menu to its icons"}
              className="rounded-md p-1.5 text-[#8a94a4] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
            >
              {collapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
            </button>
          </div>
          {list(collapsed)}
        </nav>

        {footer && !collapsed ? <div className="shrink-0 border-t border-[#edf0f4] p-3">{footer}</div> : null}
      </aside>

      {/* Below `lg`: where you are, and the way to everywhere else, at the foot of the screen. */}
      <button
        type="button"
        onClick={() => setDrawer(true)}
        aria-label={`Open the ${heading} menu`}
        aria-expanded={drawer}
        className="fixed bottom-4 left-3 z-40 inline-flex max-w-[70vw] items-center gap-2 rounded-full border border-[#d9dee7] bg-white/95 px-3.5 py-2 text-sm font-semibold text-[#1f4e79] shadow-lg backdrop-blur lg:hidden"
      >
        <Menu size={16} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{current?.name ?? heading}</span>
      </button>
      {drawer ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={label}>
          <button
            type="button"
            aria-label="Close the menu"
            onClick={() => setDrawer(false)}
            className="absolute inset-0 bg-[#101828]/30"
          />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between px-3 pb-1 pt-3">
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">{heading}</p>
              <button
                type="button"
                onClick={() => setDrawer(false)}
                aria-label="Close the menu"
                className="rounded-md p-1.5 text-[#8a94a4] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-3 pt-0">
              {list(false, () => setDrawer(false))}
            </nav>
            {footer ? <div className="shrink-0 border-t border-[#edf0f4] p-3">{footer}</div> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
