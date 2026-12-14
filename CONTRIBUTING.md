# Contributing

Aliquot is at scaffold stage. The web app is complete as an example workspace; contributions now focus on the API, indexer and settlement contracts.

## Out of scope

- Custody of user funds or signing on behalf of users.
- Claims that an asset is safe or that a quote is guaranteed.
- Presenting proposed parameters or illustrative payments as live deployments.

## Setup

Install Bun 1.4+ and Node 22.12+. Copy `.env.example` and configure local values. PostgreSQL and Foundry are needed only for backend and contract work.

## Workflow

Use a focused branch and pull request. Keep each change to one concern, describe the user-visible behavior, and include the verification performed (`bun run build`, `bun run verify`). Discuss protocol, fee or contract changes before implementing them. Use imperative, plain-English commit messages.

Report vulnerabilities privately using the process in [SECURITY.md](SECURITY.md).
