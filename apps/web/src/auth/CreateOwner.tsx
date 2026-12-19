import { useState } from "react";
import { btnPrimaryCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient, redirectError, type Setup } from "./client";
import { SocialButtons } from "./SocialButtons";
import { AuthCard } from "./AuthCard";
import { ErrorText, Field, Form } from "./fields";
import { useAction } from "./useAction";

async function createOwner(name: string, email: string, password: string) {
  const created = await authClient.signUp.email({ name, email, password });
  if (created.error || created.data.token) return created;
  return authClient.signIn.email({ email, password });
}

export function CreateOwner({ setup }: { setup: Setup }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useAction();
  const [returnedError] = useState(redirectError);

  return (
    <AuthCard title="Create your account">
      <SocialButtons setup={setup} busy={busy} run={run} />
      <Form onSubmit={() => run(() => createOwner(name, email, password))}>
        <Field label="Name" autoComplete="name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          label="Password (at least 12 characters)"
          type="password"
          autoComplete="new-password"
          minLength={12}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText>{error ?? returnedError}</ErrorText>
        <button type="submit" disabled={busy} className={cn(btnPrimaryCls, "w-full py-2")}>
          Create account
        </button>
      </Form>
    </AuthCard>
  );
}
