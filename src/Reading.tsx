import { ArrowRight } from "lucide-react";
import { Nav, Footer } from "./Marketing";
import { Label } from "./ui";

export function Reading({ guide = false }: { guide?: boolean }) {
  const sections = guide
    ? [
        ["mix", "Receive-mix"],
        ["binding", "Tag binding"],
        ["fallback", "Fallback order"],
        ["integration", "Live integration"],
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
              ? "A guide to the proposed contracts, the choices a recipient makes and the records a payer can inspect."
              : "A worked case study of recipient-set settlement on Elysium, from the first quote to a partial fallback."}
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
                    A wallet chooses shares that add up to 100%. The
                    specification allows one to eight eligible legs, each with a
                    maximum slippage setting. The proposed default mix is 100%
                    bridged USDC. HYPE can be delivered native or wrapped. The
                    example editor includes kHYPE so you can try a third leg.
                    Its production eligibility depends on pool depth and price
                    checks.
                  </p>
                  <a href="/dashboard#mix">
                    Edit an example mix <ArrowRight />
                  </a>
                </section>
                <section id="binding">
                  <h2>Tag binding</h2>
                  <p>
                    A tag is a readable handle for a destination. Aliquot reads
                    the chain’s registry and checks ownership before accepting a
                    binding. Each quote pins the destination. A change of owner
                    or destination requires a new check before a payment can
                    proceed.
                  </p>
                  <p>
                    Wallet-address payments can use a receive-mix without a tag.
                    Planned splits let up to five recipients share a tag, with
                    each wallet’s mix applied to its portion.
                  </p>
                  <a href="/dashboard#binding">
                    Inspect the example binding <ArrowRight />
                  </a>
                </section>
                <section id="fallback">
                  <h2>Fallback order</h2>
                  <ol>
                    <li>
                      <b>Requested asset.</b> Deliver a matching input directly
                      or convert inside the recipient’s limit.
                    </li>
                    <li>
                      <b>USDC.</b> Deliver the affected portion in bridged USDC
                      and record the reason.
                    </li>
                    <li>
                      <b>Eligible input.</b> If USDC settlement also fails, an
                      allowlisted incoming asset may pass through with a notice.
                    </li>
                    <li>
                      <b>Revert.</b> If settlement cannot complete safely, the
                      whole transaction rolls back. Gas may still be spent.
                    </li>
                  </ol>
                  <p>
                    Only successful conversions are eligible for the proposed
                    conversion fee. The example workspace uses a disabled fee
                    switch.
                  </p>
                  <a href="/dashboard#pay">
                    Try a fallback scenario <ArrowRight />
                  </a>
                </section>
                <section id="integration">
                  <h2>Live integration</h2>
                  <p>
                    The intended chain is Elysium, chain ID 99901, with HYPE for
                    gas. Before live use, the developer must verify deployed
                    addresses, bytecode, tag freshness, token routes and bridge
                    backing. The dashboard can connect MetaMask on Elysium. Its payments and receipts still use the local simulator.
                  </p>
                  <p>
                    The public app currently uses a local simulator. There is no
                    live router address or direct-call transaction target
                    published here. Cross-chain pay-in, roster payouts,
                    sponsored gas and token utility appear on the roadmap.
                  </p>
                  <a href="/#roadmap">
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
                    income in dollars, with the rest divided between HYPE and
                    staked HYPE. A plain transfer leaves the studio to make the
                    swaps after the invoice clears. Aliquot proposes storing
                    that choice against the studio wallet and applying it inside
                    settlement.
                  </p>
                  <p>
                    This is a worked example using the project’s 30 November
                    2026 research and the three first-party product descriptions
                    below. Dollar figures describe allocations before gas, price
                    movement and slippage. They are illustrative, with no
                    customer or transaction behind them.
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
                          ["USDC", "50%", "$500", "Direct"],
                          ["HYPE", "30%", "$300", "Conversion"],
                          ["kHYPE", "20%", "$200", "Conditional conversion"],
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
                    If both conversions fill, $500 of the invoice takes the
                    conversion route. At the proposed 25 bps, $500 × 0.0025
                    gives a $1.25 fee. The same-asset $500 portion carries no
                    Aliquot fee. With the switch off, the protocol conversion
                    fee is zero.
                  </p>
                  <p>
                    If the kHYPE leg fails the price check, the intended
                    fallback sends its $200 value as USDC. The studio now
                    receives $700 in USDC and a $300 HYPE allocation before
                    fees. Under the same enabled-fee assumption, only $300
                    converts, yielding a $0.75 fee.
                  </p>
                  <p>
                    If USDC delivery is unavailable, the proposed ladder can
                    pass an eligible input asset through. An unresolved leg at
                    the final rung reverts the whole transaction. A fallback
                    receipt and a reverted attempt therefore represent different
                    outcomes.
                  </p>
                  <a href="/dashboard?example=invoice#pay">
                    Run the example in the simulator <ArrowRight />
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
                    <b>Liquidity.</b> The project’s dated review found kHYPE
                    depth concentrated in one pool that lacked the price history
                    the guard requires. The backend records launch eligibility
                    as an open decision, D1. A good small quote does not
                    establish capacity for a large invoice. Check depth,
                    agreement between venues and leg caps at quote time, then
                    measure actual fallback frequency.
                  </p>
                  <p>
                    <b>Costs.</b> Each conversion consumes gas. Whether the
                    workflow saves money depends on size, route, network
                    conditions and the recipient’s alternative. A smaller number
                    of user actions alone cannot prove savings.
                  </p>
                  <p>
                    <b>Demand.</b> Track distinct recipients who set a
                    non-default mix, the proportion of incoming value converted,
                    repeat use and reasons for fallback. Wallets settling
                    entirely in USDC do not test the multi-asset premise.
                  </p>
                  <p>
                    <b>Deployment.</b> The research memo does not establish a
                    live Aliquot deployment or an exhaustive competitor search.
                    The production claim requires a verified contract address,
                    deployment block and a fresh review.
                  </p>
                </section>
                <section id="sources">
                  <h2>Source notes</h2>
                  <p>
                    The invoice follows the Aliquot overview, backend
                    specification and Elysium receive-mix research supplied for
                    this build. The liquidity observations are from that dated
                    project research. The product comparison uses each
                    provider’s own documentation and covers the specific flows
                    described there.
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
