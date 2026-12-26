import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, ExternalLink, Loader2, PenLine, Wand2, Wallet as WalletIcon } from "lucide-react";
import QRCode from "qrcode";
import { api, ApiError, explain } from "./api";
import type { MixLeg, MixSymbol } from "./profile";
import { isHandle, payLink, SYMBOLS, TOKENS } from "./solana";
import { TokenLogo } from "./TokenLogo";
import { useWallet, WalletError } from "./wallet";
import { toast } from "./toast";

const PRESETS: { label: string; legs: MixLeg[] }[] = [
  { label: "All USDC", legs: [{ token: "USDC", bps: 10_000 }] },
  { label: "Half SOL, half USDC", legs: [{ token: "SOL", bps: 5000 }, { token: "USDC", bps: 5000 }] },
  { label: "Stable split", legs: [{ token: "USDC", bps: 5000 }, { token: "USDT", bps: 5000 }] },
  { label: "50 · 30 · 20", legs: [{ token: "SOL", bps: 5000 }, { token: "USDC", bps: 3000 }, { token: "USDT", bps: 2000 }] },
];
const SLIPPAGE = [30, 50, 100];

type Shares = Record<MixSymbol, number>; // whole percent
const toShares = (legs: MixLeg[]): Shares => ({ SOL: 0, USDC: 0, USDT: 0, ...Object.fromEntries(legs.map((l) => [l.token, l.bps / 100])) });
/** Compares mixes by content: jsonb from the API reorders object keys, so JSON text comparisons never match. */
const mixKey = (legs: MixLeg[]) => legs.map((l) => `${l.token}:${l.bps}`).join(",");
const toLegs = (s: Shares): MixLeg[] => SYMBOLS.filter((t) => s[t] > 0).map((t) => ({ token: t, bps: Math.round(s[t] * 100) }));

