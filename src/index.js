import { z } from "zod";
import { privateKeyToAccount } from "viem/accounts";
import { createPayFetch, callBlockchainIQ, DEFAULT_MAX_PER_CALL } from "./core.js";
import { pretradeCheck } from "./risk.js";
export * from "./core.js";
export * from "./risk.js";

/**
 * Resolve the EVM signer that pays for calls. Order:
 *   1. plugin option `evmPrivateKey`
 *   2. `ETHEREUM_PRIVATE_KEY` in the SolanaAgentKit config
 *   3. the agent's `evmWallet` (needs the ethers-style `_signTypedData`)
 * Blockchain IQ settles in USDC on Base, so the agent needs a funded Base key
 * (about $0.06 covers a full pre-trade check).
 */
export function resolveSigner(agent, evmPrivateKey) {
  const key = evmPrivateKey ?? agent?.config?.ETHEREUM_PRIVATE_KEY;
  if (key) return privateKeyToAccount(key.startsWith("0x") ? key : `0x${key}`);
  const w = agent?.evmWallet;
  if (w && typeof w._signTypedData === "function") {
    return {
      address: w.address,
      signTypedData: ({ domain, types, message }) => {
        const { EIP712Domain: _omit, ...rest } = types; // ethers wants types without the domain entry
        return w._signTypedData(domain, rest, message);
      },
    };
  }
  throw new Error("no EVM signer: pass evmPrivateKey, set ETHEREUM_PRIVATE_KEY in the agent config, or give the agent an evmWallet with _signTypedData");
}

export const EmptySchema = z.object({});
export const EventRiskSchema = z.object({
  days: z.number().int().min(1).max(30).optional().describe("Days ahead to cover (default 7)"),
  minImportance: z.number().int().min(1).max(3).optional().describe("Lowest importance to include (1-3)"),
});
export const PretradeSchema = z.object({
  days: z.number().int().min(1).max(14).optional().describe("Event window in days (default 3)"),
});

/**
 * Solana Agent Kit plugin: three actions backed by Blockchain IQ's x402 API.
 *   BLOCKCHAINIQ_MARKET_BRIEF   $0.01  prices, 48h events, risk flags
 *   BLOCKCHAINIQ_EVENT_RISK     $0.05  scheduled macro / crypto events
 *   BLOCKCHAINIQ_PRETRADE_CHECK $0.06  both calls, reduced to go / caution / hold
 */
export function blockchainIQPlugin({ evmPrivateKey, maxPerCall = DEFAULT_MAX_PER_CALL, fetchImpl, onSettlement } = {}) {
  const payFetchFor = (agent) =>
    createPayFetch(resolveSigner(agent, evmPrivateKey), { maxPerCall, ...(fetchImpl ? { fetchImpl } : {}) });

  async function getMarketBrief(agent) {
    const { data, settlement } = await callBlockchainIQ(payFetchFor(agent), "brief");
    if (settlement) onSettlement?.(settlement);
    return { brief: data, settlement };
  }
  async function getEventRisk(agent, opts = {}) {
    const { data, settlement } = await callBlockchainIQ(payFetchFor(agent), "event-risk", opts);
    if (settlement) onSettlement?.(settlement);
    return { eventRisk: data, settlement };
  }
  async function pretrade(agent, opts = {}) {
    const out = await pretradeCheck(payFetchFor(agent), opts);
    out.settlements.forEach((s) => onSettlement?.(s));
    return out;
  }

  const example = (name, input, output, explanation) => [{ input, output, explanation }];
  return {
    name: "blockchainiq",
    methods: { getMarketBrief, getEventRisk, pretradeCheck: pretrade },
    actions: [
      {
        name: "BLOCKCHAINIQ_MARKET_BRIEF",
        similes: ["market brief", "crypto market snapshot", "btc eth sol xrp prices and risk flags"],
        description: "Buy Blockchain IQ's crypto market brief ($0.01 USDC on Base via x402): BTC/ETH/SOL/XRP prices and 24h/7d/30d moves, events in the next 48h and short risk flags.",
        examples: [example("brief", {}, { status: "success", brief: { coins: [] }, settlement: { transaction: "0x..." } }, "Get the market brief")],
        schema: EmptySchema,
        handler: async (agent) => getMarketBrief(agent),
      },
      {
        name: "BLOCKCHAINIQ_EVENT_RISK",
        similes: ["event risk", "economic calendar", "upcoming CPI FOMC dates"],
        description: "Buy Blockchain IQ's event-risk calendar ($0.05 USDC on Base via x402): US data releases, FOMC/ECB/BoJ decisions, Treasury auctions and crypto/regulatory milestones with importance 1-3 and official sources.",
        examples: [example("risk", { days: 7, minImportance: 2 }, { status: "success", eventRisk: { events: [] } }, "Events in the next 7 days, importance 2+")],
        schema: EventRiskSchema,
        handler: async (agent, input) => getEventRisk(agent, input),
      },
      {
        name: "BLOCKCHAINIQ_PRETRADE_CHECK",
        similes: ["should I trade now", "pre-trade risk gate", "is it safe to swap today"],
        description: "Run before a swap or trade: buys the brief and the event-risk calendar ($0.06 total) and returns a verdict (go / caution / hold) with reasons, e.g. hold when US CPI or an FOMC decision lands within 24h. Market data, not investment advice.",
        examples: [example("gate", { days: 3 }, { status: "success", verdict: "hold", reasons: ["top-importance event within 24h: US CPI"] }, "Gate a swap on the data calendar")],
        schema: PretradeSchema,
        handler: async (agent, input) => pretrade(agent, input),
      },
    ],
    initialize() {},
  };
}
export default blockchainIQPlugin;
