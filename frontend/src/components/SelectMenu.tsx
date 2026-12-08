import { Popover } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";

import { SemesterTag } from "@/components/SemesterTag";
import { YearPill } from "@/components/YearPill";

export type SelectOption = {
  value: string;
  label: string;
  searchText?: string;
  /** An academic year — "2026-27" — shown as its own pill in front of the label, so the label need not carry it. */
  year?: string;
  /** A semester's short name — "S2" — shown as a square tag in front of the label. */
  short?: string;
  /** A count or short status, shown as a pill beside the label. */
  badge?: string;
  /** "muted" for a badge that means nothing yet — a view nobody has synced. */
  badgeTone?: "accent" | "muted" | "bad";
  /**
   * Where the badge sits. A count or a status reads after the thing it counts; a code —
   * "SCEN-C1" — is what the option is called, and belongs in front of it.
   */
  badgePlacement?: "leading" | "trailing";
  /**
   * A quiet word shown beside the option in the open list only — never in the closed
   * control, where there is room for what was chosen and nothing else. "21 Sep" beside
   * "Week 4" helps choose a week; beside the chosen one it pushed "Week 4" down to "W".
   */
  detail?: string;
  /**
   * What wants attention on this option, counted by kind rather than added up.
   *
   * It was one red number — "9 flagged" — which said that something is wrong nine times
   * and nothing about what. Nine records drifting from admissions and nine hours a student
   * cannot attend are different afternoons' work, and the choice of which cohort to open
   * is often a choice of which kind of work to do.
   */
  flags?: OptionFlag[];
};

export type OptionFlag = {
  key: string;
  count: number;
  /** What it means, since an icon on its own is a shape somebody has to learn. */
  title: string;
  icon: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean | "true" }>;
  /** The colours of the record it belongs to, so the picker matches the pills. */
  className: string;
};

/**
 * The counts, one pill per kind.
 *
 * `columns` holds a place for a kind with nothing to say, which is what the open menu
 * wants: dropping the pill closes the gap and shifts every pill to its right, so the same
 * kind sits somewhere different on each row and the numbers cannot be compared without
 * reading every label — the one thing a column of figures should never ask. A fixed width
 * per column, since a column that resized to its widest row still moves when the data does.
 *
 * The trigger is one row and has nothing to line up with, so it packs them: three columns
 * of air beside a closed picker is space spent saying nothing.
 */
function Flags({ flags, columns = false }: { flags: OptionFlag[]; columns?: boolean }) {
  const shown = columns ? flags : flags.filter((flag) => flag.count > 0);
  if (!shown.length) return null;
  return (
    <span className="ml-1.5 inline-flex shrink-0 items-center gap-1">
      {shown.map((flag) => {
        const Icon = flag.icon;
        if (!flag.count) return <span key={flag.key} aria-hidden="true" className="inline-block w-9" />;
        return (
          <span
            key={flag.key}
            title={`${flag.count} ${flag.title}`}
            className={`inline-flex items-center justify-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums ${columns ? "w-9" : ""} ${flag.className}`}
          >
            <Icon size={10} className="shrink-0" aria-hidden="true" />
            {flag.count}
          </span>
        );
      })}
    </span>
  );
}

/** Every chosen pill, until the control is measured too narrow for them. */
const ALL_PILLS = Number.MAX_SAFE_INTEGER;

/**
 * `fit` in the closed control, where the badge shares one line with the choice: it gives
 * way first, so a phone shows "24272 — the course's own row" and a cut title rather than
 * "24272 — t" beside a whole one.
 */