export function GetPaidView() {
  const w = useWallet();
  const p = w.profile;
  const [handle, setHandle] = useState("");
  const [shares, setShares] = useState<Shares>(toShares(PRESETS[0]!.legs));
  const [slippage, setSlippage] = useState(50);
  const [avail, setAvail] = useState<{ ok: boolean; reason: string | null } | null>(null);
  const [busy, setBusy] = useState<"" | "draft" | "sign" | "save">("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (p) {
      setHandle(p.handle);
      setShares(toShares(p.legs));
      setSlippage(p.slippageBps);
    }
  }, [p]);

  const h = handle.trim().toLowerCase().replace(/^@/, "");
  useEffect(() => {
    setAvail(null);
    if (!h) return;
    if (!isHandle(h)) return setAvail({ ok: false, reason: "3–32 characters: a–z, 0–9 and inner hyphens" });
    if (p?.handle === h) return setAvail({ ok: true, reason: null });
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.available(h, w.address ?? undefined);
        if (live) setAvail({ ok: r.available, reason: r.reason === "taken" ? "Taken" : r.reason === "reserved" ? "Reserved" : r.reason });
      } catch {
        if (live) setAvail(null);
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [h, p?.handle, w.address]);

  const total = SYMBOLS.reduce((s, t) => s + shares[t], 0);
  const legs = toLegs(shares);
  const unchanged = !!p && p.handle === h && p.slippageBps === slippage && mixKey(p.legs) === mixKey(legs);
  const valid = avail?.ok && Math.abs(total - 100) < 1e-9 && legs.every((l) => l.bps >= 100 && Number.isInteger(l.bps));

  const setShare = (t: MixSymbol, v: number) => {
    setShares((s) => ({ ...s, [t]: Math.max(0, Math.min(100, Math.round(v))) }));
  };
  /** Puts whatever is missing (or extra) on the largest other share, so the total lands on 100% in one click. */
  const balance = () => {
    const diff = 100 - total;
    const others = SYMBOLS.filter((t) => shares[t] > 0).sort((a, b) => shares[b] - shares[a]);
    const t = others[0] ?? "USDC";
    setShare(t, shares[t] + diff);
  };

  async function save() {
    let wallet = w.address;
    if (!wallet) {
      try {
        wallet = await w.requestConnect();
      } catch {
        return;
      }
    }
    try {
      setBusy("draft");
      const d = await api.draft({ handle: h, wallet, legs, slippageBps: slippage });
      setBusy("sign");
      const signature = await w.signMessage(d.message);
      setBusy("save");
      await api.save({ ...d.fields, signature });
      await w.refreshProfile();
      toast.success(p ? "Changes saved" : "Your pay link is live", `@${h} · ${legs.map((l) => `${l.bps / 100}% ${l.token}`).join(", ")}`);
      setEditing(false);
    } catch (e) {
      if (e instanceof WalletError)
        e.code === "REJECTED"
          ? toast.info("Cancelled in your wallet", "Nothing was saved.")
          : toast.error(e.message === "UNSUPPORTED" ? "This wallet can’t sign messages" : "Your wallet couldn’t sign", e.message === "UNSUPPORTED" ? "Try Phantom, Solflare or Backpack." : e.message !== "FAILED" ? e.message : "Try again.");
      else toast.error("Couldn’t save your pay link", explain(e instanceof ApiError ? e.code : ""));
    } finally {
      setBusy("");
    }
  }

  if (!w.address)
    return (
      <section className="formSurface panel emptyState">
        <WalletIcon size={26} />
        <h2>Get paid your way</h2>
        <p>Pick a name and the mix you want. Anyone can then pay you in SOL, USDC or USDT, and it arrives split exactly how you asked.</p>
        <div className="actions">
          <button className="solidBtn" onClick={() => void w.requestConnect().catch(() => undefined)}>
            <WalletIcon size={14} /> Connect wallet to start
          </button>
        </div>
      </section>
    );

  if (p === undefined)
    return (
      <section className="formSurface panel">
        <p className="muted">
          <Loader2 size={14} className="spin" /> Loading your profile…
        </p>
      </section>
    );

  const showForm = !p || editing;
  return (
    <>
      {p && !editing && <ShareCard handle={p.handle} legs={p.legs} onEdit={() => setEditing(true)} />}
      {showForm && (
        <section className="formSurface panel getPaid">
          <div className="formIntro">
            <h2>{p ? "Edit your profile" : "Create your pay link"}</h2>
            <p>Your wallet signs this profile. Aliquot stores it but can’t change it: payers’ browsers check your signature before paying.</p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (valid && !unchanged) void save();
            }}
          >
            <label>
              Your name
              <input value={handle} onChange={(e) => (setHandle(e.target.value.trim().replace(/^@/, "").toLowerCase()))} placeholder="studio" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={32} />
              <small className={avail === null ? "muted" : avail.ok ? "good" : "warn"} aria-live="polite">
                {!h ? "Pick a name people can pay. Letters, numbers and dashes." : avail === null ? "Checking…" : avail.ok ? "✓ Available" : avail.reason}
              </small>
            </label>

            <fieldset className="mixField">
              <legend>How you want to receive</legend>
              <div className="presetRow">
                {PRESETS.map((pr) => (
                  <button type="button" key={pr.label} className={"chip" + (mixKey(toLegs(shares)) === mixKey(pr.legs) ? " on" : "")} onClick={() => setShares(toShares(pr.legs))}>
                    {pr.label}
                  </button>
                ))}
              </div>
              {SYMBOLS.map((t) => (
                <div className={"shareRow" + (shares[t] > 0 ? "" : " off")} key={t}>
                  <span className="assetName">
                    <TokenLogo token={t} />
                    <span>
                      <strong>{t}</strong>
                      <small>{TOKENS[t].name}</small>
                    </span>
                  </span>
                  <input type="range" min={0} max={100} step={1} value={shares[t]} onChange={(e) => setShare(t, Number(e.target.value))} aria-label={`${t} share`} />
                  <span className="pctInput">
                    <input type="number" min={0} max={100} step={1} value={shares[t]} onChange={(e) => setShare(t, Number(e.target.value))} aria-label={`${t} percent`} />%
                  </span>
                </div>
              ))}
              <div className={"mixTotal" + (total === 100 ? "" : " off")}>
                <div className="mixBar" role="img" aria-label={`Split: ${legs.map((l) => `${l.bps / 100}% ${l.token}`).join(", ") || "nothing yet"}`}>
                  {SYMBOLS.filter((t) => shares[t] > 0).map((t) => (
                    <i key={t} className={t} style={{ width: `${(shares[t] / Math.max(total, 100)) * 100}%` }} />
                  ))}
                </div>
                <div className="mixTotalRow">
                  <span>
                    <b>Total</b>
                    <small>{total === 100 ? "Every payment splits exactly this way." : total < 100 ? `${100 - total}% still to place` : `${total - 100}% over`}</small>
                  </span>
                  <strong className={total === 100 ? "good" : "warn"}>{total}%</strong>
                  {total !== 100 && (
                    <button type="button" className="smallBtn fixBtn" onClick={balance}>
                      <Wand2 size={14} /> Make it 100%
                    </button>
                  )}
                </div>
              </div>
            </fieldset>

            <label>
              Price protection
              <span className="segmented" role="group" aria-label="Maximum slippage">
                {SLIPPAGE.map((s) => (
                  <button type="button" key={s} aria-pressed={slippage === s} onClick={() => setSlippage(s)}>
                    {s / 100}%
                  </button>
                ))}
              </span>
              <small className="muted">A swapped share must arrive within this of the quoted price, or the payment reverts.</small>
            </label>

            <div className="actions">
              <button className="solidBtn" disabled={!valid || unchanged || busy !== ""}>
                {busy ? <Loader2 size={14} className="spin" /> : <PenLine size={14} />}{" "}
                {busy === "draft" ? "Preparing…" : busy === "sign" ? `Sign in ${w.wallet?.name ?? "your wallet"}…` : busy === "save" ? "Saving…" : p ? "Sign and save changes" : "Sign and create link"}
              </button>
              {p && (
                <button type="button" className="smallBtn" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              )}
            </div>
            <p className="muted small">Signing is free. It doesn’t send a transaction or move funds.</p>
          </form>
        </section>
      )}
    </>
  );
}

function ShareCard({ handle, legs, onEdit }: { handle: string; legs: MixLeg[]; onEdit: () => void }) {
  const link = useMemo(() => payLink(handle), [handle]);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) void QRCode.toCanvas(canvas.current, link, { width: 160, margin: 1 });
  }, [link]);
  return (
    <section className="formSurface panel shareCard">
      <div>
        <h2>@{handle}</h2>
        <div className="mixChips">
          {legs.map((l) => (
            <span key={l.token} className="mixChip">
              <TokenLogo token={l.token} /> {l.bps / 100}% {l.token}
            </span>
          ))}
        </div>
        <div className="linkRow">
          <code>{link.replace(/^https?:\/\//, "")}</code>
          <button
            className="smallBtn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                toast.success("Link copied", link.replace(/^https?:\/\//, ""));
              } catch {
                toast.error("Couldn’t copy", "Select the link and copy it by hand.");
              }
            }}
          >
            <Copy size={14} /> Copy link
          </button>
        </div>
        <div className="actions">
          <a className="smallBtn" href={link}>
            Open pay page <ExternalLink size={13} />
          </a>
          <button className="smallBtn" onClick={onEdit}>
            <PenLine size={14} /> Edit
          </button>
        </div>
      </div>
      <canvas ref={canvas} aria-label={`QR code for ${link}`} />
    </section>
  );
}
