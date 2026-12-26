# Third-party notices

Aliquot's own code is under the [MIT License](LICENSE). The following third-party code is included or linked.

## Included in this repository

| Component | Where | License | Source |
|---|---|---|---|
| Geist Mono | `public/assets/` fonts | SIL OFL 1.1 | `docs/licenses/Geist-Mono.txt` |
| Lucide icons | web app | ISC | `docs/licenses/Lucide.txt` |
| React, React DOM | web app | MIT | `docs/licenses/React.txt`, `docs/licenses/React-DOM.txt` |

## Package dependencies

Frontend and backend dependencies are pinned in `bun.lock` and `backend/bun.lock`; each package carries its own
license file. The main runtime dependencies: `@solana/kit` and `@solana/react` (MIT), `@solana-program/*`, `@wallet-standard/*` and
`@solana/wallet-standard-features` (Apache-2.0), `@noble/curves` (MIT), `qrcode` (MIT), Express, tRPC, zod, `pg`
(MIT). Payments call Jupiter's public swap API at run time; no Jupiter code is included.
