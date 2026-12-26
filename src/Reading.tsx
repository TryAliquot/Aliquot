import { ArrowRight } from "lucide-react";
import { Nav, Footer } from "./Marketing";
import { Label } from "./ui";

export function Reading({ guide = false }: { guide?: boolean }) {
  const sections = guide
    ? [
        ["mix", "Receive-mix"],
        ["links", "Pay links and trust"],
        ["atomic", "All or nothing"],
        ["integration", "Under the hood"],
      ]
    : [
        ["question", "The question"],
        ["invoice", "The invoice"],
        ["comparison", "Comparable products"],
        ["constraints", "What needs proving"],
        ["sources", "Source notes"],
      ];
  return (
    <>
      <Nav />
      <main className="frame reading">
        <header>
          <Label>{guide ? "Protocol guide" : "Settlement research"}</Label>
          <h1>
            {guide
              ? "How Aliquot settles a payment."
              : "A $1,000 invoice, three ways to receive it."}
          </h1>
          <p>
            {guide
              ? "How a payment is built without a custom program, the choices a recipient makes and what a payer can check."
              : "A worked case study of recipient-set settlement on Solana, from the first quote to a reverted attempt."}
          </p>
        </header>
        <div className="readingLayout">
          <aside>
            {sections.map(([id, t]) => (
              <a key={id} href={"#" + id}>
                {t}
              </a>
            ))}
          </aside>
          <article>
            {guide ? (
              <>
                <section id="mix">
                  <h2>Receive-mix</h2>
                  <p>
                    A recipient picks a name and splits incoming payments
                    between SOL, USDC and USDT, in whole percentages that add up
                    to 100%. SOL arrives as native SOL. They also choose price
                    protection: the most a swapped share may slip from its
                    quote, from 0.3% to 1%. A wallet without a profile receives
                    everything as USDC.
                  </p>
                  <a href="/dashboard#receive">
                    Create your pay link <ArrowRight />
                  </a>
                </section>
                <section id="links">
                  <h2>Pay links and trust</h2>
                  <p>
                    The recipient’s wallet signs their profile: name, wallet,
                    mix, price protection, a version number and a timestamp.
                    Signing is free and moves no funds. Aliquot stores the
                    signed profile; versions only go up, so an old one can’t be
                    replayed.
                  </p>
                  <p>
                    Before a payer approves, their browser checks the
                    signature against the recipient’s wallet, confirms the quote
                    pays that wallet that mix, and simulates the unsigned
                    transaction to see each share reach the recipient. If
                    anything disagrees, the pay button stays disabled.
                  </p>
                  <a href="/dashboard#pay">
                    Make a payment <ArrowRight />
                  </a>
                </section>
                <section id="atomic">
                  <h2>All or nothing</h2>
                  <ol>
                    <li>
                      <b>Same token.</b> A share in the token the payer sends
                      is a plain transfer.
                    </li>
                    <li>
                      <b>Swap.</b> Other shares swap through Jupiter, each with
                      a minimum output set by the recipient’s price protection.
                    </li>
                    <li>
                      <b>One transaction.</b> Every share, any one-time token
                      account setup, and a memo naming the quote go into a single
                      Solana transaction.
                    </li>
                    <li>
                      <b>Revert.</b> If any swap would deliver less than its
                      minimum, the whole transaction fails. Nothing arrives; the
                      payer keeps their tokens and spends only the network fee.
                    </li>
                  </ol>
                  <p>
                    Aliquot’s own fee is configurable and off by default. When
                    on, it is taken from the payment in the same transaction and
                    shown before approval.
                  </p>
                </section>
                <section id="integration">
                  <h2>Under the hood</h2>
                  <p>
                    Aliquot deploys no Solana program. Its server assembles each
                    payment from the System, Token, Associated Token, Memo and
                    Compute Budget programs plus Jupiter’s swap program, then
                    hands the unsigned transaction to the payer’s wallet. The
                    server never holds keys or funds.
                  </p>
                  <p>
                    Receipts are recorded only after the server reads the
                    confirmed transaction and checks the recipient’s balance
                    changes against each share’s minimum. Each pay page also
                    offers a Solana Pay QR code, so a phone wallet can pay
                    without visiting the site.
                  </p>
                  <a href="/roadmap">
                    Explore the milestones <ArrowRight />
                  </a>
                </section>
              </>
            ) : (
              <>
                <section id="question">
                  <h2>Who decides what arrives?</h2>
                  <p>
                    A client holds USDC. The studio it pays wants half its
                    income in SOL, with the rest split between USDC and USDT. A
                    plain transfer leaves the studio to make the swaps after the
                    invoice clears. Aliquot stores that choice as a profile the
                    studio’s wallet signs, and applies it inside the payment
                    transaction itself.
                  </p>
                  <p>
                    This is a worked example using the three first-party
                    product descriptions below. Dollar figures describe
                    allocations before network fees, price movement and
                    slippage. They are illustrative, with no customer or
                    transaction behind them.
                  </p>
                </section>
                <section id="invoice">
                  <h2>Follow the money</h2>
                  <div className="calcTable">
                    <table>
                      <thead>
                        <tr>
                          <th>Requested</th>
                          <th>Share</th>
                          <th>USD value</th>
                          <th>Expected route</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ["SOL", "50%", "$500", "Swap · native SOL"],
                          ["USDC", "30%", "$300", "Direct transfer"],
                          ["USDT", "20%", "$200", "Swap"],
                        ].map((row) => (
                          <tr key={row[0]}>
                            {row.map((c) => (
                              <td key={c}>{c}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p>
                    The $300 USDC share is a transfer; $700 swaps through
                    Jupiter. With Aliquot’s fee off, the studio pays nothing to
                    Aliquot. The client pays Solana network fees, typically a
                    fraction of a cent, plus about 0.002 SOL for each token
                    account the studio doesn’t yet have (a USDT account, say).
                  </p>
                  <p>
                    If the SOL swap would fall below its minimum, the whole
                    transaction reverts: the studio receives nothing, and the
                    client keeps its 1,000 USDC apart from the network fee.
                    There is no partial outcome where some shares arrive and
                    others don’t. The client simply pays again at a fresh quote.
                  </p>
                  <a href="/dashboard#pay">
                    Make a payment <ArrowRight />
                  </a>
                </section>
                <section id="comparison">
                  <h2>Three adjacent payment models</h2>
                  <h3>Daimo · destination choice</h3>
                  <p>
                    Daimo describes a deposit session with a destination chain,
                    token and amount. The payer can enter through different
                    payment methods. That session is a useful comparison for the
                    payer experience. With Aliquot, the recipient can set percentages
                    once and use them for later payments.{" "}
                    <a href="https://docs.daimo.com/introduction">
                      Daimo introduction
                    </a>
                  </p>
                  <h3>Yodl · merchant denomination</h3>
                  <p>
                    Yodl’s QR SDK lets customers fund local merchant payments
                    from a wallet while the merchant receives local currency. It
                    demonstrates why the asset a customer holds and the
                    denomination a merchant accepts can be independent choices.
                    The documented QR flow serves a different destination from
                    Aliquot’s proposed on-chain portfolio.{" "}
                    <a href="https://docs.yodl.me/">Yodl SDK</a>
                  </p>
                  <h3>Sablier · payout timing</h3>
                  <p>
                    Sablier Lockup makes funded tokens withdrawable on a
                    schedule. Flow supports recurring accrual and top-ups. This
                    matters for Aliquot’s planned roster: timing and asset
                    allocation solve different problems, and a scheduled payout
                    alone does not demonstrate demand for automatic conversion.{" "}
                    <a href="https://docs.sablier.com/support/faq">
                      Sablier FAQ
                    </a>
                  </p>
                </section>
                <section id="constraints">
                  <h2>What would change the conclusion?</h2>
                  <p>
                    <b>Liquidity.</b> SOL, USDC and USDT have deep routes, but a
                    good small quote does not establish capacity for a large
                    invoice. Watch price impact on each share and how often
                    payments revert on price.
                  </p>
                  <p>
                    <b>Transaction size.</b> A Solana transaction is capped at
                    1,232 bytes. Three-share payments fit by limiting route
                    complexity; Aliquot reports an error rather than splitting a
                    payment across transactions, which would break the
                    all-or-nothing guarantee.
                  </p>
                  <p>
                    <b>Demand.</b> Track distinct recipients who set a
                    non-default mix, the proportion of incoming value swapped
                    and repeat use. Wallets settling entirely in USDC do not test
                    the multi-asset premise.
                  </p>
                  <p>
                    <b>Trust.</b> Aliquot deploys no program, so there is no
                    contract to audit, but the server, the transaction builder
                    and the browser checks still need an independent review
                    before large amounts flow through them.
                  </p>
                </section>
                <section id="sources">
                  <h2>Source notes</h2>
                  <p>
                    The invoice uses illustrative arithmetic. The product
                    comparison uses each provider’s own documentation and covers
                    the specific flows described there.
                  </p>
                  <ul>
                    <li>
                      <a href="https://docs.daimo.com/introduction">
                        Daimo deposit sessions
                      </a>
                    </li>
                    <li>
                      <a href="https://docs.yodl.me/">
                        Yodl merchant QR payments
                      </a>
                    </li>
                    <li>
                      <a href="https://docs.sablier.com/support/faq">
                        Sablier Lockup and Flow
                      </a>
                    </li>
                  </ul>
                </section>
              </>
            )}
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