function Badge({ text, tone, fit = false }: { text: string; tone: SelectOption["badgeTone"]; fit?: boolean }) {
  return (
    <span
      title={fit ? text : undefined}
      className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${fit ? "min-w-0 max-w-[45%] truncate" : "shrink-0"} ${
        tone === "muted" ? "bg-[#eef1f5] text-[#667085]" : tone === "bad" ? "bg-[#fdf3f3] text-[#a6292f]" : "bg-[#e8edf3] text-[#1f4e79]"
      }`}
    >
      {text}
    </span>
  );
}

type MenuPlacement = { side: "top" | "bottom"; maxHeight: number };

const MENU_GAP = 6;
const MENU_MAX_HEIGHT = 256;

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  trailing?: React.ReactNode;
  multiple?: boolean;
  /** What one selected thing is called, for the "3 codes selected" summary. */
  itemNoun?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  /**
   * "tinted" marks a control that chooses *how* rather than *what* — the condition beside a
   * field, say — so two dropdowns side by side do not read as two of the same thing.
   */
  variant?: "default" | "tinted";
  /**
   * Let a chosen value too long for the button wrap onto a second line.
   *
   * The button is otherwise a fixed height and the value ends in an ellipsis, which on a
   * field sized to its content is how you lose the end of a course title.
   */
  wrap?: boolean;
  /**
   * False when the page shows the chosen values itself, beside the control: the trigger
   * then only says what pressing it does, rather than repeating them.
   */
  showSelection?: boolean;
  /**
   * Which edge of the trigger a menu wider than it lines up with. Centred unless said —
   * "start" for a menu whose rows are read from the left, like the cohort picker's.
   */
  align?: "start" | "center" | "end";
  /**
   * "small" for a control inside a table cell or a narrow column — a sub-row's major — where
   * the full-height field would make every row twice as tall as its neighbours.
   */
  size?: "default" | "small";
  /** Open as soon as it appears: the first thing to do on the screen it is on. */
  defaultOpen?: boolean;
};

/** Which side of its trigger a menu opens on, and how tall it may be there. */
function measurePlacement(trigger: HTMLElement | null): MenuPlacement {
  const box = trigger?.getBoundingClientRect();
  const availableAbove = Math.max(0, (box?.top ?? 0) - MENU_GAP);
  const availableBelow = Math.max(0, window.innerHeight - (box?.bottom ?? window.innerHeight) - MENU_GAP);
  return chooseMenuPlacement({ availableAbove, availableBelow });
}

export function SelectMenu({ label, value, onChange, options, placeholder, trailing, multiple = false, itemNoun = "item", searchable = false, searchPlaceholder = "Search options", disabled = false, required = false, variant = "default", wrap = false, showSelection = true, align = "center", size = "default", defaultOpen = false }: Props) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const selectedValues = multiple ? value.split("\n").filter(Boolean) : [value];
  const selected = options.filter((option) => selectedValues.includes(option.value));
  // The values themselves, not a count: "FY, L1" says what the filter is doing, and
  // "2 values selected" makes a coordinator open it to find out.
  /*
   * On one line, always: every pill the control has room for, the rest in "+N". Nothing is
   * folded while there is space for it — only a pill that would not fit, measured where the
   * control is drawn, so a wide column shows "3 4 5 6" and a narrow one "3 4 +2".
   */
  const pillsRef = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(ALL_PILLS);
  const [room, setRoom] = useState(0);
  const chosenKey = selectedValues.join("\n");
  const showing = Math.min(fit, selected.length);
  // A different choice: start again from all of them, before it is drawn.
  const [fitFor, setFitFor] = useState(chosenKey);
  if (fitFor !== chosenKey) {
    setFitFor(chosenKey);
    setFit(ALL_PILLS);
  }
  // How wide the control was when it last had to fold a pill away.
  const foldedAt = useRef(0);
  useEffect(() => {
    const held = pillsRef.current;
    if (!held || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => {
      const now = held.clientWidth;
      // Wider than when a pill was folded: try them all again. Narrower: the check below folds
      // another. Only on growth, so a control as wide as its pills does not unfold, fold,
      // unfold forever — and against the fold, so a table settling after the fold still counts.
      if (now > foldedAt.current + 1) setFit(ALL_PILLS);
      setRoom(now);
    });
    watch.observe(held);
    return () => watch.disconnect();
  }, [multiple, selected.length]);
  useLayoutEffect(() => {
    const held = pillsRef.current;
    if (held && showing > 1 && held.scrollWidth > held.clientWidth + 1) {
      foldedAt.current = held.clientWidth;
      setFit(showing - 1);
    }
  }, [showing, room, chosenKey]);
  const selectedLabel = multiple ? placeholder : (selected[0]?.label ?? placeholder);
  const normalizedQuery = normalizeSearch(query);
  const visibleOptions = searchable
    ? normalizedQuery ? options.filter((option) => normalizeSearch(`${option.short ?? ""} ${option.label} ${option.year ?? ""} ${option.searchText ?? ""}`).includes(normalizedQuery)) : options.slice(0, 50)
    : options;
  const hasMoreSearchResults = searchable && !normalizedQuery && options.length > visibleOptions.length;

  /*
   * Shift-click ticks a run (user, 8 Dec 2026: "allow shift tick for faster ticking"): every
   * option from the one pressed last to this one, as the list stands on screen, takes the
   * state this one takes — ticked, or not.
   */
  const anchor = useRef<string | null>(null);
  const toggleOption = (option: SelectOption, run = false) => {
    if (!multiple) {
      onChange(option.value);
      setIsOpen(false);
      return;
    }
    const ticking = !selectedValues.includes(option.value);
    const order = visibleOptions.map((each) => each.value);
    const from = run && anchor.current !== null ? order.indexOf(anchor.current) : -1;
    const to = order.indexOf(option.value);
    anchor.current = option.value;
    if (from >= 0 && to >= 0 && from !== to) {
      const span = order.slice(Math.min(from, to), Math.max(from, to) + 1).filter(Boolean);
      const kept = ticking ? selectedValues : selectedValues.filter((item) => !span.includes(item));
      const added = ticking ? span.filter((item) => !selectedValues.includes(item)) : [];
      onChange([...kept, ...added].join("\n"));
      return;
    }
    const next = ticking ? [...selectedValues, option.value] : selectedValues.filter((item) => item !== option.value);
    onChange(next.join("\n"));
  };

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      anchor.current = null;
    }
  }, [isOpen]);

  /*
   * Close when the pointer goes down anywhere else.
   *
   * Radix's own dismissal does this, but it stops working once the menu is opened from
   * inside another portal — the dialog that composes a new view is one, and there the menu
   * stayed open however far away you clicked. Rather than depend on how two portals
   * interact, the menu watches for itself.
   */
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      // The trigger toggles itself, and a click on an option is a choice, not a dismissal.
      if (triggerRef.current?.contains(target) || contentRef.current?.contains(target)) return;
      setPlacement(null);
      setIsOpen(false);
    };
    // On the next tick, so the press that opened the menu does not also close it.
    const armed = setTimeout(() => document.addEventListener("pointerdown", closeOnOutsidePointer));
    return () => {
      clearTimeout(armed);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
    };
  }, [isOpen]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setPlacement(null);
      setIsOpen(false);
      return;
    }
    setPlacement(measurePlacement(triggerRef.current));
    setIsOpen(true);
  };

  // Opened without a click (defaultOpen): measure the room around it once it is drawn, as a
  // click would have. Without this the list had no height limit, ran off the page and could
  // not be scrolled.
  useLayoutEffect(() => {
    if (isOpen && !placement && triggerRef.current) setPlacement(measurePlacement(triggerRef.current));
  }, [isOpen, placement]);

  return (
    <Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
    <div className="relative">
      <Popover.Trigger asChild>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-required={required || undefined}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        disabled={disabled}
        className={`flex ${
          size === "small"
            ? `${(multiple && selected.length) || wrap ? "min-h-7" : "h-7"} px-2 py-0.5 text-xs ${trailing ? "pr-16" : "pr-6"}`
            : `${(multiple && selected.length) || wrap ? "min-h-10" : "h-10"} px-3 py-2 ${trailing ? "pr-20" : "pr-10"}`
        } w-full items-center rounded-md border text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[#d7e5f3] disabled:cursor-not-allowed disabled:bg-[#f7f8fa] disabled:text-[#98a2b3] ${
          variant === "tinted"
            ? "border-[#cfe0ee] bg-[#eef4fa] font-semibold text-[#1f4e79] hover:border-[#9fbfdc] hover:bg-[#e4eef7] focus:border-[#1f4e79]"
            : "border-[#b7bec8] bg-white font-normal text-[#344054] hover:border-[#98a2b3] hover:bg-[#f8fafc] focus:border-[#1f4e79]"
        }`}
      >
        <span className={`flex min-w-0 flex-1 items-center ${(selected.length || value) && showSelection ? "" : "text-[#667085]"}`}>
          {multiple && selected.length && showSelection ? (
            /*
             * Each chosen value as a pill, so the control shows what it is doing at a
             * glance rather than as a sentence to read. Those that do not fit fold into
             * one "+N" pill and the full list sits in the tooltip.
             */
            <span
              ref={pillsRef}
              // As wide as the control, not as its pills: a wider control is then seen and unfolds them.
              className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden"
              title={`${selected.length} ${itemNoun}${selected.length === 1 ? "" : "s"}: ${selected.map((option) => option.label).join(", ")}`}
            >
              {selected.slice(0, showing).map((option) => (
                <span
                  key={option.value}
                  className="inline-flex max-w-[10rem] shrink-0 items-center truncate rounded-full bg-[#e8edf3] px-2 py-0.5 text-xs font-semibold text-[#1f4e79]"
                >
                  {option.label}
                </span>
              ))}
              {selected.length > showing ? (
                <span className="inline-flex shrink-0 items-center rounded-full bg-[#eef1f5] px-2 py-0.5 text-xs font-semibold tabular-nums text-[#667085]">
                  +{selected.length - showing}
                </span>
              ) : null}
            </span>
          ) : (
            <span className={`flex min-w-0 items-center gap-2 ${wrap ? "whitespace-normal break-words" : "truncate"}`}>
              {selected.length === 1 && selected[0].badge !== undefined && selected[0].badgePlacement === "leading" ? (
                <Badge text={selected[0].badge} tone={selected[0].badgeTone} />
              ) : null}
              {/* The semester's tag and the year in front of the name, as the open list has them. */}
              {selected.length === 1 && selected[0].short ? <SemesterTag short={selected[0].short} /> : null}
              {selected.length === 1 && selected[0].year ? <YearPill year={selected[0].year} /> : null}
              {selectedLabel}
            </span>
          )}
          {selected.length === 1 && selected[0].badge !== undefined && selected[0].badgePlacement !== "leading" ? (
            <Badge text={selected[0].badge} tone={selected[0].badgeTone} fit />
          ) : null}
          {selected.length === 1 && selected[0].flags ? <Flags flags={selected[0].flags} /> : null}
        </span>
      </button>
      </Popover.Trigger>
      <ChevronDown aria-hidden="true" size={size === "small" ? 13 : 17} className={`pointer-events-none absolute ${trailing ? "right-10" : size === "small" ? "right-1.5" : "right-3"} top-1/2 -translate-y-1/2 text-[#667085] transition-transform ${isOpen ? "rotate-180" : ""}`} />
      {trailing}
      <Popover.Portal>
      {isOpen ? (
        <Popover.Content ref={contentRef} role="listbox" aria-label={label} side={placement?.side ?? "bottom"} align={align} sideOffset={MENU_GAP} avoidCollisions={false} data-select-menu-placement={placement?.side ?? "bottom"} style={{ minWidth: "var(--radix-popover-trigger-width)", maxWidth: "min(36rem, calc(100vw - 2rem))", ...(placement ? { maxHeight: placement.maxHeight } : {}) }} className="z-[100] isolate overflow-y-auto rounded-lg border border-[#d9dee7] bg-white p-1 opacity-100 shadow-lg outline-none">
          {searchable ? <input aria-label={`Search ${label}`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} className="mb-1 h-9 w-full rounded-md border border-[#b7bec8] px-3 text-sm font-normal focus:border-[#1f4e79] focus:outline-none focus:ring-2 focus:ring-[#d7e5f3]" autoFocus /> : null}
          {hasMoreSearchResults ? <p className="px-3 pb-1 pt-2 text-sm text-[#667085]">Showing the first {visibleOptions.length} of {options.length}. Type to search them all.</p> : null}
          {visibleOptions.map((option) => (
            <button
              type="button"
              role="option"
              aria-selected={selectedValues.includes(option.value)}
              key={option.value || "blank"}
              // Shift held: no text selection across the list, and the run is ticked.
              onMouseDown={(event) => {
                if (event.shiftKey) event.preventDefault();
              }}
              onClick={(event) => toggleOption(option, event.shiftKey)}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-normal transition-colors ${selectedValues.includes(option.value) ? "bg-[#e8edf3] font-semibold text-[#1f4e79]" : "text-[#344054] hover:bg-[#f7f8fa]"}`}
            >
              {multiple ? <span aria-hidden="true" className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selectedValues.includes(option.value) ? "border-[#1f4e79] bg-[#1f4e79] text-white" : "border-[#98a2b3] bg-white"}`}>{selectedValues.includes(option.value) ? "✓" : ""}</span> : null}
              {option.badge !== undefined && option.badgePlacement === "leading" ? (
                <Badge text={option.badge} tone={option.badgeTone} />
              ) : null}
              {/* The semester's tag, then the year, in front of the name: a column down the list. */}
              {option.short ? <SemesterTag short={option.short} /> : null}
              {option.year ? <YearPill year={option.year} /> : null}
              {/* Wrapped, never clipped: an option a coordinator cannot read is one they cannot choose. */}
              <span className="min-w-0 flex-1 whitespace-normal break-words">{option.label}</span>
              {option.badge !== undefined && option.badgePlacement !== "leading" ? (
                <Badge text={option.badge} tone={option.badgeTone} />
              ) : null}
              {option.detail ? <span className="shrink-0 text-xs font-normal tabular-nums text-[#98a2b3]">{option.detail}</span> : null}
              {option.flags ? <Flags flags={option.flags} columns /> : null}
            </button>
          ))}
          {!visibleOptions.length ? <p className="px-3 py-2 text-sm text-[#667085]">No options match your search.</p> : null}
        </Popover.Content>
      ) : null}
      </Popover.Portal>
    </div>
    </Popover.Root>
  );
}

function chooseMenuPlacement({ availableAbove, availableBelow }: { availableAbove: number; availableBelow: number }): MenuPlacement {
  if (availableBelow >= MENU_MAX_HEIGHT || availableBelow >= availableAbove) return { side: "bottom", maxHeight: Math.min(MENU_MAX_HEIGHT, availableBelow) };
  return { side: "top", maxHeight: Math.min(MENU_MAX_HEIGHT, availableAbove) };
}

function normalizeSearch(value: string) {
  return value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");
}
