import { useState, type ReactNode } from "react";
import type { Notify } from "@agentic-ops/shared";
import { canNotify, notificationsOn, turnNotifications } from "../../hooks/useNotifications";
import { useSnapshot } from "../../hooks/useSnapshot";
import { cn } from "../../lib/cn";
import { backend } from "../../state/backend";
import { useUi } from "../../state/ui";
import { Select } from "../common/Select";
import { btnCls, inputCls, Panel, SectionTitle, Toggle } from "../common/ui";

const rowCls = "flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0";

function Row({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return (
    <div className={rowCls}>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-[11.5px] text-ink-faint">{detail}</span>
      </span>
      {children}
    </div>
  );
}

export function NotificationsView() {
  const snap = useSnapshot();
  const setTab = useUi((s) => s.setSettingsTab);
  const [desktop, setDesktop] = useState(notificationsOn);
  const [to, setTo] = useState(snap?.workspace.notify.to ?? "");
  if (!snap) return null;
  const { notify } = snap.workspace;
  const set = (patch: Partial<Notify>) => backend.updateWorkspace({ notify: { ...notify, ...patch } });
  const mailboxes = snap.connections.filter((connection) => connection.kind === "gmail" || connection.kind === "imap");
  const mailbox = mailboxes.find((entry) => entry.id === notify.accountId);
  const blocked = canNotify && Notification.permission === "denied";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-3xl">
        <SectionTitle>On this device</SectionTitle>
        <Panel>
          <Row
            title="Desktop notifications"
            detail={
              !canNotify
                ? "This browser does not offer them."
                : blocked
                  ? "Your browser has them blocked for this site. Allow them in its site settings."
                  : "When something needs you, when a chat or agent is done, and when work is stuck."
            }
          >
            {canNotify && !blocked && <Toggle on={desktop} label="Desktop notifications" onToggle={() => void turnNotifications(!desktop).then(setDesktop)} />}
          </Row>
        </Panel>

        <SectionTitle>Daily brief</SectionTitle>
        <Panel>
          <Row title="Write a brief each day" detail="What is done, moving and waiting on you, in the Director's chat. It uses no model.">
            <input type="time" aria-label="Time of the brief" value={notify.briefAt} onChange={(e) => e.target.value && set({ briefAt: e.target.value })} className={cn(inputCls, "w-32 shrink-0")} />
            <Toggle on={notify.brief} label="Daily brief" onToggle={() => set({ brief: !notify.brief })} />
          </Row>
        </Panel>

        <SectionTitle>By email</SectionTitle>
        <Panel>
          {mailboxes.length === 0 ? (
            <Row title="No mailbox is connected" detail="Connect one, and cards and the brief can be sent to you.">
              <button onClick={() => setTab("connections")} className={btnCls}>
                Connect one
              </button>
            </Row>
          ) : (
            <>
              <Row title="Send from" detail="It writes only to you, so it does not ask first.">
                <Select
                  ariaLabel="Send from"
                  className="w-64"
                  value={mailbox?.id ?? ""}
                  onChange={(id) => set({ accountId: id || null })}
                  options={[{ value: "", label: "Do not send email" }, ...mailboxes.map((entry) => ({ value: entry.id, label: entry.account }))]}
                />
              </Row>
              {mailbox && (
                <>
                  <Row title="Send to" detail="Empty sends to the same address.">
                    <input
                      type="email"
                      aria-label="Send to"
                      value={to}
                      placeholder={mailbox.account}
                      onChange={(e) => setTo(e.target.value)}
                      onBlur={(e) => e.target.validity.valid && set({ to: to.trim() || null })}
                      className={cn(inputCls, "w-64 shrink-0")}
                    />
                  </Row>
                  <Row title="Cards" detail="Each approval as it comes up, with what would run.">
                    <Toggle on={notify.cards} label="Email cards" onToggle={() => set({ cards: !notify.cards })} />
                  </Row>
                </>
              )}
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
