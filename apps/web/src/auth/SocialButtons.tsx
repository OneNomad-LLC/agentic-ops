import { btnCls } from "../components/common/ui";
import { cn } from "../lib/cn";
import { authClient, enabledProviders, PROVIDER_LABEL, type Setup, type SocialProvider } from "./client";
import type { useAction } from "./useAction";

/** Sign-in buttons for each provider the server has set up, followed by an "or" divider. */
export function SocialButtons({ setup, busy, run }: { setup: Setup; busy: boolean; run: ReturnType<typeof useAction>["run"] }) {
  const providers = enabledProviders(setup);
  if (providers.length === 0) return null;
  const continueWith = (provider: SocialProvider) =>
    run(() => authClient.signIn.social({ provider, callbackURL: "/", errorCallbackURL: "/" }));

  return (
    <div className="mb-4">
      <div className="space-y-2">
        {providers.map((provider) => (
          <button key={provider} disabled={busy} onClick={() => continueWith(provider)} className={cn(btnCls, "w-full py-2")}>
            Continue with {PROVIDER_LABEL[provider]}
          </button>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-3 text-[11.5px] text-ink-faint">
        <span className="h-px flex-1 bg-line" />
        or with email
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  );
}
