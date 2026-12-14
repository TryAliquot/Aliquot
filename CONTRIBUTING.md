# Contributing

Aliquot is pre-launch (v0.1.0, not deployed, not independently audited). The web app is an example workspace; the contracts and API are built and tested.

## Out of scope

- Custody of user funds or signing on behalf of users.
- Claims that an asset is safe or that a quote is guaranteed.
- Presenting proposed parameters or illustrative payments as live deployments.

## Setup

Install Bun 1.4+ and Node 22.12+. Copy `.env.example` and configure local values. PostgreSQL and Foundry are needed only for backend and contract work.

## Workflow

Use a focused branch and pull request. Keep each change to one concern, describe the user-visible behavior, and include the verification performed (`bun run build`, `bun run verify`, `forge test`, `bun test` in `backend/`). Contract changes need tests, and must keep `forge fmt --check`, the 90 % coverage gate and Slither clean. Discuss protocol, fee or contract changes before implementing them. Use imperative, plain-English commit messages.

Report vulnerabilities privately using the process in [SECURITY.md](SECURITY.md).
