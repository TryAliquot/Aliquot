export const capabilities = [
  {
    id: "receive-mix",
    name: "Receive-mix",
    icon: "mix",
    lead: "Set the mix once, in your wallet.",
    text: "Choose a percentage for each asset. The same instructions can apply to a tip, an invoice or your share of a team payment.",
  },
  {
    id: "settlement",
    name: "Settlement receipts",
    icon: "depth",
    lead: "See where every share went.",
    text: "A receipt records each delivery separately, including any share that arrived in a fallback asset.",
  },
  {
    id: "price-guard",
    name: "Price guard",
    icon: "routing",
    lead: "Give each swap a price limit.",
    text: "The proposed router checks pool prices and liquidity before it converts a share. A failed check takes that share down the fallback ladder.",
  },
  {
    id: "smart-integrations",
    name: "Tag binding",
    icon: "binding",
    lead: "Pay a name. Check the wallet.",
    text: "Aliquot reads the chain’s tag registry. The owner binds a destination and the payer reviews that address before signing.",
  },
];
export const useCases = [
  [
    "Independent work",
    "Get paid for the work, in your mix.",
    "A client can pay an invoice in a supported asset. Your wallet sets how much should stay in USDC and how much should convert.",
    "Studio invoice · studio.ely",
  ],
  [
    "Tips",
    "One tag for the people who tip you.",
    "Share a bound tag. A supporter can choose a supported token and see the destination before signing.",
    "Contributor tip · creator.ely",
  ],
  [
    "Shared work",
    "One payment for a shared project.",
    "Planned tag splits divide a payment between up to five wallets. Each person’s receive-mix applies to their own share.",
    "Planned · split settlement",
  ],
  [
    "Team payouts",
    "Let each member set their own mix.",
    "The planned roster lets a funder pay a group in batches. Each member sets their wallet’s preferences independently.",
    "Planned · roster payout",
  ],
  [
    "Pay links",
    "Put the destination on the invoice.",
    "Planned pay links carry payment details into the review screen. A link can point directly to a wallet, even without a tag.",
    "Planned · wallet link",
  ],
];
export const studies = [
  {
    label: "The payment",
    title: "Follow a $1,000 invoice.",
    body: "A studio asks for 50% USDC, 30% HYPE and 20% kHYPE. Its client pays in USDC. Half of the invoice can reach the wallet directly.",
    metric: "$500",
    caption: "same-asset portion",
  },
  {
    label: "The fee",
    title: "Only the converted shares count.",
    body: "At the proposed 25 basis points, converting $500 would cost $1.25 if both swaps fill. The fee switch starts off. Network gas is separate.",
    metric: "$1.25",
    caption: "illustrative conversion fee",
  },
  {
    label: "The fallback",
    title: "When one pool is too thin.",
    body: "If the $200 kHYPE leg misses its limit, it can arrive as USDC. The receipt records why. The proposed fee then applies only to the $300 HYPE conversion.",
    metric: "$0.75",
    caption: "fee in this fallback example",
  },
];
export const phases = [
  {
    n: "00",
    title: "Verify the chain",
    intro: "Measure before setting limits.",
    details:
      "Check token identities, tag ownership, venue calls, bridge backing and pool depth. Record the results and freeze slippage, gas and size limits before enabling assets.",
    gate: "Exit condition · verification report and signed-off parameters.",
  },
  {
    n: "01",
    title: "Settle a receive-mix",
    intro: "Bring the core router on-chain.",
    details:
      "Build the allowlist, wallet mix, price guard and tag binding. Test each fallback and confirm the router finishes with no residue. Connect quotes and receipts to the web app.",
    gate: "Exit condition · fork tests, verified deployment address and block.",
  },
  {
    n: "02",
    title: "Extend payment entry",
    intro: "Add splits, links and pay-in.",
    details:
      "Add tag splits, pay links, sponsored payments and bridge-funded pay-in. Pin destinations, enforce the sponsorship cap and test forwarder refunds.",
    gate: "Exit condition · settlement and refund paths independently exercised.",
  },
  {
    n: "03",
    title: "Support team payouts",
    intro: "Batch the roster and test fees.",
    details:
      "Build roster funding, member claims and withdrawals. Test conversion fee paths and the proposed ALQT utility tiers. Fee activation depends on genesis and configured destinations.",
    gate: "Exit condition · exit paths tested and fee configuration finalized.",
  },
  {
    n: "04",
    title: "Evaluate new routes",
    intro: "Gate optional extensions on evidence.",
    details:
      "Assess machine payments and HyperCore support only when the underlying interfaces and liquidity are available. A direct HyperCore conversion lane remains conditional.",
    gate: "Decision · proceed only after eligibility and reliability checks.",
  },
];
export const faq = [
  [
    "Who chooses the receive-mix?",
    "The recipient chooses percentages for their wallet. The payer selects a supported input asset and reviews the destination and expected amounts. The default mix is 100% USDC.",
  ],
  [
    "Which assets can I try?",
    "The simulator includes USDC, HYPE and kHYPE. In production, kHYPE depends on verified depth and guard checks. A capped KNTQ option requires separate verification.",
  ],
  [
    "What happens if a swap fails?",
    "The affected share can fall back to USDC. If that fails, an eligible input asset may pass through. If neither route works, the whole payment reverts and the payer keeps the tokens.",
  ],
  [
    "How much would conversion cost?",
    "Same-asset legs and fallback legs carry no Aliquot conversion fee. The proposal is 25 basis points on successful conversions, with a 50 basis point ceiling. The fee switch starts off and network gas is separate.",
  ],
  [
    "What happens if a tag changes hands?",
    "An ownership change invalidates the previous binding once the registry reflects it. The new owner must bind again. Each payment pins the expected destination so a change can cause it to revert.",
  ],
  [
    "Can I use real funds here?",
    "This is a local product preview. Mix edits, bindings, quotes and receipts stay in this browser. Live settlement requires deployed contracts, a connected wallet and the production quote service.",
  ],
];
