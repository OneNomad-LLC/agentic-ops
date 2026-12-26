import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export function Chip({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: ReactNode; title?: string }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={cn(
        "rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-colors",
        on ? "bg-chip-on text-chip-on-ink" : "bg-chip text-ink-soft hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

export function Toggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onToggle}
      className={cn("relative h-[20px] w-[36px] shrink-0 rounded-full transition-colors", on ? "bg-accent" : "bg-chip")}
    >
      <span
        className="absolute top-[3px] h-3.5 w-3.5 rounded-full bg-white shadow transition-all"
        style={{ left: on ? 19 : 3 }}
      />
    </button>
  );
}

export function PageHeader({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
      <span className="text-[14px] font-semibold">{title}</span>
      {hint && <span className="min-w-0 truncate text-[12px] text-ink-faint">{hint}</span>}
      {children && <div className="ml-auto flex items-center gap-2">{children}</div>}
    </header>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("overflow-hidden rounded-xl border border-line bg-panel", className)}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-[12.5px] text-ink-faint">{children}</div>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between first:mt-0">
      <h2 className="text-[13px] font-semibold">{children}</h2>
      {right}
    </div>
  );
}

export const inputCls =
  "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[13px] outline-none placeholder:text-ink-faint focus:border-accent";

export const btnCls =
  "rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-medium text-ink-soft hover:bg-hover hover:text-ink disabled:opacity-40";

export const btnPrimaryCls =
  "rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-hover disabled:opacity-40";

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const LeadBadge = () => <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">Lead</span>;
