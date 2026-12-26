-- Aliquot on Solana. No program of ours: profiles live here, signed by their wallets; receipts are checked against
-- confirmed transactions. Amounts are base units (numeric, never float).

CREATE TABLE profiles (
  wallet        text PRIMARY KEY,
  handle        text NOT NULL UNIQUE,
  legs          jsonb NOT NULL,          -- [{ "token": "SOL" | "USDC" | "USDT", "bps": int }]
  slippage_bps  integer NOT NULL CHECK (slippage_bps BETWEEN 10 AND 300),
  version       integer NOT NULL CHECK (version >= 1),
  issued_at     timestamptz NOT NULL,
  signature     text NOT NULL,           -- base58 ed25519 over the canonical profile message
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quotes (
  id              text PRIMARY KEY,
  handle          text,
  recipient       text NOT NULL,
  payer           text NOT NULL,
  input_mint      text NOT NULL,
  amount_in       numeric(40,0) NOT NULL CHECK (amount_in > 0),
  fee             numeric(40,0) NOT NULL,
  legs            jsonb NOT NULL,        -- [{ token, mint, bps, amountIn, expectedOut, minOut, kind }]
  value_usd_micro numeric(40,0),         -- informational, from a price feed at quote time
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'expired')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL
);
CREATE INDEX quotes_pending ON quotes (expires_at) WHERE status = 'pending';

CREATE TABLE receipts (
  signature       text PRIMARY KEY,
  quote_id        text NOT NULL UNIQUE REFERENCES quotes(id),
  payer           text NOT NULL,
  recipient       text NOT NULL,
  handle          text,
  input_mint      text NOT NULL,
  amount_in       numeric(40,0) NOT NULL,
  fee             numeric(40,0) NOT NULL,
  value_usd_micro numeric(40,0),
  legs            jsonb NOT NULL,        -- [{ token, minOut, delivered }]
  verified        boolean NOT NULL,      -- every leg delivered at least its minimum
  slot            bigint NOT NULL,
  block_time      timestamptz NOT NULL,
  finalized       boolean NOT NULL DEFAULT false
);
CREATE INDEX receipts_payer ON receipts (payer, slot DESC);
CREATE INDEX receipts_recipient ON receipts (recipient, slot DESC);
CREATE INDEX receipts_unfinalized ON receipts (slot) WHERE NOT finalized;
