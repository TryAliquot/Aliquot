import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BadgeCheck, CircleAlert, ExternalLink, Loader2, QrCode, RefreshCw, ShieldCheck, Wallet as WalletIcon } from "lucide-react";
import QRCode from "qrcode";
import { api, ApiError, explain, type Quote, type Receipt, type RecipientInfo } from "./api";
import { verifyProfile, type MixSymbol } from "./profile";
import { checkQuote, type Check } from "./txcheck";
import { fromBaseUnits, isHandle, isSolAddress, RPC_URL, short, solanaPayUrl, solscanTx, SYMBOLS, symbolOf, toBaseUnits, TOKENS } from "./solana";
import { TokenLabel, TokenLogo } from "./TokenLogo";
import { useWallet, WalletError } from "./wallet";
import { toast } from "./toast";

type Stage =
  | { s: "form" }
  | { s: "quoting" }
  | { s: "review"; quote: Quote; check: Check | null }
  | { s: "signing"; quote: Quote }
  | { s: "confirming"; quote: Quote; signature: string }
  | { s: "done"; receipt: Receipt }
  | { s: "sent"; quote: Quote; signature: string }; // landed but not yet visible to the API: the watcher records it

const normalise = (v: string) => v.trim().replace(/^@/, "").replace(/^.*\/(w\/)?/, "").toLowerCase();

async function balanceOf(owner: string, symbol: MixSymbol): Promise<bigint | null> {
  const body = (m: string, p: unknown[]) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p });
  try {
    if (symbol === "SOL") {
      const r = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: body("getBalance", [owner, { commitment: "confirmed" }]) });
      return BigInt((await r.json()).result.value);
    }
    const r = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body("getTokenAccountsByOwner", [owner, { mint: TOKENS[symbol].mint }, { encoding: "jsonParsed", commitment: "confirmed" }]),
    });
    const list = (await r.json()).result.value as { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[];
    return list.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
  } catch {
    return null;
  }
}

/** Keeps the fee headroom so "Max" with SOL still leaves enough for fees and new token accounts. */
const SOL_RESERVE = 10_000_000n;

