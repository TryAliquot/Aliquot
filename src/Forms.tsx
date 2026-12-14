import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, ShieldCheck } from "lucide-react";
import {
  baseMix,
  distribute,
  isAddress,
  isTag,
  Leg,
  money,
  Outcome,
  outcomes,
  Receipt,
  resolveTarget,
  Token,
  tokens,
  validMix,
  wallet,
  Workspace,
} from "./model";
import { TokenLogo, TokenLabel } from "./TokenLogo";
import { Status } from "./ui";
export type Save = (change: (w: Workspace) => Workspace | null) => boolean;
export function MixForm({ state, save }: { state: Workspace; save: Save }) {
  const [legs, setLegs] = useState<Leg[]>(() =>
      tokens.map(
        (asset, i) =>
          state.mix.find((l) => l.asset === asset) ?? { ...baseMix[i], bps: 0 },
      ),
    ),
    [notice, setNotice] = useState("");
  const invalidSlippage = legs.some(
    (l) =>
      l.bps > 0 &&
      l.maxSlippageBps !== 0 &&
      (l.maxSlippageBps < 10 ||
        l.maxSlippageBps > 300 ||
        !Number.isInteger(l.maxSlippageBps)),
  );
  const total = legs.reduce((v, l) => v + l.bps, 0),
    enabled = legs.filter((l) => l.bps > 0);
  function change(i: number, patch: Partial<Leg>) {
    setNotice("");
    setLegs(legs.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }
  function useDefault() {
    setLegs(
      tokens.map((asset, i) => ({
        ...baseMix[i],
        bps: asset === "USDC" ? 10000 : 0,
        maxSlippageBps: 0,
      })),
    );
    setNotice("Default mix selected. Save to apply it.");
  }
  return (
    <section className="formSurface panel">
      <div className="formIntro">
        <h2>Receive-mix</h2>
        <p>
          Choose how each payment should land in your example wallet. A zero
          share leaves an asset out.
        </p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (
            validMix(enabled) &&
            total === 10000 &&
            save((w) => ({ ...w, mix: enabled }))
          )
            setNotice("Receive-mix saved in this browser.");
        }}
      >
        {legs.map((l, i) => (
          <div className="assetEdit" key={l.asset}>
            <div className="assetName">
              <TokenLogo token={l.asset} />
              <div>
                <strong>{l.asset}</strong>
                <small>
                  {
                    [
                      "Bridged US dollar",
                      "Native or wrapped HYPE",
                      "Staked HYPE · conditional on depth",
                    ][i]
                  }
                </small>
              </div>
            </div>
            <label>
              Share (%)
              <input
                aria-label={l.asset + " share"}
                type="number"
                min="0"
                max="100"
                step=".01"
                required
                value={l.bps / 100}
                onChange={(e) =>
                  change(i, { bps: Math.round(Number(e.target.value) * 100) })
                }
              />
            </label>
            <label>
              Slippage (bps)
              <input
                aria-label={l.asset + " slippage"}
                type="number"
                disabled={l.bps === 0}
                min="0"
                max="300"
                step="1"
                required
                value={l.maxSlippageBps}
                onChange={(e) =>
                  change(i, { maxSlippageBps: Number(e.target.value) })
                }
              />
            </label>
          </div>
        ))}
        <label className="checkbox">
          <input
            type="checkbox"
            disabled={legs[1].bps === 0}
            checked={legs[1].deliverNative}
            onChange={(e) => change(1, { deliverNative: e.target.checked })}
          />{" "}
          Deliver HYPE as native HYPE
        </label>
        <div className="sum">
          <b>Total allocation</b>
          <strong>{total / 100}%</strong>
        </div>
        <p className="muted">
          {total === 10000
            ? "The full payment is allocated."
            : "Adjust the shares until they add up to 100%."}
        </p>
        <p className="muted">
          {invalidSlippage
            ? "Adjust slippage on each active share to 0 or a whole number from 10 to 300."
            : "Slippage accepts 10–300 bps, or 0 for the asset default."}
        </p>
        <div className="actions">
          <button
            className="solidBtn"
            disabled={total !== 10000 || !validMix(enabled)}
          >
            <Check size={15} /> Save example mix
          </button>
          <button type="button" className="smallBtn" onClick={useDefault}>
            Use default mix
          </button>
        </div>
        <p role="status">{notice}</p>
      </form>
    </section>
  );
}
export function BindForm({ state, save }: { state: Workspace; save: Save }) {
  const [tag, setTag] = useState(state.tag),
    [dest, setDest] = useState(state.destination),
    [message, setMessage] = useState(""),
    [removing, setRemoving] = useState(false);
  const bound = state.bindingActive !== false;
  return (
    <section className="formSurface panel">
      <h2>Tag binding</h2>
      <p>
        Associate an example tag with a destination wallet. Live bindings
        require proof of ownership from the chain’s tag registry.
      </p>
      <div className="bindingSummary">
        <Status>{bound ? "Bound" : "Unbound"}</Status>
        {bound ? (
          <a className="textBtn" href={"/" + state.tag}>
            Preview payment to {state.tag}
          </a>
        ) : (
          <a className="textBtn" href={"/w/" + wallet}>
            Preview payment to the studio wallet
          </a>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isTag(tag) || !isAddress(dest)) {
            setMessage(
              "Enter a valid .ely or .hl tag and a nonzero 42-character wallet address.",
            );
            return;
          }
          if (
            save((s) => ({ ...s, tag, destination: dest, bindingActive: true }))
          ) {
            setRemoving(false);
            setMessage("Binding saved for this browser.");
          }
        }}
      >
        <label>
          Example tag
          <input
            value={tag}
            required
            onChange={(e) => {
              setTag(e.target.value.trim().toLowerCase());
              setMessage("");
            }}
          />
        </label>
        <label>
          Destination wallet
          <input
            value={dest}
            required
            onChange={(e) => {
              setDest(e.target.value.trim());
              setMessage("");
            }}
          />
        </label>
        <p className="muted">
          The example editor controls the receive-mix for <code>{wallet}</code>.
          Other wallets use the default 100% USDC mix.
        </p>
        <div className="actions">
          <button className="solidBtn">Save example binding</button>
          {bound && !removing && (
            <button
              className="smallBtn"
              type="button"
              onClick={() => setRemoving(true)}
            >
              Remove binding
            </button>
          )}
        </div>
        {removing && bound && (
          <div className="bindingConfirm">
            <p>
              Remove the saved binding for {state.tag}? Payments by wallet
              address will still work.
            </p>
            <div className="actions">
              <button
                type="button"
                className="smallBtn"
                onClick={() => setRemoving(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="solidBtn"
                onClick={() => {
                  if (save((s) => ({ ...s, bindingActive: false }))) {
                    setRemoving(false);
                    setMessage("Binding removed from this browser.");
                  }
                }}
              >
                Confirm removal
              </button>
            </div>
          </div>
        )}
        <p role="status">{message}</p>
      </form>
    </section>
  );
}
type Quote = {
  expires: number;
  to: string;
  destination: string;
  amount: number;
  token: Token;
  scenario: Outcome;
  legs: ReturnType<typeof distribute>;
  fingerprint: string;
};
export function PayForm({
  state,
  save,
  initial,
  open,
}: {
  state: Workspace;
  save: Save;
  initial?: string;
  open: (r: Receipt) => void;
}) {
  const invoice =
    new URLSearchParams(location.search).get("example") === "invoice";
  const [failedAsset, setFailedAsset] = useState<Token | "first">(
    invoice ? "kHYPE" : "first",
  );
  const recipientField = useRef<HTMLInputElement>(null);
  const [to, setTo] = useState(
      initial ?? (state.bindingActive === false ? wallet : state.tag),
    ),
    [amount, setAmount] = useState(invoice ? "1000.00" : "250.00"),
    [token, setToken] = useState<Token>("USDC"),
    [scenario, setScenario] = useState<Outcome>(
      invoice ? "USDC fallback" : "As requested",
    ),
    [quote, setQuote] = useState<Quote | null>(null),
    [error, setError] = useState(""),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!quote) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [quote]);
  const resolved = resolveTarget(to.trim(), state),
    fingerprint = JSON.stringify(resolved);
  function preview() {
    const cents = Math.round(Number(amount) * 100);
    if (!resolved) {
      setError(
        state.bindingActive === false
          ? "No example binding found. Enter the recipient’s wallet address."
          : "No example binding found. Use " +
              state.tag +
              " or enter a valid wallet address.",
      );
      return;
    }
    if (!canSimulate) {
      setQuote(null);
      setError("This mix needs no swap. Choose As requested or Reverted.");
      return;
    }
    if (!Number.isSafeInteger(cents) || cents < 1 || cents > 1000000) {
      setError("Enter an example value between $0.01 and $10,000.");
      return;
    }
    const time = Date.now();
    setQuote({
      expires: time + 10000,
      to: to.trim(),
      destination: resolved.destination,
      amount: cents,
      token,
      scenario,
      legs: distribute(
        cents,
        resolved.mix,
        token,
        scenario,
        failedAsset !== "first" &&
          resolved.mix.some((l) => l.asset === failedAsset && l.asset !== token)
          ? failedAsset
          : undefined,
      ),
      fingerprint,
    });
    setNow(time);
    setError("");
  }
  const eligible =
    resolved?.mix.filter((l) => l.asset !== token).map((l) => l.asset) ?? [];
  const fallbackScenario =
    scenario === "USDC fallback" || scenario === "Input passed through";
  const canSimulate = !resolved || !fallbackScenario || eligible.length > 0;
  const valid =
    quote && quote.expires > now && quote.fingerprint === fingerprint;
  function confirm() {
    if (
      !quote ||
      Date.now() >= quote.expires ||
      quote.fingerprint !== fingerprint
    ) {
      setNow(Date.now());
      return;
    }
    const result: Outcome =
      quote.legs.find((l) => l.outcome !== "As requested")?.outcome ??
      "As requested";
    const r: Receipt = {
      id: "AQ-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
      date: Date.now(),
      tag: quote.to,
      destination: quote.destination,
      cents: quote.amount,
      token: quote.token,
      outcome: result,
      legs: quote.legs,
    };
    if (
      save((w) => {
        if (
          Date.now() >= quote.expires ||
          JSON.stringify(resolveTarget(quote.to, w)) !== quote.fingerprint
        ) {
          setNow(Date.now());
          return null;
        }
        return { ...w, receipts: [r, ...w.receipts] };
      })
    ) {
      setQuote(null);
      open(r);
    }
  }
  return (
    <section className="formSurface panel">
      <h2>Payment simulator</h2>
      <p>
        Follow a quote from the payer’s asset to the recipient’s mix. All values
        are examples.
      </p>
      {quote ? (
        <>
          <div className="quoteBox">
            <Status>Example quote</Status>
            <h2>{money(quote.amount)}</h2>
            <p>
              <TokenLabel token={quote.token} /> payment to <b>{quote.to}</b>
            </p>
            <small>Pinned destination</small>
            <code>{quote.destination}</code>
          </div>
          <h3>Expected delivery</h3>
          {quote.legs.map((l) => (
            <div className="legLine" key={l.requested}>
              <div>
                <b>
                  <TokenLabel token={l.requested} /> share
                </b>
                <small>
                  {l.outcome === "Reverted"
                    ? "Payment reverts"
                    : l.outcome === "As requested"
                      ? l.requested === quote.token
                        ? "Same-asset transfer"
                        : "Converted within limit"
                      : "Delivered as " + l.delivered}
                </small>
              </div>
              <b>
                {money(l.cents)}
                {l.nativeHype !== undefined && (
                  <small>{l.nativeHype ? "Native HYPE" : "Wrapped HYPE"}</small>
                )}
              </b>
            </div>
          ))}
          <div className="legLine">
            <span>Example conversion fee · switch off</span>
            <b>$0.00</b>
          </div>
          <p role="status" className="timeStatus">
            <Clock3 size={15} />
            {valid
              ? "Quote expires in " +
                Math.ceil((quote.expires - now) / 1000) +
                "s"
              : "Quote expired or binding changed. Request a fresh preview."}
          </p>
          <div className="actions">
            <button className="smallBtn" onClick={() => setQuote(null)}>
              Edit payment
            </button>
            {valid ? (
              <button className="solidBtn" onClick={confirm}>
                Simulate payment <ArrowRight size={15} />
              </button>
            ) : (
              <button className="solidBtn" onClick={preview}>
                Refresh quote
              </button>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            preview();
          }}
        >
          <label>
            Recipient tag or wallet
            <input
              ref={recipientField}
              required
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setError("");
              }}
            />
          </label>
          <div className="twoFields">
            <label>
              Example value (USD)
              <input
                type="number"
                required
                step=".01"
                min=".01"
                max="10000"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label>
              Payer’s asset
              <span className="tokenSelect">
                <TokenLogo token={token} />
                <select
                  value={token}
                  onChange={(e) => setToken(e.target.value as Token)}
                >
                  {tokens.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </span>
            </label>
          </div>
          <label>
            Settlement scenario
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as Outcome)}
            >
              {outcomes.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
          {["USDC fallback", "Input passed through"].includes(scenario) &&
            eligible.length > 0 && (
              <label>
                Share affected by fallback
                <select
                  value={
                    eligible.includes(failedAsset as Token)
                      ? failedAsset
                      : "first"
                  }
                  onChange={(e) =>
                    setFailedAsset(e.target.value as Token | "first")
                  }
                >
                  <option value="first">First share needing a swap</option>
                  {eligible.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            )}
          <p className="muted">
            Matching assets pass directly. A revert returns the entire payment
            to the payer.
          </p>
          {!canSimulate && (
            <p role="status">
              All shares match the payer’s asset. Choose As requested or
              Reverted to continue.
            </p>
          )}
          <button className="solidBtn" disabled={!canSimulate}>
            <ShieldCheck size={16} /> Preview quote
          </button>
        </form>
      )}
      <p role="alert">{error}</p>
      {error && !resolved && !quote && (
        <button
          className="smallBtn"
          onClick={() => {
            setTo("");
            setError("");
            recipientField.current?.focus();
          }}
        >
          Enter wallet address
        </button>
      )}
    </section>
  );
}
