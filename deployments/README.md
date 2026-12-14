# Deployments

**Aliquot is not deployed on any chain.** There are no official Aliquot contract addresses. Any address presented
as an Aliquot deployment before this file lists it is not ours.

When a deployment happens, this file will list for each contract: chain id, address, deploy transaction, block,
the git tag and commit it was built from, the compiler settings, source verification links, and the governor Safe
(owners, threshold) and timelock delay read back from the chain. The backend's `/health` reports the commit it runs,
so a live instance can be matched to the same tag.

Deployment gates still open (from the internal backend brief):

- Proposed parameters in `contracts/script/Config.sol` (delay, TWAP window, agreement band, leg gas budget, kHYPE
  ratio bounds, minimum TWAP liquidity) are reviewed and fixed.
- An independent audit of the contracts.
- The governor Safe exists on Elysium and `script/Deploy.s.sol` is run from a hardware wallet.

Chain facts the contracts depend on (token decimals, registries, pools, Permit2) were read over the public RPC; the
output is in [`../docs/verification/`](../docs/verification/).
