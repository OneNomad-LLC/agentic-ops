import { useState } from "react";
import type { Profile } from "@agentic-ops/shared";
import { useSnapshot } from "../../hooks/useSnapshot";
import { backend } from "../../state/backend";
import { Select } from "../common/Select";
import { btnPrimaryCls, inputCls } from "../common/ui";

const ZONES = Intl.supportedValuesOf("timeZone");

function AboutForm({ profile }: { profile: Profile }) {
  const [draft, setDraft] = useState(profile);
  const set = (patch: Partial<Profile>) => setDraft((before) => ({ ...before, ...patch }));
  const changed = (Object.keys(draft) as (keyof Profile)[]).some((key) => draft[key] !== profile[key]);
  const label = "block text-[12px] text-ink-soft";
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        backend.updateWorkspace({ profile: draft });
      }}
      className="space-y-4"
    >
      <label className={label}>
        <span className="mb-1 block">What bots call you</span>
        <input className={inputCls} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <div className={label}>
        <span className="mb-1 block">Time zone</span>
        <Select ariaLabel="Time zone" value={draft.timeZone} onChange={(timeZone) => set({ timeZone })} options={ZONES.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))} />
      </div>
      <label className={label}>
        <span className="mb-1 block">How things should be written</span>
        <textarea className={inputCls} rows={3} value={draft.writingStyle} onChange={(e) => set({ writingStyle: e.target.value })} />
      </label>
      <label className={label}>
        <span className="mb-1 block">Rules that always hold</span>
        <textarea className={inputCls} rows={6} value={draft.standingRules} onChange={(e) => set({ standingRules: e.target.value })} />
      </label>
      <div className="flex justify-end">
        <button type="submit" disabled={!changed} className={btnPrimaryCls}>
          {changed ? "Save" : "Saved"}
        </button>
      </div>
    </form>
  );
}

export function AboutView() {
  const profile = useSnapshot()?.workspace.profile;
  if (!profile) return null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl">
        <p className="mb-4 text-[12.5px] text-ink-soft">Every chat and agent reads this. It is the only thing they all share.</p>
        <AboutForm profile={profile} />
      </div>
    </div>
  );
}
