import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Check, Copy, Printer } from "lucide-react";
import { Footer, Nav } from "./Marketing";
import { profileMessage, type MixLeg, type MixSymbol } from "./profile";
import { Label } from "./ui";

const SECTIONS: [string, string][] = [
  ["abstract", "Abstract"],
  ["problem", "1. The problem"],
  ["design", "2. Design: no program"],
  ["profiles", "3. Signed profiles"],
  ["build", "4. Building a payment"],
  ["split", "5. Splitting an amount"],
  ["atomic", "6. All or nothing"],
  ["receipts", "7. Receipts"],
  ["trust", "8. Trust model"],
  ["costs", "9. Costs"],
  ["limits", "10. Limits"],
  ["refs", "References"],
];

const EXAMPLE = {
  handle: "studio",
  wallet: "5tudioQ8zL1n9VQbK7cJ3pWmX2rT6yHdA4sGf1eNa11c",
  legs: [
    { token: "SOL", bps: 5000 },
    { token: "USDC", bps: 3000 },
    { token: "USDT", bps: 2000 },
  ] as MixLeg[],
  slippageBps: 50,
  version: 1,
  issuedAt: "2026-12-27T09:00:00.000Z",
};

const DECIMALS: Record<MixSymbol, number> = { SOL: 9, USDC: 6, USDT: 6 };
const MIXES: [string, MixLeg[]][] = [
  ["50 · 30 · 20", EXAMPLE.legs],
  ["33 · 33 · 34", [{ token: "SOL", bps: 3300 }, { token: "USDC", bps: 3300 }, { token: "USDT", bps: 3400 }]],
  ["Half SOL, half USDC", [{ token: "SOL", bps: 5000 }, { token: "USDC", bps: 5000 }]],
  ["All USDC", [{ token: "USDC", bps: 10000 }]],
];

/** The backend's rule (backend/src/solana/build.ts splitAmount): fee off the top, shares floored, last share takes the rest. */
function split(amount: bigint, legs: MixLeg[], feeBps: number) {
  const fee = (amount * BigInt(feeBps)) / 10_000n;
  const net = amount - fee;
  let left = net;
  const shares = legs.map((l, i) => {
    const s = i === legs.length - 1 ? left : (net * BigInt(l.bps)) / 10_000n;
    left -= s;
    return s;
  });
  return { fee, net, shares };
}
const toBase = (v: string, d: number): bigint | null => {
  const m = /^(\d{0,12})(?:\.(\d*))?$/.exec(v.trim());
  if (!m || (!m[1] && !m[2])) return null;
  return BigInt(m[1] || "0") * 10n ** BigInt(d) + BigInt(((m[2] ?? "") + "0".repeat(d)).slice(0, d) || "0");
};
const fmt = (v: bigint, d: number) => {
  const s = v.toString().padStart(d + 1, "0");
  return `${s.slice(0, -d)}.${s.slice(-d)}`;
};

