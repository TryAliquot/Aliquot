-- Aliquot v1.0 cache and history (brief §4). The chain is the source of truth; every row can be rebuilt from events.
-- Phase 2 and 3 tables (splits, links, rosters, pay-ins, relay jobs, screening) arrive with those milestones.

CREATE TABLE assets (
  address               char(42) PRIMARY KEY,
  symbol                text NOT NULL,
  decimals              integer NOT NULL,
  status                text NOT NULL,
  max_leg_usdc          numeric(78,0) NOT NULL,
  default_slippage_bps  integer NOT NULL,
  price_route           char(66) NOT NULL,
  active_at             timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE guard_samples (
  asset          char(42) NOT NULL,
  ok             boolean NOT NULL,
  reason         text NOT NULL,
  ref_price_x18  numeric(78,0) NOT NULL,
  sampled_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX guard_samples_asset_time ON guard_samples (asset, sampled_at DESC);

CREATE TABLE depth_samples (
  asset           char(42) NOT NULL,
  pool            char(42) NOT NULL,
  liquidity_usd   numeric(20,2) NOT NULL,
  volume_24h_usd  numeric(20,2),
  sampled_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX depth_samples_asset_time ON depth_samples (asset, sampled_at DESC);

CREATE TABLE mixes (
  wallet         char(42) PRIMARY KEY,
  legs           jsonb NOT NULL,
  mix_hash       char(66),
  is_default     boolean NOT NULL,
  updated_block  bigint NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bindings (
  tag_hash     char(66) PRIMARY KEY,
  registry_id  char(66) NOT NULL,
  node         char(66) NOT NULL,
  destination  char(42),
  binder       char(42),
  bound_block  bigint NOT NULL,
  valid        boolean NOT NULL,
  checked_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quotes (
  id           uuid PRIMARY KEY,
  tag_hash     char(66),
  destination  char(42) NOT NULL,
  token_in     char(42) NOT NULL,
  amount_in    numeric(78,0) NOT NULL,
  params       jsonb NOT NULL,
  params_hash  char(66) NOT NULL,
  sources      jsonb NOT NULL,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quotes_params_hash ON quotes (params_hash);

CREATE TABLE receipts (
  receipt_id   char(66) PRIMARY KEY,
  router       char(42) NOT NULL,
  payer        char(42) NOT NULL,
  tag_hash     char(66) NOT NULL,
  link_id      char(66) NOT NULL,
  token_in     char(42) NOT NULL,
  amount_in    numeric(78,0) NOT NULL,
  value_usdc   numeric(78,0) NOT NULL,
  memo_hash    char(66) NOT NULL,
  fee_total    numeric(78,0) NOT NULL DEFAULT 0,
  tx_hash      char(66) NOT NULL,
  block        bigint NOT NULL,
  block_hash   char(66) NOT NULL,
  finalized    boolean NOT NULL DEFAULT false,
  ts           timestamptz NOT NULL
);
CREATE INDEX receipts_payer_ts ON receipts (payer, ts DESC);
CREATE INDEX receipts_tag_ts ON receipts (tag_hash, ts DESC);
CREATE INDEX receipts_block ON receipts (block);

CREATE TABLE receipt_legs (
  receipt_id      char(66) NOT NULL REFERENCES receipts (receipt_id) ON DELETE CASCADE,
  log_index       integer NOT NULL,
  recipient       char(42) NOT NULL,
  asset           char(42) NOT NULL,
  amount          numeric(78,0) NOT NULL,
  rung            integer NOT NULL,
  fee_paid        numeric(78,0) NOT NULL,
  ref_price_x18   numeric(78,0) NOT NULL,
  intended_asset  char(42),
  notice_reason   integer,
  PRIMARY KEY (receipt_id, log_index)
);
CREATE INDEX receipt_legs_recipient ON receipt_legs (recipient);

CREATE TABLE indexer_cursor (
  contract         char(42) PRIMARY KEY,
  last_block       bigint NOT NULL,
  last_block_hash  char(66) NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE verification_runs (
  run_id  text NOT NULL,
  row     text NOT NULL,
  status  text NOT NULL,
  raw     jsonb NOT NULL,
  ran_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, row)
);

CREATE TABLE kill_metrics (
  day                 date PRIMARY KEY,
  wallets_with_mix    integer NOT NULL,
  non_default_mixes   integer NOT NULL,
  payments            integer NOT NULL,
  converted_usd       numeric(20,2) NOT NULL,
  routed_usd          numeric(20,2) NOT NULL,
  safe_settle_rate    numeric(6,4) NOT NULL
);