export function PayView({ initial }: { initial?: string }) {
  const w = useWallet();
  const [to, setTo] = useState(initial ?? "");
  const [who, setWho] = useState<RecipientInfo | null>(null);
  const [whoError, setWhoError] = useState("");
  const [token, setToken] = useState<MixSymbol>("USDC");
  const [amount, setAmount] = useState("");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [stage, setStage] = useState<Stage>({ s: "form" });
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [phone, setPhone] = useState(false);
  const target = normalise(to);
  const base = toBaseUnits(amount, TOKENS[token].decimals);

  // resolve the recipient as they type
  useEffect(() => {
    setWho(null);
    setWhoError("");
    if (!target || !(isHandle(target) || isSolAddress(to.trim()))) return;
    const ctrl = { live: true };
    const t = setTimeout(async () => {
      try {
        const r = await api.recipient(isSolAddress(to.trim()) ? to.trim() : target);
        if (ctrl.live) setWho(r);
      } catch (e) {
        if (ctrl.live) setWhoError(explain((e as ApiError).code));
      }
    }, 300);
    return () => {
      ctrl.live = false;
      clearTimeout(t);
    };
  }, [target, to]);

  useEffect(() => {
    setBalance(null);
    if (!w.address) return;
    let live = true;
    void balanceOf(w.address, token).then((b) => live && setBalance(b));
    return () => {
      live = false;
    };
  }, [w.address, token, stage.s === "done"]);

  useEffect(() => {
    if (stage.s !== "review") return;
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [stage.s]);

  const signed = who?.profile ? verifyProfile(who.profile) : null;
  const self = !!w.address && who?.wallet === w.address;
  const tooMuch = balance !== null && base !== null && base > balance;
  const canQuote = !!who && !!base && !self && signed !== false && !tooMuch;

  async function review() {
    let payer = w.address;
    if (!payer) {
      try {
        payer = await w.requestConnect();
      } catch {
        return; // picker closed
      }
    }
    if (!who || !base) return;
    if (who.wallet === payer) return void toast.error("That’s your own wallet", "Pick someone else to pay.");
    setStage({ s: "quoting" });
    try {
      const quote = await api.quote({ to: who.handle ?? who.wallet, payer, inputMint: TOKENS[token].mint, amount: base.toString() });
      setNow(Math.floor(Date.now() / 1000));
      setStage({ s: "review", quote, check: null });
      const check = await checkQuote(quote, who);
      setStage((st) => (st.s === "review" && st.quote.quoteId === quote.quoteId ? { ...st, check } : st));
    } catch (e) {
      setStage({ s: "form" });
      toast.error("Couldn’t prepare this payment", explain(e instanceof ApiError ? e.code : "UPSTREAM_UNAVAILABLE"));
    }
  }

  async function pay(quote: Quote) {
    setStage({ s: "signing", quote });
    let signature: string;
    try {
      signature = await w.signAndSend(quote.transaction);
    } catch (e) {
      const we = e as WalletError;
      setStage({ s: "review", quote, check: null });
      if (we.code === "REJECTED") toast.info("Cancelled in your wallet", "Nothing was sent.");
      else toast.error("Your wallet couldn’t send it", we.message && we.message !== "FAILED" ? we.message : "Try again.");
      void checkQuote(quote, who!).then((check) => setStage((st) => (st.s === "review" ? { ...st, check } : st)));
      return;
    }
    setStage({ s: "confirming", quote, signature });
    for (let i = 0; i < 40; i++) {
      try {
        const r = await api.confirm(quote.quoteId, signature);
        if (r.status === "confirmed" && r.receipt) {
          toast.success("Payment confirmed", `${quote.recipient.handle ? "@" + quote.recipient.handle : short(quote.recipient.wallet)} received every share.`);
          return setStage({ s: "done", receipt: r.receipt });
        }
      } catch (e) {
        const code = e instanceof ApiError ? e.code : "";
        if (code === "TX_FAILED") {
          setStage({ s: "form" });
          return void toast.error("Payment failed on Solana", explain("TX_FAILED"));
        }
        if (code && code !== "OFFLINE" && code !== "UPSTREAM_UNAVAILABLE") break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    toast.info("Payment sent", "Still confirming. It will appear under Payments once Solana finalizes it.");
    setStage({ s: "sent", quote, signature });
  }

  const reset = () => {
    setStage({ s: "form" });
    setAmount("");
  };

  // ---------- done ----------
  if (stage.s === "done" || stage.s === "sent") {
    const r = stage.s === "done" ? stage.receipt : null;
    const sig = r?.signature ?? (stage.s === "sent" ? stage.signature : "");
    return (
      <section className="formSurface panel payDone">
        <BadgeCheck size={34} className="okIcon" />
        <h2>{r ? "Paid" : "Sent"}</h2>
        <p>
          {r
            ? `${who?.handle ? "@" + who.handle : short(r.recipient)} received ${r.legs.map((l) => `${fromBaseUnits(l.delivered, TOKENS[l.token].decimals, 6)} ${l.token}`).join(" + ")}.`
            : "Your transaction was sent. Aliquot records it as soon as the network shows it."}
        </p>
        {r && (
          <div className="legLines">
            {r.legs.map((l) => (
              <div className="legLine" key={l.token}>
                <TokenLabel token={l.token} />
                <span>
                  {fromBaseUnits(l.delivered, TOKENS[l.token].decimals, 6)} {l.token}
                  <small>min {fromBaseUnits(l.minOut, TOKENS[l.token].decimals, 6)}</small>
                </span>
              </div>
            ))}
            <div className="legLine">
              <span>Check</span>
              <span className={r.verified ? "good" : "warn"}>{r.verified ? "Every share arrived in full" : "A share arrived below its minimum"}</span>
            </div>
          </div>
        )}
        <div className="actions">
          <a className="smallBtn" href={solscanTx(sig)} target="_blank" rel="noreferrer">
            View on Solscan <ExternalLink size={13} />
          </a>
          <button className="solidBtn" onClick={reset}>
            New payment
          </button>
        </div>
      </section>
    );
  }

  // ---------- review / signing / confirming ----------
  if (stage.s === "review" || stage.s === "signing" || stage.s === "confirming") {
    const q = stage.quote;
    const left = q.expiresAt - now;
    const expired = stage.s === "review" && left <= 0;
    const inSym = symbolOf(q.inputMint) ?? token;
    const check = stage.s === "review" ? stage.check : null;
    const blocked = check?.status === "mismatch";
    const fee = BigInt(q.networkFeeLamports) + BigInt(q.rentLamports);
    return (
      <section className="formSurface panel payReview">
        <div className="formIntro">
          <h2>
            Pay {fromBaseUnits(q.amountIn, TOKENS[inSym].decimals)} {inSym}
            {q.valueUsd && <small> ≈ ${Number(q.valueUsd).toFixed(2)}</small>}
          </h2>
          <p>
            To <b>{q.recipient.handle ? `@${q.recipient.handle}` : short(q.recipient.wallet)}</b> · {short(q.recipient.wallet)}
          </p>
        </div>
        <div className="legLines">
          {q.legs.map((l) => (
            <div className="legLine" key={l.token}>
              <TokenLabel token={l.token} />
              <span>
                {l.kind === "swap" ? "≈ " : ""}
                {fromBaseUnits(l.expectedOut, TOKENS[l.token].decimals, 6)} {l.token}
                <small>
                  {l.bps / 100}% · {l.kind === "swap" ? `at least ${fromBaseUnits(l.minOut, TOKENS[l.token].decimals, 6)}${l.route.length ? ` · via ${l.route.join(" + ")}` : ""}` : "sent as is"}
                </small>
              </span>
            </div>
          ))}
          <div className="legLine">
            <span>Network fee</span>
            <span>
              ≈ {fromBaseUnits(fee, 9, 6)} SOL
              {q.newAccounts > 0 && <small>includes one-time setup of {q.newAccounts} token account{q.newAccounts > 1 ? "s" : ""} for the recipient</small>}
            </span>
          </div>
          {BigInt(q.fee) > 0n && (
            <div className="legLine">
              <span>Aliquot fee</span>
              <span>
                {fromBaseUnits(q.fee, TOKENS[inSym].decimals, 6)} {inSym}
              </span>
            </div>
          )}
        </div>
        <p className={"checkLine " + (check?.status ?? "pending")} role="status">
          {check === null ? (
            <>
              <Loader2 size={14} className="spin" /> Double-checking in your browser…
            </>
          ) : check.status === "ok" ? (
            <>
              <ShieldCheck size={14} /> Checked in your browser: every share reaches {q.recipient.handle ? "@" + q.recipient.handle : "the recipient"}, or nothing moves.
            </>
          ) : check.status === "mismatch" ? (
            <>
              <CircleAlert size={14} /> Stopped: {check.reason}
            </>
          ) : check.status === "would-fail" ? (
            <>
              <CircleAlert size={14} /> This would fail right now (often a price move). Refresh the quote.
            </>
          ) : (
            <>
              <CircleAlert size={14} /> Couldn’t double-check from your browser. Your wallet still shows a preview before you approve.
            </>
          )}
        </p>
        <div className="actions">
          <button className="smallBtn" onClick={() => setStage({ s: "form" })} disabled={stage.s !== "review"}>
            Back
          </button>
          {expired || check?.status === "would-fail" ? (
            <button className="solidBtn" onClick={review}>
              <RefreshCw size={14} /> Refresh quote
            </button>
          ) : (
            <button className="solidBtn" disabled={stage.s !== "review" || blocked} onClick={() => pay(q)}>
              {stage.s === "signing" ? (
                <>
                  <Loader2 size={14} className="spin" /> Approve in {w.wallet?.name ?? "your wallet"}…
                </>
              ) : stage.s === "confirming" ? (
                <>
                  <Loader2 size={14} className="spin" /> Confirming on Solana…
                </>
              ) : (
                <>
                  <WalletIcon size={14} /> Pay with {w.wallet?.name ?? "wallet"} · {left}s
                </>
              )}
            </button>
          )}
        </div>
        <p className="muted small">All shares settle in one Solana transaction. If any share can’t meet its minimum, the whole payment reverts and you keep your funds.</p>
      </section>
    );
  }

  // ---------- form ----------
  const quoting = stage.s === "quoting";
  return (
    <section className="formSurface panel payForm">
      <div className="formIntro">
        <h2>Pay someone</h2>
        <p>Pay in SOL, USDC or USDT. Each person receives their own mix, in one transaction.</p>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canQuote || !w.address) void review();
        }}
      >
        <label>
          To
          <input
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="name or Solana address"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby="who"
          />
        </label>
        <div id="who" className="whoCard" aria-live="polite">
          {who ? (
            <>
              <div>
                <b>{who.handle ? `@${who.handle}` : short(who.wallet)}</b>
                <small>{short(who.wallet)}</small>
              </div>
              <div className="mixChips">
                {who.legs.map((l) => (
                  <span key={l.token} className="mixChip">
                    <TokenLogo token={l.token} /> {l.bps / 100}% {l.token}
                  </span>
                ))}
              </div>
              <small className={signed === false ? "warn" : "good"}>
                {who.isDefault ? "No Aliquot profile: arrives as USDC" : signed ? "✓ Mix signed by this wallet" : "Signature doesn’t verify: don’t pay"}
              </small>
            </>
          ) : whoError ? (
            <small className="warn">{whoError}</small>
          ) : target ? (
            <small className="muted">Looking up…</small>
          ) : (
            <small className="muted">Enter an Aliquot name, like studio, or any Solana address.</small>
          )}
        </div>
        <div className="twoFields">
          <label>
            Amount
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", "."))} placeholder="0.00" aria-invalid={tooMuch} />
          </label>
          <label>
            Pay with
            <span className="tokenSelect">
              <TokenLogo token={token} />
              <select value={token} onChange={(e) => setToken(e.target.value as MixSymbol)} aria-label="Token">
                {SYMBOLS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </span>
          </label>
        </div>
        {w.address && (
          <p className="muted small balanceLine">
            Balance: {balance === null ? "…" : `${fromBaseUnits(balance, TOKENS[token].decimals, 6)} ${token}`}
            {balance !== null && balance > 0n && (
              <button
                type="button"
                className="textBtn"
                onClick={() => {
                  const max = token === "SOL" ? (balance > SOL_RESERVE ? balance - SOL_RESERVE : 0n) : balance;
                  setAmount(fromBaseUnits(max, TOKENS[token].decimals).replaceAll(",", ""));
                }}
              >
                Max
              </button>
            )}
            {tooMuch && <span className="warn"> · more than your balance</span>}
          </p>
        )}
        {self && <p className="warn small">That’s your own wallet.</p>}
        <div className="actions">
          {w.address ? (
            <button className="solidBtn" disabled={!canQuote || quoting}>
              {quoting ? <Loader2 size={14} className="spin" /> : <ArrowRight size={14} />} {quoting ? "Preparing…" : "Review payment"}
            </button>
          ) : (
            <button className="solidBtn" disabled={quoting}>
              <WalletIcon size={14} /> Connect wallet to pay
            </button>
          )}
          {who?.handle && base && (
            <button type="button" className="smallBtn" onClick={() => setPhone(!phone)} aria-expanded={phone}>
              <QrCode size={14} /> Pay from phone
            </button>
          )}
        </div>
        {phone && who?.handle && base && <PhoneQr to={who.handle} mint={TOKENS[token].mint} amount={amount} />}
      </form>
    </section>
  );
}

function PhoneQr({ to, mint, amount }: { to: string; mint: string; amount: string }) {
  const url = useMemo(() => solanaPayUrl(to, mint, amount), [to, mint, amount]);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (url && canvas.current) void QRCode.toCanvas(canvas.current, url, { width: 208, margin: 1 });
  }, [url]);
  if (!url) return <p className="muted small">Phone payments need the Aliquot API on a public HTTPS address (set VITE_API_URL).</p>;
  return (
    <div className="phoneQr">
      <canvas ref={canvas} aria-label="Solana Pay QR code" />
      <p className="muted small">Scan with Phantom, Solflare or any Solana Pay wallet. It builds the same transaction for your phone wallet.</p>
    </div>
  );
}