function SplitCalculator() {
  const [token, setToken] = useState<MixSymbol>("USDC");
  const [amount, setAmount] = useState("10.000001");
  const [mix, setMix] = useState(1);
  const [feeBps, setFeeBps] = useState(0);
  const d = DECIMALS[token];
  const base = toBase(amount, d);
  const legs = MIXES[mix]![1];
  const out = base !== null && base > 0n ? split(base, legs, feeBps) : null;
  return (
    <div className="wpCalc">
      <div className="wpCalcControls">
        <label>
          Payer sends
          <span className="wpCalcAmount">
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
            <select value={token} onChange={(e) => setToken(e.target.value as MixSymbol)} aria-label="Token">
              <option>USDC</option>
              <option>USDT</option>
              <option>SOL</option>
            </select>
          </span>
        </label>
        <label>
          Recipient’s mix
          <select value={mix} onChange={(e) => setMix(Number(e.target.value))}>
            {MIXES.map(([n], i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="wpCalcFee">
          <span>Aliquot fee</span>
          <div className="segmented" role="group" aria-label="Aliquot fee">
            {[0, 25, 50, 100].map((b) => (
              <button key={b} type="button" aria-pressed={feeBps === b} onClick={() => setFeeBps(b)}>
                {b} bps
              </button>
            ))}
          </div>
        </div>
      </div>
      {out ? (
        <table className="wpCalcTable">
          <thead>
            <tr>
              <th>Part</th>
              <th>Rule</th>
              <th>Base units</th>
              <th>{token}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="muted">
              <td>Fee</td>
              <td>amount × {feeBps} / 10,000, floored</td>
              <td>{out.fee.toString()}</td>
              <td>{fmt(out.fee, d)}</td>
            </tr>
            {legs.map((l, i) => (
              <tr key={l.token}>
                <td>
                  <b>{l.token} share</b> · {l.bps / 100}%
                </td>
                <td>{i === legs.length - 1 ? "what’s left (takes the rounding)" : `net × ${l.bps} / 10,000, floored`}</td>
                <td>{out.shares[i]!.toString()}</td>
                <td>{fmt(out.shares[i]!, d)}</td>
              </tr>
            ))}
            <tr className="sumRow">
              <td>Total</td>
              <td>fee + shares = amount, exactly</td>
              <td>{(out.fee + out.shares.reduce((a, b) => a + b, 0n)).toString()}</td>
              <td>{fmt(out.fee + out.shares.reduce((a, b) => a + b, 0n), d)}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p className="wpCalcEmpty">Enter an amount with up to {d} decimals.</p>
      )}
      <p className="wpCaption">
        Shares in the token the payer sends are transferred as is; the others are swapped, each with its own minimum. Try 10.000001 USDC into 33 · 33 · 34: the
        last share absorbs the leftover base unit so nothing is lost or created.
      </p>
    </div>
  );
}

function CopyBlock({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="wpCode">
      <button
        className="smallBtn"
        onClick={async () => {
          await navigator.clipboard?.writeText(text).catch(() => undefined);
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        }}
      >
        {done ? <Check size={13} /> : <Copy size={13} />} {done ? "Copied" : "Copy"}
      </button>
      <pre>{text}</pre>
    </div>
  );
}

export default function Whitepaper() {
  const [active, setActive] = useState("abstract");
  const [progress, setProgress] = useState(0);
  const message = useMemo(() => profileMessage(EXAMPLE), []);

  useEffect(() => {
    const els = SECTIONS.map(([id]) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const ob = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    els.forEach((e) => ob.observe(e));
    const onScroll = () => {
      const h = document.documentElement;
      setProgress(Math.min(1, h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight)));
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    return () => (ob.disconnect(), removeEventListener("scroll", onScroll));
  }, []);

  return (
    <>
      <div className="wpProgress" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />
      <Nav />
      <main className="frame reading wpPage">
        <header>
          <Label>Whitepaper · v0.2 · December 2026</Label>
          <h1>Aliquot: receive-mix payments on Solana without a program.</h1>
          <p>How a recipient’s chosen split of SOL, USDC and USDT is applied inside every payment, in one atomic transaction built from programs Solana already runs.</p>
          <div className="actions wpActions">
            <button className="smallBtn" onClick={() => print()}>
              <Printer size={14} /> Save as PDF
            </button>
            <a className="plainCta" href="/roadmap">
              Roadmap <ArrowUpRight size={13} />
            </a>
          </div>
        </header>
        <div className="readingLayout">
          <aside aria-label="Contents">
            <small className="wpTocLabel">Contents</small>
            {SECTIONS.map(([id, t]) => (
              <a key={id} href={"#" + id} aria-current={active === id ? "location" : undefined}>
                {t}
              </a>
            ))}
          </aside>
          <article>
            <section id="abstract">
              <h2>Abstract</h2>
              <p>
                A recipient publishes a profile, signed by their wallet, that names how incoming value should arrive: for example 50% SOL, 30% USDC and 20% USDT.
                A payer sends whichever of those tokens they hold. Aliquot’s server builds a single Solana transaction that transfers the shares already in the
                payer’s token and swaps the others through Jupiter, each swap with a minimum output derived from the recipient’s price protection. The payer’s
                wallet signs it; Solana executes it atomically. Aliquot deploys no on-chain program and never holds keys or funds.
              </p>
            </section>

            <section id="problem">
              <h2>1. The problem</h2>
              <p>
                On every chain, the payer decides what arrives. A recipient who wants part of their income in SOL and the rest in two stablecoins has to wait
                for each payment to land, then make the swaps themselves, paying fees and taking price risk on every one. Payment links and invoices name an
                amount, not a portfolio.
              </p>
              <p>
                Aliquot moves that choice to the recipient. They set it once; every payer’s transaction carries it out, whatever token the payer starts with.
              </p>
            </section>

            <section id="design">
              <h2>2. Design: no program</h2>
              <p>
                The usual way to build this is a router contract that receives the payment, swaps and forwards each share. On Solana that is unnecessary: a
                transaction can hold many instructions from different programs, and it succeeds or fails as a whole. Aliquot therefore composes each payment
                from existing programs:
              </p>
              <ul>
                <li>
                  <b>System</b> and <b>SPL Token</b> for transfers, and <b>Associated Token Account</b> to create any token account the recipient lacks.
                </li>
                <li>
                  <b>Jupiter</b> for swaps, routed to deliver straight into the recipient’s accounts, with native SOL unwrapped to their wallet.
                </li>
                <li>
                  <b>SPL Memo</b> to label the transaction with its quote, and <b>Compute Budget</b> to set compute and priority fees.
                </li>
              </ul>
              <p>
                There is no upgrade authority, no deployed bytecode and no deployment cost. The trade is that the logic lives off-chain, in the server that
                builds transactions and in the browser that checks them (section 8).
              </p>
            </section>

            <section id="profiles">
              <h2>3. Signed profiles</h2>
              <p>
                A profile binds a name to a wallet and a mix. The recipient’s wallet signs a fixed, human-readable message with ed25519 (Solana’s{" "}
                <code>signMessage</code>); signing is free and moves nothing. This is the exact text, for the example profile:
              </p>
              <CopyBlock text={message} />
              <ul>
                <li>Names are 3–32 characters of a–z, 0–9 and inner hyphens; a short list (dashboard, pay, admin…) is reserved.</li>
                <li>A mix has one to three distinct tokens, each at least 1%, summing to exactly 100%. Price protection is 0.3%, 0.5% or 1%.</li>
                <li>
                  The issue time must be within 15 minutes of the server’s clock, and each version must be higher than the last, so an old signature can’t be
                  replayed to roll a profile back.
                </li>
                <li>A wallet with no profile receives 100% USDC.</li>
              </ul>
              <p>
                The server stores profiles; it cannot alter one without invalidating the signature, and the payer’s browser verifies that signature again
                before every payment.
              </p>
            </section>

            <section id="build">
              <h2>4. Building a payment</h2>
              <ol>
                <li>
                  <b>Resolve.</b> The name or address resolves to the recipient’s wallet and signed mix.
                </li>
                <li>
                  <b>Quote.</b> For each share not already in the payer’s token, the server asks Jupiter for a route with the recipient’s slippage, delivered to
                  the recipient. Quotes for all shares run in parallel.
                </li>
                <li>
                  <b>Wrap once.</b> When the payer sends SOL into more than one swap, the transaction wraps the total once and every swap draws from it. Letting
                  each swap wrap and unwrap on its own breaks the second swap, because the first one’s cleanup closes the shared account.
                </li>
                <li>
                  <b>Fit.</b> A Solana transaction is capped at 1,232 bytes and 64 accounts. If the first build is too large, the server re-quotes with simpler
                  routes (48, 32, 24, 16, then 12 accounts per swap) until it fits. It never splits a payment across transactions.
                </li>
                <li>
                  <b>Simulate.</b> The unsigned transaction is simulated against mainnet. The compute limit is set from the result, and the priority fee from
                  recent network fees, within a ceiling. A price move between quote and simulation triggers one automatic re-quote.
                </li>
                <li>
                  <b>Label.</b> A memo <code>aliquot:&lt;quote id&gt;</code> ties the transaction to its quote. The quote is valid for 45 seconds.
                </li>
              </ol>
            </section>

            <section id="split">
              <h2>5. Splitting an amount</h2>
              <p>
                Amounts are integers in each token’s base units (lamports for SOL, millionths for USDC and USDT). The optional Aliquot fee comes off the top;
                every share but the last is floored; the last share takes whatever remains. The parts always add up to the amount sent, to the last base
                unit. Try it:
              </p>
              <SplitCalculator />
            </section>

            <section id="atomic">
              <h2>6. All or nothing</h2>
              <p>
                Each swap instruction carries a minimum output: the quoted amount less the recipient’s price protection. Jupiter’s program enforces it on chain.
                If any swap would deliver less, that instruction fails, and with it the entire transaction: no share arrives, the payer keeps their tokens, and
                only the network fee is spent. There is no partial state to unwind, no escrow and no refund flow. The payer simply pays again at a fresh quote.
              </p>
            </section>

            <section id="receipts">
              <h2>7. Receipts</h2>
              <p>
                A receipt is recorded only from the chain. After the wallet sends the transaction, the server reads it at confirmed commitment and checks that it
                succeeded, that the fee payer is the quoted payer, that the memo names the quote, and that the recipient’s balance of each token rose by at
                least that share’s minimum. Nothing the client reports is trusted.
              </p>
              <p>
                A background watcher covers payers who close the page early: it scans the recipient’s recent signatures for quote memos, records any it finds
                the same way, and later marks receipts finalized.
              </p>
            </section>

            <section id="trust">
              <h2>8. Trust model</h2>
              <p>Without a program, the question is what a dishonest or compromised server could do, and what stops it.</p>
              <div className="wpTable">
                <table>
                  <thead>
                    <tr>
                      <th>Risk</th>
                      <th>Defence</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Server swaps in a different recipient wallet</td>
                      <td>The browser verifies the recipient’s signature and that the quote pays the wallet that signed.</td>
                    </tr>
                    <tr>
                      <td>Server changes the split</td>
                      <td>The browser compares the quote’s shares with the signed mix and refuses to continue on any difference.</td>
                    </tr>
                    <tr>
                      <td>Transaction does something other than the quote says</td>
                      <td>
                        The browser simulates the exact bytes and checks each share reaches the recipient at or above its minimum; the wallet shows its own
                        preview before signing.
                      </td>
                    </tr>
                    <tr>
                      <td>Server keeps funds</td>
                      <td>It never has custody: the payer’s wallet signs and sends, and funds move directly from payer to recipient.</td>
                    </tr>
                    <tr>
                      <td>Fake receipts</td>
                      <td>Receipts are derived from confirmed on-chain balance changes; anyone can check the linked transaction on an explorer.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p>
                The browser’s RPC calls go through a narrow relay on the API (six read and send methods, rate limited), because public Solana endpoints refuse
                browser origins and provider keys must stay off the client.
              </p>
            </section>

            <section id="costs">
              <h2>9. Costs</h2>
              <ul>
                <li>
                  <b>Network.</b> The payer pays Solana’s base fee and a priority fee, typically a fraction of a cent.
                </li>
                <li>
                  <b>Token accounts.</b> About 0.002 SOL of rent for each token account the recipient doesn’t have yet, paid once by the payer and shown before
                  signing.
                </li>
                <li>
                  <b>Swaps.</b> Route fees and price impact are inside each quote; the minimum output bounds the worst case.
                </li>
                <li>
                  <b>Aliquot.</b> A configurable fee from 0 to 100 bps of the payment, taken in the same transaction and shown before approval. It is set to 0.
                </li>
              </ul>
            </section>

            <section id="limits">
              <h2>10. Limits</h2>
              <ul>
                <li>Three tokens per mix keeps every payment inside one transaction; more tokens wait on route depth and size checks (Roadmap, phase 04).</li>
                <li>Large payments see more price impact; the recipient’s price protection caps it, so very large amounts may revert rather than fill.</li>
                <li>USDC and USDT carry their issuers’ risks. A frozen token account makes payments involving it fail.</li>
                <li>New payments need the API to be reachable. Funds are never at risk from an outage, because none are held.</li>
              </ul>
            </section>

            <section id="refs">
              <h2>References</h2>
              <ul className="wpRefs">
                <li>
                  <a href="https://solana.com/docs/core/transactions">Solana: transactions and instructions</a>
                </li>
                <li>
                  <a href="https://dev.jup.ag/docs/swap-api">Jupiter Swap API</a>
                </li>
                <li>
                  <a href="https://spl.solana.com/memo">SPL Memo program</a>
                </li>
                <li>
                  <a href="https://docs.solanapay.com/spec">Solana Pay specification (transaction requests)</a>
                </li>
                <li>
                  <a href="https://github.com/wallet-standard/wallet-standard">Wallet Standard</a>
                </li>
              </ul>
            </section>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
