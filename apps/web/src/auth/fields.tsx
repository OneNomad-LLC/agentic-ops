import { useId, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { inputCls } from "../components/common/ui";
import { cn } from "../lib/cn";

export const linkCls = "text-[12px] text-accent-ink hover:underline";

export function Field({ label, ...input }: { label: string } & ComponentProps<"input">) {
  return (
    <label className="block text-[12px] text-ink-soft">
      <span className="mb-1 block">{label}</span>
      <input required className={inputCls} {...input} />
    </label>
  );
}

/** With a button that shows what was typed. */
export function PasswordField({ label, ...input }: { label: string } & ComponentProps<"input">) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  const title = shown ? "Hide password" : "Show password";
  return (
    <div className="text-[12px] text-ink-soft">
      <label htmlFor={id} className="mb-1 block">
        {label}
      </label>
      <div className="relative">
        <input required id={id} type={shown ? "text" : "password"} className={cn(inputCls, "pr-9")} {...input} />
        <button type="button" title={title} aria-label={title} onClick={() => setShown(!shown)} className="absolute inset-y-0 right-0 grid w-9 place-items-center text-ink-faint hover:text-ink">
          <Icon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** A new password, typed twice. The browser holds the form back until both are the same. */
export function NewPasswordFields({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const [again, setAgain] = useState("");
  const shared = { autoComplete: "new-password", minLength: 12 };
  return (
    <>
      <PasswordField label={`${label} (at least 12 characters)`} autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} {...shared} />
      <PasswordField
        label="Confirm password"
        value={again}
        onChange={(e) => setAgain(e.target.value)}
        ref={(input) => input?.setCustomValidity(again === value ? "" : "The passwords do not match.")}
        {...shared}
      />
      {again && !value.startsWith(again) && <p className="text-[12px] text-bad-ink">The passwords do not match.</p>}
    </>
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
