import { useConnect } from "../lib/connect";
import { featuredProviders } from "../lib/providers";
import { ProviderGrid } from "./ConnectModal";

/** First run: nothing is connected yet, so the first job is to connect a subscription. */
export function Welcome() {
  const { connect } = useConnect();
  return (
    <div className="mx-auto max-w-[520px] animate-rise-in pt-10">
      <h1 className="font-serif text-[36px] leading-tight font-normal tracking-[-0.01em]">
        Connect your <i>first</i> account
      </h1>
      <p className="mt-2 mb-7 text-sm text-muted">
        Cription Router sends your tools' requests through the subscriptions you already pay for. Start by signing in to one.
      </p>
      <ProviderGrid providers={featuredProviders} onPick={connect} />
      <button type="button" onClick={() => connect()} className="mt-4 text-xs text-muted transition-colors hover:text-ink">
        More providers…
      </button>
    </div>
  );
}
