import type { ReactNode } from "react";
import type { Snapshot } from "@agentic-ops/shared";
import { cn } from "../../lib/cn";
import { CONNECTION_ICONS } from "../../lib/icons";
import { backend } from "../../state/backend";
import { Empty, Panel, SectionTitle, Toggle } from "../common/ui";
import { rowCls, Wrap } from "./shared";

interface Props {
  snap: Snapshot;
  targetId: string;
  readOnly?: boolean;
  /** Shown under the list, in the same scroll area (a project's SecretsPanel). */
  children?: ReactNode;
}

export function AccessPanel({ snap, targetId, readOnly, children }: Props) {
  const name = snap.projects.find((p) => p.id === targetId)?.name ?? snap.bots.find((b) => b.id === targetId)?.name ?? "this";
  return (
    <Wrap>
      <SectionTitle>Accounts and tools</SectionTitle>
      <p className="mb-3 text-[12.5px] text-ink-soft">
        Only what is switched on here can be used. Bots never see a password or key: the server uses them on their behalf.
      </p>
      <Panel>
        {snap.connections.map((connection) => {
          const Icon = CONNECTION_ICONS[connection.kind];
          const granted = connection.grantedTo.includes(targetId);
          return (
            <div key={connection.id} className={cn(rowCls, "flex items-center gap-3 py-2.5", !connection.enabled && "opacity-60")}>
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-chip text-ink-soft">
                <Icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{connection.label}</span>
                <span className="block truncate text-[11.5px] text-ink-faint">
                  {connection.account}
                  {!connection.enabled && <span> · switched off in Settings</span>}
                  {connection.enabled && connection.status === "needs_sign_in" && (
                    <span className="text-warn-ink"> · needs you to sign in again</span>
                  )}
                </span>
              </span>
              {readOnly ? (
                <span className="text-[12px] text-ink-faint">{granted ? "Had access" : "No access"}</span>
              ) : (
                <Toggle
                  on={granted}
                  onToggle={() => backend.setConnectionGranted(connection.id, targetId, !granted)}
                  label={`${connection.label} for ${name}`}
                />
              )}
            </div>
          );
        })}
        {snap.connections.length === 0 && <Empty>No accounts connected yet.</Empty>}
      </Panel>
      {children && <div className="mt-7">{children}</div>}
    </Wrap>
  );
}
