import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { ICON_NAMES, iconFor, SUGGESTED_ICONS } from "../../lib/icons";

const SHOWN = 96;

function rank(query: string): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "-");
  if (!q) return SUGGESTED_ICONS;
  const exact: string[] = [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of ICON_NAMES) {
    if (name === q) exact.push(name);
    else if (name.startsWith(q)) starts.push(name);
    else if (name.includes(q)) contains.push(name);
  }
  return [...exact, ...starts, ...contains];
}

/** Any Lucide icon, found by typing part of its name. */
export function IconPicker({ value, onChange, label = "Icon" }: { value: string; onChange: (icon: string) => void; label?: string }) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => rank(query), [query]);
  const shown = matches.slice(0, SHOWN);
  const Current = iconFor(value);

  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2 text-[12px] font-medium text-ink-soft">
        {label}
        <span className="flex items-center gap-1 font-mono text-[11px] font-normal text-ink-faint">
          <Current className="h-3 w-3" />
          {value}
        </span>
      </div>
      <div className="rounded-xl border border-line bg-canvas/50">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                const first = shown[0];
                if (first) onChange(first);
              }
            }}
            aria-label="Search icons"
            placeholder={`Search ${ICON_NAMES.length.toLocaleString()} icons`}
            className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-faint"
          />
          {query && (
            <button title="Clear" onClick={() => setQuery("")} className="rounded-md p-0.5 text-ink-faint hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="grid max-h-[148px] grid-cols-[repeat(auto-fill,minmax(34px,1fr))] gap-1 overflow-y-auto p-2">
          {shown.map((name) => {
            const Icon = iconFor(name);
            const on = name === value;
            return (
              <button
                key={name}
                title={name}
                aria-label={name}
                aria-pressed={on}
                onClick={() => onChange(name)}
                className={cn(
                  "grid h-[34px] place-items-center rounded-lg border",
                  on ? "border-accent bg-accent-soft text-accent-ink" : "border-transparent text-ink-soft hover:bg-hover hover:text-ink",
                )}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
          {shown.length === 0 && <p className="col-span-full px-1 py-4 text-center text-[12px] text-ink-faint">No icon matches.</p>}
        </div>
        <div className="border-t border-line px-3 py-1.5 text-[11px] text-ink-faint">
          {query
            ? matches.length > SHOWN
              ? `Showing ${SHOWN} of ${matches.length}. Keep typing to narrow it down.`
              : `${matches.length} ${matches.length === 1 ? "match" : "matches"}. Enter picks the first.`
            : "A few to start with. Type to search every Lucide icon."}
        </div>
      </div>
    </div>
  );
}
