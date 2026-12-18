import { useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ClipboardList,
  FileText,
  Globe,
  Loader2,
  Mail,
  MessagesSquare,
  Rocket,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import type { ToolCall } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";

function toolIcon(name: string) {
  if (name.includes("search")) return Search;
  if (name.includes("file") || name.includes("read_file")) return FileText;
  if (name.includes("shell") || name.includes("terminal") || name.includes("run")) return Terminal;
  if (name.includes("mail") || name.includes("email") || name.includes("gmail")) return Mail;
  if (name.includes("browser") || name.includes("web") || name.includes("fetch")) return Globe;
  if (name.includes("deploy")) return Rocket;
  if (name.includes("work") || name.includes("board")) return ClipboardList;
  if (name.includes("thread") || name.includes("message")) return MessagesSquare;
  if (name.includes("calendar")) return Calendar;
  return Wrench;
}

export function ToolCallRow({ call }: { call: ToolCall }) {
  const [open, setOpen] = useState(false);
  const Icon = toolIcon(call.name);

  return (
    <div className="ml-[38px] max-w-md rounded-lg border border-line bg-panel">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] text-ink-soft hover:text-ink"
      >
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{call.summary}</span>
        {call.status === "running" && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-st-working" />}
        {call.status === "done" && <Check className="h-3.5 w-3.5 shrink-0 text-st-done" />}
        {call.status === "error" && <X className="h-3.5 w-3.5 shrink-0 text-st-blocked" />}
        {(call.input || call.output) && (
          <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-180")} />
        )}
      </button>
      {open && (call.input || call.output) && (
        <div className="space-y-1 border-t border-line px-3 py-2 font-mono text-[11.5px] text-ink-soft">
          {call.input && (
            <div>
              <span className="mr-1.5 text-ink-faint">in</span>
              {call.input}
            </div>
          )}
          {call.output && (
            <div>
              <span className="mr-1.5 text-ink-faint">out</span>
              {call.output}
            </div>
          )}
        </div>
      )}
    </div>
  );
}