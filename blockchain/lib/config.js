// Central config. Every secret or machine specific value comes from the environment.
const path = require("path");
const os = require("os");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

function expandHome(p) {
  return p && p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}. Copy blockchain/.env.example to blockchain/.env and fill it in.`);
  }
  return value;
}

const config = {
  mongoUri: process.env.MONGODB_URI || "",
  mongoDb: process.env.MONGODB_DB || "bailinfo",
  casesCollection: process.env.MONGODB_CASES_COLLECTION || "cases",
  rpcUrl: process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com",
  cluster: process.env.SOLANA_CLUSTER || "devnet",
  keypairPath: expandHome(process.env.SOLANA_KEYPAIR_PATH || "~/.config/solana/id.json"),
  // Contents of id.json, for hosts without files (GitHub Actions, Vercel). Takes priority over the path.
  keypairJson: process.env.SOLANA_KEYPAIR_JSON || "",
  // Public key of the BailLens wallet. Required where there is no keypair (read-only deploys),
  // because only entries written by this wallet count as verified.
  trustedAuthority: process.env.BAILLENS_AUTHORITY || "",
  idlPath: process.env.BAILLENS_IDL_PATH || path.join(__dirname, "..", "target", "idl", "baillens.json"),
  programId: process.env.BAILLENS_PROGRAM_ID || "4Z9AdLt4YWKDV9JUrgD6hz2aZxwbFjJnrH9cd6jfcYoL",
  apiKey: process.env.BLOCKCHAIN_API_KEY || "",
  port: Number(process.env.PORT || 3000),
  enableExperimentalRoutes: process.env.ENABLE_EXPERIMENTAL_ROUTES === "true",
  watchCases: process.env.WATCH_CASES !== "false",
  // "batch": many records per Solana entry (Merkle root). "single": one entry per record.
  syncMode: process.env.SYNC_MODE === "single" ? "single" : "batch",
  batchFlushSeconds: Number(process.env.BATCH_FLUSH_SECONDS || 300),
};

function explorerTx(sig) {
  return `https://explorer.solana.com/tx/${sig}?cluster=${config.cluster}`;
}

module.exports = { config, requireEnv, explorerTx };
