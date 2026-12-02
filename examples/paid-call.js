// One real paid pre-trade check ($0.06 USDC on Base) through a Solana Agent Kit agent.
//   AGENT_PRIVATE_KEY=0x... npm run example
import { Keypair } from "@solana/web3.js";
import { SolanaAgentKit, KeypairWallet } from "solana-agent-kit";
import { blockchainIQPlugin } from "../src/index.js";

const evmKey = process.env.AGENT_PRIVATE_KEY;
if (!evmKey) { console.error("set AGENT_PRIVATE_KEY (a Base key holding >= $0.10 USDC)"); process.exit(1); }

const rpc = process.env.SOLANA_RPC ?? "https://api.mainnet-beta.solana.com";
const wallet = new KeypairWallet(Keypair.generate(), rpc); // the Solana side is unused by this plugin
const agent = new SolanaAgentKit(wallet, rpc, { ETHEREUM_PRIVATE_KEY: evmKey }).use(blockchainIQPlugin({ maxPerCall: 0.05 }));

const out = await agent.methods.pretradeCheck(agent, { days: 3 });
console.log(JSON.stringify(out, null, 2));
for (const s of out.settlements) console.log("settlement tx:", s.transaction);
