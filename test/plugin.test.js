import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { SolanaAgentKit, KeypairWallet, executeAction } from "solana-agent-kit";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { blockchainIQPlugin, resolveSigner } from "../src/index.js";
import { mockFetch, sampleBrief } from "./testlib.js";

const bodies = { brief: { data: sampleBrief() }, "event-risk": { data: { events: [{ date: "2099-01-01", time: "08:30", title: "Far away", importance: 3 }], highImportance: 1 } } };
function makeAgent(config = {}, evmWallet, plugin) {
  const wallet = new KeypairWallet(Keypair.generate(), "https://api.mainnet-beta.solana.com");
  return new SolanaAgentKit(wallet, "https://api.mainnet-beta.solana.com", config, evmWallet).use(plugin);
}
const pluginWith = (amount, calls = [], extra = {}) =>
  blockchainIQPlugin({ fetchImpl: mockFetch(amount, { bodies, calls }), ...extra });

test("registers three actions and three methods on a real SolanaAgentKit", () => {
  const agent = makeAgent({}, undefined, pluginWith(10000));
  assert.deepEqual(agent.actions.map((a) => a.name), ["BLOCKCHAINIQ_MARKET_BRIEF", "BLOCKCHAINIQ_EVENT_RISK", "BLOCKCHAINIQ_PRETRADE_CHECK"]);
  assert.deepEqual(Object.keys(agent.methods).sort(), ["getEventRisk", "getMarketBrief", "pretradeCheck"]);
});

test("brief action pays with the configured key and returns the tx hash", async () => {
  const settled = [];
  const agent = makeAgent({ ETHEREUM_PRIVATE_KEY: generatePrivateKey() }, undefined, pluginWith(10000, [], { onSettlement: (s) => settled.push(s) }));
  const res = await executeAction(agent.actions[0], agent, {});
  assert.equal(res.status, "success");
  assert.equal(res.settlement.transaction, "0xabc");
  assert.equal(settled.length, 1);
});

test("pretrade action pays twice and gates", async () => {
  const calls = [];
  const agent = makeAgent({}, undefined, pluginWith(10000, calls, { evmPrivateKey: generatePrivateKey() }));
  const res = await executeAction(agent.actions[2], agent, {});
  assert.equal(res.status, "success");
  assert.equal(res.verdict, "go");
  assert.equal(res.settlements.length, 2);
  assert.equal(res.costUsd, 0.06);
  assert.equal(calls.filter((u) => u.includes("/event-risk")).length >= 1, true);
});

test("over-cap price is refused before anything is signed", async () => {
  const agent = makeAgent({ ETHEREUM_PRIVATE_KEY: generatePrivateKey() }, undefined, pluginWith(1000000));
  const res = await executeAction(agent.actions[0], agent, {});
  assert.equal(res.status, "error");
  assert.match(res.message, /Blockchain IQ brief failed|spend|exceeds|amount/i);
});

test("input validation rejects out-of-range days", async () => {
  const agent = makeAgent({ ETHEREUM_PRIVATE_KEY: generatePrivateKey() }, undefined, pluginWith(10000));
  const res = await executeAction(agent.actions[1], agent, { days: 99 });
  assert.equal(res.status, "error");
});

test("resolveSigner: evmWallet adapter strips EIP712Domain and forwards to _signTypedData", async () => {
  const acct = privateKeyToAccount(generatePrivateKey());
  let seen;
  const evmWallet = {
    address: acct.address, getAddress: async () => acct.address, signMessage: async () => "0x",
    _signTypedData: async (domain, types, message) => { seen = { domain, types, message }; return acct.signTypedData({ domain, types, primaryType: Object.keys(types)[0], message }); },
  };
  const signer = resolveSigner({ config: {}, evmWallet });
  assert.equal(signer.address, acct.address);
  const sig = await signer.signTypedData({
    domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    types: { EIP712Domain: [], T: [{ name: "a", type: "uint256" }] }, primaryType: "T", message: { a: 1n },
  });
  assert.match(sig, /^0x[0-9a-f]+$/);
  assert.equal("EIP712Domain" in seen.types, false);
});

test("resolveSigner throws a clear error with no key", () => {
  assert.throws(() => resolveSigner({ config: {} }), /no EVM signer/);
});
