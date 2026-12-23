import { useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "../../lib/cn";
import { effortsOf, type EffortLevel } from "@agentic-ops/shared";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useModels } from "../../hooks/useModels";
import { modelsByProvider } from "../../lib/states";
import { menuCls, Select, triggerCls } from "./Select";

interface ModelPickerProps {
  value: string;
  onChange: (model: string) => void;
  /** Defaults to every known model. The current value is always offered. */
  models?: string[];
  ariaLabel?: string;
  size?: "field" | "compact";
  disabled?: boolean;
  align?: "start" | "end";
  className?: string;
}

/** Outside a form every model dropdown is this wide, whatever model it shows. */
export const pickerCls = "w-60 max-lg:w-40";

const groupCls =
  "[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-faint";

/** A model dropdown you can type into, grouped by provider. */
export function ModelPicker({
  value,
  onChange,
  models,
  ariaLabel = "Model",
  size = "field",
  disabled = false,
  align = "start",
  className,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Inside a dialog the menu has to render within it, or the dialog's focus trap takes the search box's focus.
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const known = useModels();
  const list = models ?? known;
  const offered = list.includes(value) || !value ? list : [value, ...list];
  const groups = modelsByProvider(offered, useSnapshot()?.aiProviders);
  const running = groups.find((group) => group.models.includes(value));

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setContainer(trigger.current?.closest<HTMLElement>("[role=dialog]") ?? null);
        setOpen(next);
      }}
      modal
    >
      <Popover.Trigger asChild disabled={disabled}>
        <button
          ref={trigger}
          type="button"
          role="combobox"
          aria-label={ariaLabel}
          title={running && running.title !== running.provider ? `${value}, ${running.title}` : value}
          aria-expanded={open}
          data-state={open ? "open" : "closed"}
          className={triggerCls(size, true, className)}
        >
          <span className="min-w-0 flex-1 truncate">{value || <span className="font-sans text-ink-faint">Choose a model</span>}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-faint transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container ?? undefined}>
        <Popover.Content
          align={align}
          sideOffset={6}
          className={cn(menuCls, "w-[max(var(--radix-popover-trigger-width),240px)]")}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
          }}
        >
          <Command loop>
            <div className="flex items-center gap-2 border-b border-line px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-ink-faint" />
              <Command.Input
                ref={input}
                placeholder="Search models or providers"
                className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-faint"
              />
            </div>
            <Command.List className="max-h-[min(300px,var(--radix-popover-content-available-height))] overflow-y-auto p-1">
              <Command.Empty className="px-3 py-6 text-center text-[12.5px] text-ink-faint">No model matches.</Command.Empty>
              {groups.map((group) => (
                <Command.Group key={group.provider} heading={group.title} className={groupCls}>
                  {group.models.map((model) => (
                    <Command.Item
                      key={model}
                      value={model}
                      keywords={[group.provider, group.title]}
                      onSelect={() => {
                        onChange(model);
                        setOpen(false);
                      }}
                      className="relative flex cursor-default select-none items-center rounded-lg py-1.5 pl-2.5 pr-8 font-mono text-[12px] text-ink outline-none data-[selected=true]:bg-hover"
                    >
                      {model}
                      {model === value && <Check className="absolute right-2.5 h-3.5 w-3.5 text-accent-ink" />}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export const EFFORT_LABEL: Record<EffortLevel, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

export interface ModelChoice {
  model: string;
  /** Null leaves it to the model. */
  effort: EffortLevel | null;
}

/** What a bot runs on and how hard that thinks. The second is only there for a model that has the choice. */
export function ModelAndEffort({
  value: { model, effort },
  onChange,
  size,
  disabled,
  align,
  className,
}: Pick<ModelPickerProps, "size" | "disabled" | "align" | "className"> & { value: ModelChoice; onChange: (choice: ModelChoice) => void }) {
  const snap = useSnapshot();
  const levels = (ref: string) => (snap ? effortsOf(snap, ref) : []);
  const offered = levels(model);
  const word = size === "compact" ? " effort" : "";
  return (
    <>
      <ModelPicker value={model} onChange={(next) => onChange({ model: next, effort: effort && levels(next).includes(effort) ? effort : null })} size={size} disabled={disabled} align={align} className={className} />
      {offered.length > 0 && (
        <Select
          ariaLabel="Effort"
          value={effort && offered.includes(effort) ? effort : ""}
          onChange={(next) => onChange({ model, effort: (next || null) as EffortLevel | null })}
          size={size}
          disabled={disabled}
          align={align}
          className={cn("shrink-0", size === "compact" ? "w-[138px] max-lg:w-[122px]" : "w-36")}
          options={[{ value: "", label: `Default${word}` }, ...offered.map((level) => ({ value: level, label: `${EFFORT_LABEL[level]}${word}` }))]}
        />
      )}
    </>
  );
}
