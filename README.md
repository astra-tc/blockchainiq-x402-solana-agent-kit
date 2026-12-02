# blockchainiq-x402-solana-agent-kit

A [Solana Agent Kit](https://github.com/sendaifun/solana-agent-kit) (v2) plugin for [Blockchain IQ](https://www.blockchainiq.co/agents)'s pay-per-call crypto data API, plus a **pre-trade risk gate**: before an agent swaps, it buys the market brief and the event calendar and gets back `go`, `caution` or `hold` with reasons. No account or API key. Each call is paid in USDC on Base with [x402](https://x402.org), signed gaslessly (EIP-3009) by the agent's EVM key.

Built for the Blockchain IQ Happy Holidays Build Contest, **Solana Agent Kit** slot.

## Actions

| action | price | returns |
|---|---|---|
| `BLOCKCHAINIQ_MARKET_BRIEF` | $0.01 | BTC/ETH/SOL/XRP price and 24h/7d/30d moves, events in the next 48h, risk flags |
| `BLOCKCHAINIQ_EVENT_RISK` (`days?`, `minImportance?`) | $0.05 | US data releases, FOMC/ECB/BoJ decisions, Treasury auctions, crypto and regulatory milestones, with official sources |
| `BLOCKCHAINIQ_PRETRADE_CHECK` (`days?`) | $0.06 | `{ verdict, reasons, nextTopEvent, settlements }` from the two calls above |

Plugin methods (for code, not LLMs): `agent.methods.getMarketBrief(agent)`, `getEventRisk(agent, opts)`, `pretradeCheck(agent, opts)`.

### How the gate decides (`src/risk.js`, pure and unit-tested)

- `hold`: a top-importance (3) event within 24h, or two or more within 48h (CPI, jobs, FOMC...)
- `caution`: a top-importance event within 72h, any Blockchain IQ risk flag, or a move of 8%+ in 24h / 20%+ in 7d on a tracked coin
- `go`: none of the above

Event times are US Eastern and are converted to UTC with DST handled. It is data, not investment advice.

## Install

```bash
git clone https://github.com/astra-tc/blockchainiq-x402-solana-agent-kit && cd blockchainiq-x402-solana-agent-kit
npm install
npm test        # offline: mock x402 server, throwaway key, a real SolanaAgentKit instance
```

## Use

```js
import { SolanaAgentKit, KeypairWallet, createVercelAITools } from "solana-agent-kit";
import { blockchainIQPlugin } from "./src/index.js";

const agent = new SolanaAgentKit(wallet, rpcUrl, { ETHEREUM_PRIVATE_KEY: process.env.AGENT_PRIVATE_KEY })
  .use(blockchainIQPlugin({ maxPerCall: 0.05 }));

const gate = await agent.methods.pretradeCheck(agent);
if (gate.verdict === "hold") return;               // skip the swap
const tools = createVercelAITools(agent, agent.actions); // or createLangchainTools / createOpenAITools
```

The paying key is, in order: the `evmPrivateKey` plugin option, `ETHEREUM_PRIVATE_KEY` in the agent config, or the agent's `evmWallet` (via its ethers-style `_signTypedData`). The key needs a few cents of USDC on Base; no ETH, because EIP-3009 is gasless for the payer. The Solana wallet is not used for payment.

## Run the paid call

```bash
AGENT_PRIVATE_KEY=0x... npm run example   # one real pre-trade check, $0.06 USDC on Base
```

Verified run (2 Dec 2026), payer `0x1A7Dc2677391D49FB3001AD5a1aa89A573c9b865`:

- brief, $0.01: [`0x16c3eb143f8fdb59330edf0e2339287dbe283862e4a5845acede5f0ea644e325`](https://basescan.org/tx/0x16c3eb143f8fdb59330edf0e2339287dbe283862e4a5845acede5f0ea644e325)
- event-risk, $0.05: [`0x1b48731c86000496f1fc6aeaaea6e94b722311a03b87854c7186e0dc9e31b6fa`](https://basescan.org/tx/0x1b48731c86000496f1fc6aeaaea6e94b722311a03b87854c7186e0dc9e31b6fa)

Output of that run is in [`live_paid_call.txt`](live_paid_call.txt).

## Safety

- Per-call spend cap (default $0.05) enforced by the x402 client before anything is signed; a test checks an over-cap 402 is refused.
- Only `eip155:8453` `exact` payments are registered. No secret is stored or logged; keys come from your config or environment.
- Errors come back as `{ status: "error", message }` from the Solana Agent Kit action executor instead of throwing into the LLM loop.

## License

MIT. Market data only, not investment advice. Not affiliated with Blockchain IQ.
