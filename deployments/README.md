# Deployments

**Aliquot deploys no Solana program**, so there are no Aliquot program addresses. Any program presented as Aliquot's
is not ours. Payments use these existing programs only:

| Program | Address |
|---|---|
| System | `11111111111111111111111111111111` |
| SPL Token | `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` |
| Associated Token Account | `ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL` |
| SPL Memo | `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` |
| Compute Budget | `ComputeBudget111111111111111111111111111111` |
| Jupiter Aggregator v6 | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tQVkTPi4Vq8JAaV4` |

Mix tokens: SOL (native; wSOL `So11111111111111111111111111111111111111112` inside swaps), USDC
`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, USDT `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB`.

**Hosted services:** none yet. When the web app and API go live, this file will list their URLs and the git tag and
commit each runs; the API's `/health` reports its commit so the two can be matched.

Launch gates still open:

- End-to-end payments on mainnet with small amounts, every mix shape, from at least two wallets.
- An independent review of the transaction builder, the receipt verifier and the browser checks.
- A dedicated RPC provider and a Jupiter API key for production volumes.

The Elysium contracts of v0.1.0 were never deployed; they remain on `main` under the `v0.1.0` tag.
