import { useEffect, useState } from "react";
import { btnCls, Panel, SectionTitle } from "../components/common/ui";
import { authClient, enabledProviders, loadSetup, PROVIDER_LABEL, type SocialProvider } from "./client";
import { ErrorText } from "./fields";
import { useAction } from "./useAction";

export function LinkedAccounts() {
  const [providers, setProviders] = useState<SocialProvider[]>([]);
  const [linked, setLinked] = useState<string[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const { busy, error, run } = useAction();

  useEffect(() => {
    Promise.all([loadSetup(), authClient.listAccounts()]).then(
      ([setup, accounts]) => {
        setProviders(enabledProviders(setup));
        if (accounts.error) setLoadFailed(true);
        else setLinked(accounts.data.map((account) => account.providerId));
      },
      () => setLoadFailed(true),
    );
  }, []);

  if (loadFailed) return <p className="mt-6 text-[12.5px] text-bad-ink">Could not load your linked accounts.</p>;
  if (!linked || providers.length === 0) return null;

  return (
    <>
      <SectionTitle>Linked accounts</SectionTitle>
      <Panel>
        {providers.map((provider) => (
          <div key={provider} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
            <span className="flex-1 text-[13px] font-medium">{PROVIDER_LABEL[provider]}</span>
            {linked.includes(provider) ? (
              <span className="rounded-full bg-good-bg px-2 py-0.5 text-[11px] font-medium text-good-ink">Linked</span>
            ) : (
              <button
                disabled={busy}
                onClick={() => run(() => authClient.linkSocial({ provider, callbackURL: "/" }))}
                className={btnCls}
              >
                Link
              </button>
            )}
          </div>
        ))}
      </Panel>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
