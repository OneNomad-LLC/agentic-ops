import type { ReactNode } from "react";
import * as RadixSelect from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";

export interface SelectOption {
  value: string;
  label: string;
  /** Faint text after the label, such as a role. */
  hint?: string;
  /** A dot, tile or icon before the label. */
  icon?: ReactNode;
}

export interface SelectGroup {
  label: string;
  options: SelectOption[];
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options?: SelectOption[];
  groups?: SelectGroup[];
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  /** field: full-size form control. compact: small control for headers and rows. */
  size?: "field" | "compact";
  mono?: boolean;
  className?: string;
  align?: "start" | "end";
}

/** Shared by every dropdown trigger so they all look alike. */
export function triggerCls(size: "field" | "compact", mono: boolean, className?: string) {
  return cn(
    "group inline-flex min-w-0 items-center gap-2 rounded-lg border border-line text-left outline-none transition-colors",
    "hover:border-ink-faint/50 focus-visible:border-accent/60 data-[state=open]:border-accent/60",
    "disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line",
    size === "field" ? "w-full bg-canvas/50 px-3 py-2 text-[13px]" : "bg-canvas px-2.5 py-1.5 text-[12px] text-ink-soft",
    mono && "font-mono",
    size === "compact" && mono && "text-[11.5px]",
    className,
  );
}

export const menuCls = "z-[60] overflow-hidden rounded-xl border border-line bg-panel shadow-xl";

// Radix reserves "" for clearing the selection, so an empty value travels as this.
const EMPTY = "__empty__";
const toRadix = (value: string) => (value === "" ? EMPTY : value);
const fromRadix = (value: string) => (value === EMPTY ? "" : value);

function Item({ option, mono }: { option: SelectOption; mono: boolean }) {
  return (
    <RadixSelect.Item
      value={toRadix(option.value)}
      className={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-lg py-1.5 pl-2.5 pr-8 text-[13px] text-ink outline-none",
        "data-[highlighted]:bg-hover data-[disabled]:opacity-40",
        mono && "font-mono text-[12px]",
      )}
    >
      {option.icon && <span className="flex shrink-0 items-center">{option.icon}</span>}
      <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
      {option.hint && <span className="truncate font-sans text-[11.5px] text-ink-faint">{option.hint}</span>}
      <RadixSelect.ItemIndicator className="absolute right-2.5 flex items-center text-accent-ink">
        <Check className="h-3.5 w-3.5" />
      </RadixSelect.ItemIndicator>
    </RadixSelect.Item>
  );
}

export function Select({
  value,
  onChange,
  options = [],
  groups,
  ariaLabel,
  placeholder,
  disabled = false,
  size = "field",
  mono = false,
  className,
  align = "start",
}: SelectProps) {
  const all = groups ? groups.flatMap((g) => g.options) : options;
  const current = all.find((o) => o.value === value);

  return (
    <RadixSelect.Root value={toRadix(value)} onValueChange={(v) => onChange(fromRadix(v))} disabled={disabled}>
      <RadixSelect.Trigger
        aria-label={ariaLabel}
        className={triggerCls(size, mono, className)}
      >
        {current?.icon && <span className="flex shrink-0 items-center">{current.icon}</span>}
        <span className="min-w-0 flex-1 truncate">
          <RadixSelect.Value placeholder={<span className="text-ink-faint">{placeholder ?? "Choose"}</span>} />
        </span>
        <RadixSelect.Icon asChild>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint transition-transform group-data-[state=open]:rotate-180" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          align={align}
          sideOffset={6}
          className={cn(
            menuCls,
            "max-h-[min(340px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)]",
          )}
        >
          <RadixSelect.Viewport className="p-1">
            {groups
              ? groups
                  .filter((g) => g.options.length > 0)
                  .map((group, index) => (
                    <RadixSelect.Group key={group.label}>
                      {index > 0 && <RadixSelect.Separator className="mx-1 my-1 h-px bg-line" />}
                      <RadixSelect.Label className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-ink-faint">
                        {group.label}
                      </RadixSelect.Label>
                      {group.options.map((option) => (
                        <Item key={option.value} option={option} mono={mono} />
                      ))}
                    </RadixSelect.Group>
                  ))
              : options.map((option) => <Item key={option.value} option={option} mono={mono} />)}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

/** A small colour dot for an option, such as a project or a status. */
export function Dot({ color }: { color: string }) {
  return <span className="h-2 w-2 rounded-full" style={{ background: color }} />;
}
