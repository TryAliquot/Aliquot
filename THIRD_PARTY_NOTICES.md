# Third-party notices

Aliquot's own code is under the [MIT License](LICENSE). The following third-party code is included or linked.

## Included in this repository

| Component | Where | License | Source |
|---|---|---|---|
| Uniswap v3-core `TickMath.getSqrtRatioAtTick` (port to Solidity 0.8) | `contracts/src/lib/TickMath.sol` | GPL-2.0-or-later | https://github.com/Uniswap/v3-core/blob/main/contracts/libraries/TickMath.sol |
| Geist Mono | `public/assets/` fonts | SIL OFL 1.1 | `docs/licenses/Geist-Mono.txt` |
| Lucide icons | web app | ISC | `docs/licenses/Lucide.txt` |
| React, React DOM | web app | MIT | `docs/licenses/React.txt`, `docs/licenses/React-DOM.txt` |

`TickMath.sol` keeps its upstream GPL-2.0-or-later license and SPDX header. Only the algorithm's constants and
structure are reused; the edits are explicit 0.8 casts and an `unchecked` block that reproduces 0.7 wrapping.

## Git submodules (pinned in `contracts/foundry.lock`)

| Component | Version | License |
|---|---|---|
| OpenZeppelin Contracts | v5.6.1 (`5fd1781b`) | MIT |
| forge-std | v1.16.2 (`bf647bd6`) | MIT or Apache-2.0 |

## Package dependencies

Frontend and backend dependencies are pinned in `bun.lock` and `backend/bun.lock`; each package carries its own
license file.
