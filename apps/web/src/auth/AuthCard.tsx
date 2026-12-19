import type { ReactNode } from "react";
import { Radar } from "lucide-react";
import { Panel } from "../components/common/ui";

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full overflow-y-auto bg-canvas p-4 text-ink">
      <Panel className="m-auto w-full max-w-sm shrink-0 p-6">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-white">
            <Radar className="h-4.5 w-4.5" />
          </span>
          <span className="text-[14px] font-semibold">Agentic Ops</span>
        </div>
        <h1 className="mb-4 text-[16px] font-semibold">{title}</h1>
        {children}
      </Panel>
    </div>
  );
}
