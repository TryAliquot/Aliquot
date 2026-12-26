import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, ChartNoAxesCombined, ExternalLink, Layers3, ReceiptText, RefreshCw, ShieldCheck, Wallet as WalletIcon } from "lucide-react";
import { api, ApiError, explain, type Receipt } from "./api";
import { fromBaseUnits, short, solscanTx, symbolOf, TOKENS, usd } from "./solana";
import { TokenLabel } from "./TokenLogo";
import { Modal, Status } from "./ui";
import { Glass } from "./Glass";
import { useWallet } from "./wallet";
import { toast } from "./toast";

/** Receipts for the connected wallet, newest first, with "load more". */
export function useReceipts() {
  const { address } = useWallet();
  const [items, setItems] = useState<Receipt[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const load = useCallback(
    async (more = false) => {
      if (!address) return setItems(null);
      try {
        const r = await api.history(address, "any", more ? (cursor ?? undefined) : undefined);
        setItems((prev) => (more && prev ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
      } catch (e) {
        toast.error("Couldn’t load payments", explain(e instanceof ApiError ? e.code : ""));
        if (!more) setItems([]);
      }
    },
    [address, cursor],
  );
  useEffect(() => {
    setItems(null);
    setCursor(null);
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);
  return { items, more: cursor ? () => load(true) : null, reload: () => load(false), address };
}

const amountIn = (r: Receipt) => {
  const s = symbolOf(r.inputMint);
  return s ? `${fromBaseUnits(r.amountIn, TOKENS[s].decimals, 4)} ${s}` : `${r.amountIn} units`;
};
const when = (t: number) => new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ReceiptTable({ rows, me, open }: { rows: Receipt[]; me: string; open: (r: Receipt) => void }) {
  if (rows.length === 0) return <p className="muted emptyRow">No payments yet.</p>;
  return (
    <div className="tableScroll">
      <table>
        <thead>
          <tr>
            <th>Direction</th>
            <th>With</th>
            <th>When</th>
            <th>Paid</th>
            <th>Value</th>
            <th>Status</th>
            <th aria-label="Open" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const incoming = r.recipient === me;
            const other = incoming ? r.payer : r.handle ? `@${r.handle}` : r.recipient;
            return (
              <tr key={r.signature}>
                <td>
                  <span className={"dir " + (incoming ? "in" : "out")}>
                    {incoming ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />} {incoming ? "Received" : "Sent"}
                  </span>
                </td>
                <td className="address">{other.startsWith("@") ? other : short(other)}</td>
                <td>{when(r.blockTime)}</td>
                <td>{amountIn(r)}</td>
                <td>{usd(r.valueUsdMicro)}</td>
                <td>
                  <Status>{r.verified ? (r.finalized ? "Settled" : "Confirmed") : "Short"}</Status>
                </td>
                <td>
                  <button className="iconbtn" aria-label={`Open payment ${short(r.signature)}`} onClick={() => open(r)}>
                    <ArrowRight size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ReceiptDetail({ r, close }: { r: Receipt; close: () => void }) {
  return (
    <Modal title="Payment" close={close}>
      <div className="quoteBox">
        <small>{when(r.blockTime)}</small>
        <h2>{amountIn(r)}</h2>
        <Status>{r.verified ? "Every share arrived in full" : "A share arrived below its minimum"}</Status>
      </div>
      <dl>
        <dt>From</dt>
        <dd className="address">{r.payer}</dd>
        <dt>To</dt>
        <dd className="address">
          {r.handle ? `@${r.handle} · ` : ""}
          {r.recipient}
        </dd>
        <dt>Value at payment</dt>
        <dd>{usd(r.valueUsdMicro)}</dd>
        <dt>Finality</dt>
        <dd>{r.finalized ? "Finalized" : "Confirmed"}</dd>
      </dl>
      {r.legs.map((l) => (
        <div className="legLine" key={l.token}>
          <TokenLabel token={l.token} />
          <span>
            {fromBaseUnits(l.delivered, TOKENS[l.token].decimals, 6)} {l.token}
            <small>minimum {fromBaseUnits(l.minOut, TOKENS[l.token].decimals, 6)}</small>
          </span>
        </div>
      ))}
      <p>
        <a className="smallBtn" href={solscanTx(r.signature)} target="_blank" rel="noreferrer">
          View transaction <ExternalLink size={13} />
        </a>
      </p>
      <p className="muted small">Amounts are read from the confirmed transaction’s balance changes. Anyone can check them on Solscan.</p>
    </Modal>
  );
}

export function ReceiptsView() {
  const { items, more, reload, address } = useReceipts();
  const [open, setOpen] = useState<Receipt | null>(null);
  const w = useWallet();
  if (!address) return <ConnectPrompt title="Your payments" text="Connect a wallet to see payments you’ve sent and received." onConnect={() => void w.requestConnect().catch(() => undefined)} />;
  return (
    <section className="receiptTable">
      <div className="tableTitle">
        <h3>All payments</h3>
        <button className="smallBtn" onClick={reload}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>
      {items === null ? <p className="muted">Loading…</p> : <ReceiptTable rows={items} me={address} open={setOpen} />}
      {more && (
        <button className="smallBtn" onClick={more}>
          Load more
        </button>
      )}
      {open && <ReceiptDetail r={open} close={() => setOpen(null)} />}
    </section>
  );
}

function ConnectPrompt({ title, text, onConnect }: { title: string; text: string; onConnect: () => void }) {
  return (
    <section className="formSurface panel emptyState">
      <WalletIcon size={26} />
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="actions">
        <button className="solidBtn" onClick={onConnect}>
          <WalletIcon size={14} /> Connect wallet
        </button>
      </div>
    </section>
  );
}

/** Daily received value for the last 30 days. */
function Bars({ rows, me }: { rows: Receipt[]; me: string }) {
  const days = useMemo(() => {
    const out: { label: string; micro: number }[] = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(start);
      d.setDate(d.getDate() - i);
      const next = +d + 86_400_000;
      const micro = rows.filter((r) => r.recipient === me && r.blockTime * 1000 >= +d && r.blockTime * 1000 < next).reduce((s, r) => s + Number(r.valueUsdMicro ?? 0), 0);
      out.push({ label: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }), micro });
    }
    return out;
  }, [rows, me]);
  const max = Math.max(1, ...days.map((d) => d.micro));
  return (
    <div className="panel chart">
      <div className="chartHead">
        <div>
          <h3>Received, last 30 days</h3>
          <p>USD value at the time of each payment</p>
        </div>
      </div>
      <div className="bars" role="img" aria-label="Daily received value, last 30 days">
        {days.map((d) => (
          <span key={d.label} title={`${d.label}: ${usd(String(d.micro))}`} style={{ height: `${Math.max(2, (d.micro / max) * 100)}%` }} className={d.micro ? "on" : ""} />
        ))}
      </div>
    </div>
  );
}

export function OverviewView({ go }: { go: (view: string) => void }) {
  const w = useWallet();
  const { items, address } = useReceipts();
  const [open, setOpen] = useState<Receipt | null>(null);
  if (!address)
    return (
      <section className="formSurface panel emptyState">
        <WalletIcon size={26} />
        <h2>Payments that arrive the way you want</h2>
        <p>Set a mix once: say 50% SOL, 30% USDC, 20% USDT. Whatever token someone pays with, it lands split that way, in one Solana transaction.</p>
        <div className="actions">
          <button className="solidBtn" onClick={() => void w.requestConnect().catch(() => undefined)}>
            <WalletIcon size={14} /> Connect wallet
          </button>
          <button className="smallBtn" onClick={() => go("pay")}>
            Pay someone
          </button>
        </div>
      </section>
    );

  const rows = items ?? [];
  const since = Date.now() / 1000 - 30 * 86_400;
  const received = rows.filter((r) => r.recipient === address && r.blockTime >= since);
  const volume = received.reduce((s, r) => s + Number(r.valueUsdMicro ?? 0), 0);
  const verified = rows.filter((r) => r.verified).length;
  const kpis = [
    { label: "Received", value: usd(String(volume)), desc: "Last 30 days", icon: ChartNoAxesCombined, tag: "30D" },
    { label: "Payments in", value: String(received.length).padStart(2, "0"), desc: "Last 30 days", icon: ReceiptText, tag: "IN" },
    {
      label: "Your mix",
      value: w.profile ? w.profile.legs.map((l) => l.bps / 100).join(" / ") : "—",
      desc: w.profile ? w.profile.legs.map((l) => l.token).join(" · ") : "Not set up yet",
      icon: Layers3,
      tag: "%",
    },
    { label: "Delivered in full", value: rows.length ? `${((100 * verified) / rows.length).toFixed(0)}%` : "—", desc: "Every share met its minimum", icon: ShieldCheck, tag: "CHECK" },
  ];
  return (
    <>
      {w.profile === null && (
        <div className="panel nudge">
          <span>
            <b>Create your pay link.</b> Choose a name and how you want to be paid.
          </span>
          <button className="solidBtn" onClick={() => go("receive")}>
            Set up <ArrowRight size={14} />
          </button>
        </div>
      )}
      <div className="kpiGrid">
        {kpis.map((k) => (
          <div key={k.label} className="panel kpi">
            <Glass />
            <div>
              <span>{k.label}</span>
              <small>{k.tag}</small>
            </div>
            <strong>{k.value}</strong>
            <footer>
              <k.icon size={14} />
              {k.desc}
            </footer>
          </div>
        ))}
      </div>
      <Bars rows={rows} me={address} />
      <div className="tableTitle">
        <h3>Recent payments</h3>
        <a href="/dashboard#receipts">
          View all <ArrowRight size={13} />
        </a>
      </div>
      {items === null ? <p className="muted">Loading…</p> : <ReceiptTable rows={rows.slice(0, 8)} me={address} open={setOpen} />}
      {open && <ReceiptDetail r={open} close={() => setOpen(null)} />}
    </>
  );
}
