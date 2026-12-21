import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import { inputCls } from "../components/common/ui";

export const linkCls = "text-[12px] text-accent-ink hover:underline";

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-[12px] text-ink-soft">
      <span className="mb-1 block">{label}</span>
      <input required className={inputCls} {...input} />
    </label>
  );
}

export const CodeField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <Field
    label="6-digit code from your authenticator app"
    inputMode="numeric"
    autoComplete="one-time-code"
    pattern="[0-9]{6}"
    maxLength={6}
    autoFocus
    value={value}
    onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
  />
);

export function Form({ onSubmit, children, className = "space-y-3" }: { onSubmit: () => void; children: ReactNode; className?: string }) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <form onSubmit={submit} className={className}>
      {children}
    </form>
  );
}

export const ErrorText = ({ children }: { children: string | null }) =>
  children ? (
    <p role="alert" className="rounded-lg bg-bad-bg px-3 py-2 text-[12.5px] text-bad-ink">
      {children}
    </p>
  ) : null;
