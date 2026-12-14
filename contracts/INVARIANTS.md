# Invariants and the tests that check them

| # | Property | Checked by |
|---|---|---|
| I-1 | The router holds no token or native balance after any call (donations wait only until the next payment sweeps them) | `invariant_routerHoldsOnlyUnsweptDonations`; `_assertRouterEmpty` after every router unit test |
| I-2 | No allowance from the router survives a call | `invariant_noAllowances` |
| I-3 | Fees never exceed `MAX_FEE_BPS` (50) of what was paid; fees are charged only on rung-1 conversions | `invariant_feeBounded`; `test_fastPath_hasNoFee_evenWithFeeOn`; `test_slippage_fallsToUsdc_noFee` |
| I-4 | USDC paid in reaches a recipient, the fee vault or a swap: none is stranded | `invariant_valueConserved_noUsdcLeak` |
| I-5 | A payment in an allowlisted asset always settles, whatever venues, guards or the conversions switch do | `invariant_allowlistedPaymentsNeverRevert` (0 reverts in 32,768 calls) |
| I-6 | A converted leg delivers at least the payer's `minOut` and at least the reference value less the recipient's slippage | `test_guardBound_catchesPayerZeroMinOut`; `testFuzz_payUsdc_anyMix_routerEmpty` |
| I-7 | `FeeVault.route` sends exactly the routed balance across the four sinks | `testFuzz_route_sumsExactly` |
| I-8 | `feeBpsFor(w) <= feeBps` for every wallet and tier | `testFuzz_feeBpsFor_neverAboveFee` |
| I-9 | An extra price source can only turn a passing check into a failing one | `testFuzz_source_neverLoosens` |
| I-10 | `PriceGuard.check` never reverts | `testFuzz_check_neverReverts` |
| I-11 | A tag pays only its binder's destination while the binder still owns the live tag | `test_ownerChange_oldBindingReverts_newOwnerCanBind`; `test_payByTag_ownerChanged_reverts` |
| I-12 | Nobody but the wallet (or its signature) changes its mix | `testFuzz_otherWalletCannotChangeMix`; `test_setMixBySig_tamperedLegs_rejected` |
| I-13 | Every governor add or raise waits `ADD_DELAY` and expires after 7 days; removals act in the same block | `test_lookalike_*`, `test_activate_unknownAndExpired`, `test_pendingRaise_expires`, `test_adapterProposal_expires_andMismatch`, `test_source_lifecycle` |
| I-14 | Non-governor callers cannot reach any governor function | `testFuzz_nonGovernor*` in each suite (1,000 random callers) |

Invariant depth: default profile 256 runs × 128 calls; `FOUNDRY_PROFILE=deep` 1,000 × 500.
