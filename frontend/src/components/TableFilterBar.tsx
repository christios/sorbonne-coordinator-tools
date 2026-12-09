import { FunnelPlus, FunnelX, Keyboard, List, Search, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";

import { DateField } from "@/components/DateField";
import { SelectMenu } from "@/components/SelectMenu";
import {
  DEFAULT_OPERATORS,
  OPERATORS,
  determineNewOperator,
  type ColumnOption,
  type FilterModel,
} from "@/services/tableFilter";
import type { ColumnMeta } from "@/services/studentColumns";

/**
 * Column filters as a row of chips, after the Aralytics call-reports table.
 *
 * Each chip reads as a sentence — subject, operator, value — and each of the three parts
 * is its own control, so changing "is" to "is not" does not mean rebuilding the filter.
 * The operators on offer come from the column's kind, and the operator moves between its
 * singular and plural form on its own as values are added or removed.
 */
export function TableFilterBar<C extends ColumnMeta>({
  columns,
  filters,
  optionsFor,
  onChange,
  hidden,
  onReveal,
}: {
  /** Every column of the table, shown or not; `hidden` says which are not. */
  columns: C[];
  filters: FilterModel[];
  optionsFor: (column: C) => ColumnOption[];
  onChange: (filters: FilterModel[]) => void;
  hidden?: ReadonlySet<string>;
  /**
   * Called when a filter is added on a hidden column, so the page can show it. A question
   * asked about a value nobody can see is answered by bringing the value into view.
   */
  onReveal?: (columnId: string) => void;
}) {
  const used = new Set(filters.map((filter) => filter.columnId));
  const spare = columns.filter((column) => !used.has(column.id));

  const replace = (columnId: string, next: Partial<FilterModel>) =>
    onChange(
      filters.map((filter) => (filter.columnId === columnId ? { ...filter, ...next } : filter)),
    );

  const add = (column: C) => {
    if (hidden?.has(column.id)) onReveal?.(column.id);
    onChange([
      ...filters,
      {
        columnId: column.id,
        type: column.type,
        operator: DEFAULT_OPERATORS[column.type].single,
        values: [],
      },
    ]);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {filters.map((filter) => {
        const column = columns.find((candidate) => candidate.id === filter.columnId);
        if (!column) return null;
        return (
          <FilterChip
            key={filter.columnId}
            column={column}
            filter={filter}
            options={optionsFor(column)}
            onOperator={(operator) => replace(filter.columnId, { operator })}
            onValues={(values) =>
              replace(filter.columnId, {
                values,
                operator: determineNewOperator(filter.type, filter.values, values, filter.operator),
              })
            }
            onRemove={() =>
              onChange(filters.filter((kept) => kept.columnId !== filter.columnId))
            }
          />
        );
      })}

      {spare.length ? (
        <AddFilter columns={spare} hidden={hidden} onAdd={add} hasFilters={filters.length > 0} />
      ) : null}

      {filters.length ? (
        <button
          type="button"
          onClick={() => onChange([])}
          aria-label="Clear filters"
          title="Clear all filters"
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#b7bec8] bg-white text-[#344054] hover:border-[#e5b7b9] hover:bg-[#fdf3f3] hover:text-[#a6292f]"
        >
          <FunnelX size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function AddFilter<C extends ColumnMeta>({
  columns,
  hidden,
  onAdd,
  hasFilters,
}: {
  columns: C[];
  hidden?: ReadonlySet<string>;
  onAdd: (column: C) => void;
  hasFilters: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const shown = columns.filter((column) => matching(column.displayName, query));

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={hasFilters ? "Add filter" : "Filter"}
          title={hasFilters ? "Add a filter" : "Filter the table"}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-dashed border-[#b7bec8] text-[#344054] hover:bg-[#f8fafc]"
        >
          {/* The funnel with a plus, as a spreadsheet draws it: the shape says it without the word. */}
          <FunnelPlus size={16} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[100] w-56 rounded-md border border-[#d9dee7] bg-white p-1 shadow-lg"
        >
          <MenuSearch value={query} onChange={setQuery} label="Search the columns" />
          {!shown.length ? <p className="px-2.5 py-1.5 text-sm text-[#667085]">No column by that name.</p> : null}
          <ul className="max-h-80 overflow-y-auto">
            {shown.map((column) => (
              <li key={column.id}>
                <button
                  type="button"
                  onClick={() => {
                    onAdd(column);
                    setOpen(false);
                  }}
                  className="flex w-full items-baseline justify-between gap-2 rounded px-2.5 py-1.5 text-left text-sm text-[#344054] hover:bg-[#f2f7fb]"
                >
                  <span className="min-w-0">
                    {column.displayName}
                    {column.hint ? <span className="block text-[11px] leading-4 text-[#667085]">{column.hint}</span> : null}
                  </span>
                  {/* Hidden columns are offered too; picking one shows it, and this says so. */}
                  {hidden?.has(column.id) ? <span className="text-[11px] text-[#98a2b3]">hidden · will show</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function FilterChip<C extends ColumnMeta>({
  column,
  filter,
  options,
  onOperator,
  onValues,
  onRemove,
}: {
  column: C;
  filter: FilterModel;
  options: ColumnOption[];
  onOperator: (operator: string) => void;
  onValues: (values: string[]) => void;
  onRemove: () => void;
}) {
  const operators = Object.keys(OPERATORS[filter.type]);

  return (
    <span className="inline-flex items-stretch overflow-hidden rounded-md border border-[#cfe0ef] bg-white text-sm">
      <span className="flex items-center bg-[#f2f7fb] px-2.5 py-1.5 font-semibold text-[#1f4e79]" title={column.hint}>
        {column.displayName}
      </span>

      <span className="border-l border-[#cfe0ef]">
        <ChipMenu label={`${column.displayName} operator`} value={filter.operator}>
          {(close, query) =>
            operators.filter((operator) => matching(operator, query)).map((operator) => (
              <button
                key={operator}
                type="button"
                onClick={() => {
                  onOperator(operator);
                  close();
                }}
                className={`w-full rounded px-2.5 py-1.5 text-left text-sm hover:bg-[#f2f7fb] ${
                  operator === filter.operator ? "font-semibold text-[#1f4e79]" : "text-[#344054]"
                }`}
              >
                {operator}
              </button>
            ))
          }
        </ChipMenu>
      </span>

      <span className="flex items-center border-l border-[#cfe0ef] px-1.5">
        <ChipValue column={column} filter={filter} options={options} onValues={onValues} />
      </span>

      <button
        type="button"
        aria-label={`Remove the ${column.displayName} filter`}
        onClick={onRemove}
        className="flex items-center border-l border-[#cfe0ef] px-2 text-[#98a2b3] hover:bg-[#fdf3f3] hover:text-[#a6292f]"
      >
        <X size={13} aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * The search box every menu of the filters opens with (user, 8 Dec 2026: "every dropdown in
 * the options for the filters has a search field"), focused, so a menu is typed into at once.
 */
function MenuSearch({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <label className="relative mb-1 block">
      <span className="sr-only">{label}</span>
      <Search size={13} className="pointer-events-none absolute left-2 top-2 text-[#98a2b3]" aria-hidden="true" />
      <input
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search"
        className="w-full rounded border border-[#d0d5dd] py-1 pl-7 pr-2 text-sm focus:border-[#1f4e79] focus:outline-none"
      />
    </label>
  );
}

const matching = (words: string, query: string) => words.toLowerCase().includes(query.trim().toLowerCase());

/** The middle of a chip: a label that opens a small menu under it. */
function ChipMenu({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: (close: () => void, query: string) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className="h-full px-2.5 py-1.5 text-[#667085] hover:bg-[#f8fafc]"
        >
          {value}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[100] w-56 rounded-md border border-[#d9dee7] bg-white p-1 shadow-lg"
        >
          <MenuSearch value={query} onChange={setQuery} label={`Search ${label}`} />
          {children(() => setOpen(false), query)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The value end of a chip, which is a different control for each kind of column.
 *
 * `is between` wants two values and `is` wants one, so the number of inputs follows the
 * operator's target rather than the column.
 */
function ChipValue<C extends ColumnMeta>({
  column,
  filter,
  options,
  onValues,
}: {
  column: C;
  filter: FilterModel;
  options: ColumnOption[];
  onValues: (values: string[]) => void;
}) {
  const pair = OPERATORS[filter.type][filter.operator]?.target === "multiple";
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");

  /*
   * Every chip can be typed into rather than chosen from (user, 8 Dec 2026: "I always want the
   * option to have the small keyboard in case I want to type by hand"). A list chip takes its
   * values typed, a comma or a new line between — a pasted column of CRNs works — each matched
   * to the list's own spelling where it is on it.
   */
  if (column.type === "option" || column.type === "multiOption") {
    if (typing) {
      const read = (text: string) =>
        text
          .split(/[,;\n\t]+/)
          .map((each) => each.trim())
          .filter(Boolean)
          .map((each) => options.find((option) => option.value.toLowerCase() === each.toLowerCase())?.value ?? each);
      return (
        <span className="flex items-center gap-1 py-0.5">
          <input
            aria-label={`${column.displayName} values, typed`}
            value={typed}
            autoFocus
            onChange={(event) => {
              setTyped(event.target.value);
              onValues(read(event.target.value));
            }}
            // A column pasted from a sheet comes a value a line; a line box would run them
            // together, so its lines become commas.
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text");
              if (!/[\r\n]/.test(pasted)) return;
              event.preventDefault();
              const box = event.currentTarget;
              const at = box.selectionStart ?? typed.length;
              const end = box.selectionEnd ?? at;
              const next = `${typed.slice(0, at)}${pasted.trim().split(/\s*[\r\n]+\s*/).join(", ")}${typed.slice(end)}`;
              setTyped(next);
              onValues(read(next));
            }}
            placeholder="Type values, a comma between"
            className="w-56 rounded border border-[#cbd5e1] px-2 py-1 text-sm"
          />
          <button
            type="button"
            aria-label={`Choose ${column.displayName} values from the list instead`}
            title="Choose from the list instead"
            onClick={() => setTyping(false)}
            className="rounded p-1 text-[#98a2b3] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
          >
            <List size={14} aria-hidden="true" />
          </button>
        </span>
      );
    }
    // Sized to what it holds, within reason: the chip is there to be read.
    return (
      <span className="flex items-center gap-1 py-0.5">
        <span className="inline-block min-w-[11rem] max-w-[24rem]">
          <SelectMenu
            label={`${column.displayName} value`}
            multiple
            itemNoun="value"
            searchable
            placeholder="Choose…"
            value={filter.values.join("\n")}
            onChange={(next) => onValues(next.split("\n").filter(Boolean))}
            options={options}
          />
        </span>
        <button
          type="button"
          aria-label={`Type ${column.displayName} values instead`}
          title="Type values instead"
          onClick={() => {
            setTyped(filter.values.join(", "));
            setTyping(true);
          }}
          className="rounded p-1 text-[#98a2b3] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
        >
          <Keyboard size={14} aria-hidden="true" />
        </button>
      </span>
    );
  }

  if (column.type === "date") {
    return (
      <span className="flex items-center gap-1 py-0.5">
        <span className="w-36">
          <DateField
            label={`${column.displayName} date`}
            value={filter.values[0] ?? ""}
            onChange={(next) => onValues([next, ...(pair ? [filter.values[1] ?? ""] : [])].filter(Boolean))}
          />
        </span>
        {pair ? (
          <span className="w-36">
            <DateField
              label={`${column.displayName} second date`}
              value={filter.values[1] ?? ""}
              onChange={(next) => onValues([filter.values[0] ?? "", next].filter(Boolean))}
            />
          </span>
        ) : null}
      </span>
    );
  }

  /*
   * A text or number chip offers the values the column holds, like an option chip, with a
   * switch to typing beside it. Choosing beats typing whenever the value is on the list —
   * no spelling to get right — and typing is a press away for a fragment or a value the
   * list does not have. A pair of numbers ("is between") is always typed.
   */
  if (!pair && options.length > 0 && !typing) {
    return (
      <span className="flex items-center gap-1 py-0.5">
        <span className="inline-block min-w-[11rem] max-w-[24rem]">
          <SelectMenu
            label={`${column.displayName} value`}
            searchable
            placeholder="Choose…"
            value={filter.values[0] ?? ""}
            onChange={(next) => onValues(next ? [next] : [])}
            options={options}
          />
        </span>
        <button
          type="button"
          aria-label={`Type a ${column.displayName} value instead`}
          title="Type a value instead"
          onClick={() => setTyping(true)}
          className="rounded p-1 text-[#98a2b3] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
        >
          <Keyboard size={14} aria-hidden="true" />
        </button>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-1 py-0.5">
      <input
        aria-label={`${column.displayName} value`}
        type={column.type === "number" ? "number" : "text"}
        value={filter.values[0] ?? ""}
        onChange={(event) =>
          onValues([event.target.value, ...(pair ? [filter.values[1] ?? ""] : [])].filter(Boolean))
        }
        placeholder="Type a value"
        className="w-36 rounded border border-[#cbd5e1] px-2 py-1 text-sm"
      />
      {!pair && options.length > 0 ? (
        <button
          type="button"
          aria-label={`Choose a ${column.displayName} value from the list instead`}
          title="Choose from the list instead"
          onClick={() => setTyping(false)}
          className="rounded p-1 text-[#98a2b3] hover:bg-[#f2f7fb] hover:text-[#1f4e79]"
        >
          <List size={14} aria-hidden="true" />
        </button>
      ) : null}
      {pair ? (
        <input
          aria-label={`${column.displayName} second value`}
          type={column.type === "number" ? "number" : "text"}
          value={filter.values[1] ?? ""}
          onChange={(event) => onValues([filter.values[0] ?? "", event.target.value].filter(Boolean))}
          className="w-36 rounded border border-[#cbd5e1] px-2 py-1 text-sm"
        />
      ) : null}
    </span>
  );
}
