// Bail fund, credential NFTs and extra on-chain logs from the hackathon.
// These are off by default. They have not been audited, so keep them on devnet only.
const express = require("express");
const crypto = require("crypto");
const { explorerTx } = require("./config");

const SOL = 1_000_000_000;

function router({ chain, requireApiKey, route }) {
  const r = express.Router();
  const { anchor, program, connection, wallet, pdaFor } = chain;
  const system = anchor.web3.SystemProgram.programId;
  const done = (res, tx, extra = {}) => res.json({ success: true, ...extra, transaction: tx, explorer: explorerTx(tx) });
  const text = (v, max) => typeof v === "string" && v.length > 0 && Buffer.byteLength(v) <= max;

  r.get(
    "/fund-status",
    route(async (req, res) => {
      const fund = pdaFor("bail_fund");
      const account = await program.account.bailFund.fetchNullable(fund);
      if (!account) return res.status(404).json({ error: "fund not initialized" });
      res.json({
        fund_address: fund.toBase58(),
        balance_sol: (await connection.getBalance(fund)) / SOL,
        total_contributed_sol: Number(account.totalContributed.toString()) / SOL,
        total_disbursed_sol: Number(account.totalDisbursed.toString()) / SOL,
        cases_funded: Number(account.caseCount.toString()),
      });
    })
  );

  r.post(
    "/init-fund",
    requireApiKey,
    route(async (req, res) => {
      const fund = pdaFor("bail_fund");
      const tx = await program.methods
        .initializeFund()
        .accounts({ fund, authority: wallet.publicKey, systemProgram: system })
        .rpc();
      done(res, tx, { fund_address: fund.toBase58() });
    })
  );

  r.post(
    "/disburse",
    requireApiKey,
    route(async (req, res) => {
      const { case_id, recipient_address, amount_sol } = req.body || {};
      const amount = Math.round(Number(amount_sol) * SOL);
      if (!text(case_id, 64) || !Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ error: "case_id and a positive amount_sol are required" });
      }
      let recipient;
      try {
        recipient = new anchor.web3.PublicKey(recipient_address);
      } catch (_) {
        return res.status(400).json({ error: "recipient_address is not a valid Solana address" });
      }
      const fund = pdaFor("bail_fund");
      // The contract does not protect the rent reserve yet, so check it here.
      const rentFloor = await connection.getMinimumBalanceForRentExemption(8 + 32 + 8 + 8 + 8);
      if ((await connection.getBalance(fund)) - amount < rentFloor) {
        return res.status(400).json({ error: "that would drain the fund below its minimum balance" });
      }
      const tx = await program.methods
        .disburse(case_id, new anchor.BN(amount))
        .accounts({ fund, authority: wallet.publicKey, recipient, systemProgram: system })
        .rpc();
      done(res, tx, { case_id, amount_sol: amount / SOL, recipient: recipient.toBase58() });
    })
  );

  r.post(
    "/mint-credential",
    requireApiKey,
    route(async (req, res) => {
      const { recipient_address, credential_type } = req.body || {};
      if (!recipient_address || !credential_type) {
        return res.status(400).json({ error: "recipient_address and credential_type are required" });
      }
      const { mintCredentialToken } = require("../mintToken");
      res.json(await mintCredentialToken(recipient_address, credential_type));
    })
  );

  r.post(
    "/log-case-event",
    requireApiKey,
    route(async (req, res) => {
      const { case_id, event_type, description } = req.body || {};
      if (!text(case_id, 32) || !text(event_type, 32) || !text(description, 120)) {
        return res.status(400).json({ error: "case_id, event_type and description are required (short text)" });
      }
      const tx = await program.methods
        .logCaseEvent(case_id, event_type, description)
        .accounts({ caseEvent: pdaFor("case_event", case_id, event_type), authority: wallet.publicKey, systemProgram: system })
        .rpc();
      done(res, tx, { case_id, event_type });
    })
  );

  r.post(
    "/log-bail-outcome",
    requireApiKey,
    route(async (req, res) => {
      const { case_id, appeared_in_court, bail_modified, days_detained } = req.body || {};
      if (!text(case_id, 60) || typeof appeared_in_court !== "boolean" || typeof bail_modified !== "boolean" || !Number.isInteger(days_detained) || days_detained < 0) {
        return res.status(400).json({ error: "case_id, appeared_in_court, bail_modified and days_detained are required" });
      }
      const tx = await program.methods
        .logBailOutcome(case_id, appeared_in_court, bail_modified, days_detained)
        .accounts({ bailOutcome: pdaFor("bail_outcome", case_id), authority: wallet.publicKey, systemProgram: system })
        .rpc();
      done(res, tx, { case_id });
    })
  );

  r.post(
    "/log-defender-caseload",
    requireApiKey,
    route(async (req, res) => {
      const { defender_id, case_count, district } = req.body || {};
      if (!text(defender_id, 60) || !Number.isInteger(case_count) || case_count < 0 || !text(district, 60)) {
        return res.status(400).json({ error: "defender_id, case_count and district are required" });
      }
      const tx = await program.methods
        .logDefenderCaseload(defender_id, case_count, district)
        .accounts({ caseloadEntry: pdaFor("caseload", defender_id), authority: wallet.publicKey, systemProgram: system })
        .rpc();
      done(res, tx, { defender_id });
    })
  );

  r.post(
    "/log-misconduct-report",
    requireApiKey,
    route(async (req, res) => {
      const { report_id, data, district } = req.body || {};
      if (!text(report_id, 60) || !data || !text(district, 60)) {
        return res.status(400).json({ error: "report_id, data and district are required" });
      }
      const reportHash = crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
      const tx = await program.methods
        .logMisconductReport(report_id, reportHash, district)
        .accounts({ misconductReport: pdaFor("misconduct", report_id), authority: wallet.publicKey, systemProgram: system })
        .rpc();
      done(res, tx, { report_id, hash: reportHash });
    })
  );

  return r;
}

const PATHS = [
  "/fund-status",
  "/init-fund",
  "/disburse",
  "/mint-credential",
  "/log-case-event",
  "/log-bail-outcome",
  "/log-defender-caseload",
  "/log-misconduct-report",
];

module.exports = { router, PATHS };
