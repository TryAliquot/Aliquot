# Aliquot contracts

Foundry project for Aliquot v1.0 on Elysium (chain 99901). **Status: not deployed.** Nothing here is live on any
chain. See [`../deployments/README.md`](../deployments/README.md).

| Contract | Role | Who can change it |
|---|---|---|
| `TagRouter` | Pay a tag or a wallet in any token; deliver the recipient's receive-mix in the same transaction | Nobody: no owner, setter or pause |
| `MixRegistry` | Each wallet's mix of 1 to 8 legs, set by the wallet or by its EIP-712 / ERC-1271 signature | Only the wallet |
| `TagBinding` | Binds a `.ely` or `.hl` tag to a payout address; reverts when the binder no longer owns the tag | The tag's live owner; governor can add an adapter after the delay or disable a registry |
| `AssetAllowlist` | Receive assets, venues (target + selector), per-leg caps, the conversions switch | Governor: adds and raises wait `ADD_DELAY` (48 h), removals and lowerings are immediate |
| `PriceGuard` | Fail-closed reference price: 2-minute TWAP, two-venue spot agreement, kHYPE ratio bound | Governor: extra sources wait the delay and can only tighten; ratio raises are +1 %/day under a hard cap |
| `FeeVault` | Fee rate (hard max 50 bps) and its fixed 80/10/5/5 split | Governor: raises wait the delay and expire after 7 days; lowerings are immediate |
| `NativeTagAdapter`, `ShadowTagAdapter` | Read-only views of the two public tag registries; never revert | Nobody |

## Safety properties

- **Payers cannot be under-delivered.** Every converted leg needs `delta >= minOut` (payer-signed) **and**
  `PriceGuard.withinBound` at the recipient's tightest slippage. A failed check moves the leg down the ladder:
  rung 1 mix → rung 2 USDC → rung 3 paying token → revert `NothingSettles`. Fees are charged only on rung 1.
- **No residue.** Every payment ends by sweeping every touched asset to the recipient and asserting zero.
  Approvals are exact and reset in the same call.
- **Governance cannot block exits.** There is no pause; the conversions switch only forces pass-through, so payments
  still settle. Every add or raise waits 48 h and every proposal expires after 7 days.
- **Signatures: ECDSA first, then ERC-1271.** `SigLib` accepts a key's own signature even when the address has
  code, so EIP-7702 delegated EOAs can sign; a contract wallet is still checked only by ERC-1271, because no ECDSA
  signature recovers to an address without a key. (OpenZeppelin's `SignatureChecker` alone rejected delegated EOAs;
  found by the backend's anvil end-to-end test, regression tests in `MixRegistry.t.sol` and `TagBinding.t.sol`.)
- **Under-funded gas cannot force the ladder.** The router reverts `NotEnoughGas` before any venue call that could
  not receive its full budget. Wallets must send the gas limit the backend returns with each transaction, not an
  `eth_estimateGas` result: because legs run behind `gasleft()` checks and try/catch, a binary-search estimate can
  land on a limit where the payment reverts.

The full list, with the test that checks each one, is in [`INVARIANTS.md`](INVARIANTS.md).

## Build and test

```sh
forge build --sizes
forge test                                   # unit, fuzz (1,000 runs) and invariant (256 x 128) suites
ELY_RPC_URL=https://rpc.elysium.kinetiq.xyz forge test --match-path "test/fork/*"   # read-only, block 13,389,453
forge coverage --no-match-coverage "(test|script)/" --ir-minimum
FOUNDRY_PROFILE=deep forge test --match-path "test/invariant/*"                    # 1,000 x 500
```

Results at v0.1.0 (forge 1.8.3, solc 0.8.26):

| Check | Result |
|---|---|
| Tests | 152 passed, 0 failed, with `ELY_RPC_URL` set (145 + 1 skipped suite without it) |
| Fork tests | 7 passed at block 13,389,453: HYPE $66.95, kHYPE $68.74, KNTQ $0.241 reference prices on the live pools |
| Invariants | 6 invariants, 256 runs × 128 depth = 32,768 calls, 0 reverts |
| Line coverage | 98.7 % (906/918) of `src/`; branches 86.4 % |
| Slither 0.11.3 | 0 untriaged Medium or High (see below) |
| Router gas | fast path 371k; three-leg mix 1.39M to 1.50M (`.gas-snapshot`) |

## Static analysis triage

Slither reports run with `--exclude-informational --exclude-low`. Each reviewed site carries a
`slither-disable-next-line` comment; CI fails on anything new.

| Detector | Sites | Why it is not a bug |
|---|---|---|
| `arbitrary-send-eth` | `TagRouter._sweepAndAssert` | The target is the immutable WHYPE contract; `deposit` wraps force-sent HYPE so it is swept to the recipient |
| `incorrect-equality` | 9 | Comparisons of enums, flags, loop indices or a zero balance as an early return. No decision depends on an exact balance an attacker can nudge; router amounts are balance deltas |
| `unused-return` | 9 | Deliberately ignored tuple fields (the `Reason` where only `ok` and price matter; pool fields after `sqrtPriceX96`; the binder's owner). `EnumerableSet` results are fixed by the asset status machine |

## Configuration and deployment

`script/Config.sol` separates **verified** addresses (read over RPC by the backend brief's verification rows) from
**proposed** parameters (delay, TWAP window, band, gas budget, ratio bounds). `script/Deploy.s.sol` refuses to run
off chain 99901 or with a governor that has no code, so the governor must be a Safe. It has not been run.

## Third-party code

`src/lib/TickMath.sol` is a port of Uniswap v3-core's `TickMath.getSqrtRatioAtTick` (GPL-2.0-or-later); see
[`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md). OpenZeppelin Contracts 5.6.1 and forge-std 1.16.2 are
git submodules pinned in `foundry.lock`.
