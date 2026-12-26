export const capabilities = [
  {
    id: "receive-mix",
    name: "Receive-mix",
    icon: "mix",
    lead: "Set the mix once, signed by your wallet.",
    text: "Choose a percentage for SOL, USDC and USDT. Every payment to your name arrives split that way, whatever token the payer used.",
  },
  {
    id: "settlement",
    name: "One-transaction settlement",
    icon: "depth",
    lead: "Every share lands, or none do.",
    text: "All shares settle in a single Solana transaction. If any swap can’t meet its minimum, the whole payment reverts and the payer keeps their funds.",
  },
  {
    id: "price-guard",
    name: "Price protection",
    icon: "routing",
    lead: "Each swap carries a minimum.",
    text: "Swapped shares route through Jupiter with the recipient’s slippage limit. The payer sees the minimum for each share before approving.",
  },
  {
    id: "smart-integrations",
    name: "Pay links",
    icon: "binding",
    lead: "Pay a name. The browser checks the wallet.",
    text: "Payers’ browsers verify the recipient’s signature and simulate the transaction before signing, so the server can’t redirect a payment.",
  },
];
export const useCases = [
  [
    "Independent work",
    "Get paid for the work, in your mix.",
    "A client pays an invoice in SOL, USDC or USDT. Your profile decides how much stays in dollars and how much arrives as SOL.",
    "Studio invoice · aliquot/studio",
  ],
  [
    "Tips",
    "One link for the people who tip you.",
    "Share your pay link or its QR code. A supporter picks a token, sees your mix and pays from any Solana wallet, even on a phone.",
    "Contributor tip · aliquot/creator",
  ],
  [
    "Shared work",
    "One payment for a shared project.",
    "Planned splits divide a payment between several people. Each person’s receive-mix applies to their own share.",
    "Planned · split settlement",
  ],
  [
    "Team payouts",
    "Let each member set their own mix.",
    "A planned roster lets a funder pay a group in batches. Each member sets their own preferences.",
    "Planned · roster payout",
  ],
  [
    "Phone payments",
    "Scan a code, pay from your wallet app.",
    "Each pay page offers a Solana Pay QR code. Any Solana Pay wallet builds the same transaction without visiting the site.",
    "Solana Pay · transaction request",
  ],
];
export const studies = [
  {
    label: "The payment",
    title: "Follow a $1,000 invoice.",
    body: "A studio asks for 50% SOL, 30% USDC and 20% USDT. Its client pays in USDC. The $300 USDC share is a plain transfer; only $700 needs a swap.",
    metric: "$300",
    caption: "same-asset portion",
  },
  {
    label: "The cost",
    title: "Network fees, not intermediaries.",
    body: "The whole invoice settles in one transaction: typically a fraction of a cent in network fees, plus about 0.002 SOL once per token account the studio doesn’t have yet.",
    metric: "<$0.01",
    caption: "illustrative network fee",
  },
  {
    label: "The guarantee",
    title: "When a price moves.",
    body: "If the SOL swap would deliver less than its minimum, the entire transaction reverts. Nothing arrives half-split; the client keeps the USDC and can pay again at a fresh quote.",
    metric: "$0",
    caption: "lost in a reverted payment",
  },
];
export type PhaseStatus = "shipped" | "building" | "next" | "planned" | "conditional";
export const phases: {
  n: string;
  title: string;
  intro: string;
  details: string;
  gate: string;
  status: PhaseStatus;
  items: [string, boolean][];
  try?: [string, string];
}[] = [
  {
    n: "00",
    title: "Prove the transaction",
    intro: "No program to deploy.",
    details:
      "Build each payment from Solana’s System, Token, Memo and Compute Budget programs plus Jupiter’s swap program. Simulate every shape on mainnet before enabling it.",
    gate: "Exit condition · mainnet simulations of every mix shape pass.",
    status: "shipped",
    items: [
      ["One atomic transaction per payment, from standard programs only", true],
      ["Jupiter swaps delivered straight to the recipient, SOL as native SOL", true],
      ["Single SOL wrap shared by every swap in a payment", true],
      ["Route budget step-down to fit Solana’s 1,232-byte limit", true],
      ["Mainnet simulation of SOL and USDC payments into a three-way mix", true],
    ],
  },
  {
    n: "01",
    title: "Settle a receive-mix",
    intro: "Profiles, quotes and receipts.",
    details:
      "Signed profiles, atomic multi-leg payments, in-browser checks and receipts verified from on-chain balance changes. Solana Pay QR for phone wallets.",
    gate: "Exit condition · end-to-end payments on mainnet and an independent review.",
    status: "building",
    items: [
      ["Names and mixes signed by the recipient’s wallet", true],
      ["Wallet connect for every Solana wallet, with phone deep links", true],
      ["Quote review with a browser-side signature check and simulation", true],
      ["Receipts recorded from confirmed balance changes, plus a watcher", true],
      ["Solana Pay QR codes for phone wallets", true],
      ["Hosted API and database", false],
      ["First end-to-end payments on mainnet", false],
      ["Independent review of the builder and browser checks", false],
    ],
    try: ["Create your pay link", "/dashboard#receive"],
  },
  {
    n: "02",
    title: "Extend payment entry",
    intro: "Splits and invoices.",
    details: "Add multi-recipient splits and invoice links with fixed amounts. Each split recipient’s own mix applies to their share.",
    gate: "Exit condition · split settlement exercised end to end.",
    status: "next",
    items: [
      ["Invoice links with a fixed amount and token", false],
      ["Splits across several recipients in one payment", false],
      ["Each split recipient’s own mix applied to their share", false],
    ],
  },
  {
    n: "03",
    title: "Support team payouts",
    intro: "Batch a roster.",
    details: "Pay a roster across several transactions with per-member receipts and a clear record of anything that didn’t land.",
    gate: "Exit condition · partial-batch recovery tested.",
    status: "planned",
    items: [
      ["Upload or build a roster of names and amounts", false],
      ["Batched transactions with a receipt per member", false],
      ["Clear recovery for any batch that didn’t land", false],
    ],
  },
  {
    n: "04",
    title: "Evaluate more assets",
    intro: "Add tokens on evidence.",
    details: "Consider more receive tokens only where routes are deep and reliable enough to keep payments atomic and small.",
    gate: "Decision · proceed only after route depth and reliability checks.",
    status: "conditional",
    items: [
      ["Route depth and reliability measured per candidate token", false],
      ["Transaction-size budget checked for four-token mixes", false],
    ],
  },
];
export const faq = [
  [
    "Who chooses the receive-mix?",
    "The recipient. Their wallet signs a profile with a name and percentages for SOL, USDC and USDT. A wallet with no profile receives everything as USDC.",
  ],
  [
    "Does Aliquot run a smart contract?",
    "No. Aliquot deploys no program. The server assembles one transaction from Solana’s standard programs and Jupiter’s swap program; your wallet signs it, and Solana runs it atomically.",
  ],
  [
    "What happens if a swap fails?",
    "The whole payment reverts. Solana transactions are all-or-nothing, so the payer keeps their tokens and only the network fee is spent. They can retry at a fresh quote.",
  ],
  [
    "Can the server send my payment somewhere else?",
    "Not without being caught first. Your browser checks the recipient’s wallet signature on their mix and simulates the transaction to confirm each share reaches that wallet. Your wallet shows its own preview too.",
  ],
  [
    "What does it cost?",
    "Solana network fees, typically well under a cent, plus about 0.002 SOL once for each token account a recipient doesn’t have yet. Aliquot’s own fee is configurable and off by default.",
  ],
  [
    "Can I use real funds?",
    "Yes. Payments are real Solana mainnet transactions, signed and sent by your own wallet.",
  ],
];
