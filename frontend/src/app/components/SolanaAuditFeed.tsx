import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Shield, Clock, ExternalLink, Wallet, CheckCircle, AlertTriangle, CircleDashed, XCircle } from "lucide-react";
import {
  fetchAuditFeed,
  fetchVerifyRecord,
  fetchFundStatus,
  explorerTxUrl,
  RECENT_RECORDS_LIMIT,
  type FundStatus,
  type VerifyRecordResult,
  type VerifyStatus,
} from "../api";
import { useLanguage } from "../LanguageContext";

const STATUS_STYLE: Record<VerifyStatus, { label: string; hint: string; className: string; Icon: typeof CheckCircle }> = {
  verified: { label: "Verified", hint: "The record matches the proof stored on Solana.", className: "text-emerald-700 bg-emerald-50 border-emerald-200", Icon: CheckCircle },
  pending: { label: "Not yet certified", hint: "The record exists but has no on-chain proof yet.", className: "text-gray-600 bg-gray-50 border-gray-200", Icon: CircleDashed },
  mismatch: { label: "Hash mismatch", hint: "The record no longer matches its on-chain proof. It may have been changed after certification.", className: "text-amber-800 bg-amber-50 border-amber-200", Icon: AlertTriangle },
  untrusted: { label: "Unknown signer", hint: "The on-chain entry was written by a wallet that is not BailLens.", className: "text-red-700 bg-red-50 border-red-200", Icon: XCircle },
  not_found: { label: "Not found", hint: "No record or on-chain entry with this ID.", className: "text-gray-600 bg-gray-50 border-gray-200", Icon: XCircle },
  onchain_only: { label: "On chain (database offline)", hint: "An on-chain entry exists, but the record could not be checked against it right now.", className: "text-[#1a4480] bg-[#d9e8f6] border-[#aacdec]", Icon: CircleDashed },
  invalid_id: { label: "Invalid ID", hint: "Record IDs look like MA-12650277.", className: "text-gray-600 bg-gray-50 border-gray-200", Icon: XCircle },
};

function StatusBadge({ status }: { status: VerifyStatus }) {
  const s = STATUS_STYLE[status] ?? STATUS_STYLE.not_found;
  return (
    <span title={s.hint} className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium ${s.className}`}>
      <s.Icon className="size-3" />
      {s.label}
    </span>
  );
}

function RecordCard({ entry }: { entry: VerifyRecordResult }) {
  return (
    <div className="p-2 rounded border border-gray-200 hover:border-gray-300 transition-colors bg-gray-50/50">
      <div className="flex items-center justify-between gap-1.5 mb-1">
        <span className="text-xs font-medium text-gray-700 truncate">{entry.record_id}</span>
        <StatusBadge status={entry.status} />
      </div>
      {entry.certified_at && (
        <div className="flex items-center gap-1 text-xs text-gray-500 mb-1">
          <Clock className="size-3" />
          Certified {new Date(entry.certified_at).toLocaleString()}
        </div>
      )}
      {entry.transaction ? (
        <a
          href={explorerTxUrl(entry.transaction)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1 text-xs text-[#005ea2] hover:text-[#1a4480]"
          title={entry.transaction}
        >
          <code className="font-mono truncate">{entry.transaction}</code>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      ) : null}
      {entry.mode === "merkle" && entry.batch_id && (
        <p className="mt-0.5 text-[11px] text-gray-500" title="Certified together with other records under one Merkle root on Solana">
          Batch {entry.batch_id}
        </p>
      )}
      {!entry.transaction && entry.onchain_hash ? (
        <p className="text-xs text-gray-500 truncate" title={entry.onchain_hash}>
          Proof hash: <code className="font-mono">{entry.onchain_hash.slice(0, 16)}…</code>
        </p>
      ) : null}
      {entry.status === "mismatch" && (
        <p className="mt-1 text-[11px] text-amber-800">{STATUS_STYLE.mismatch.hint}</p>
      )}
    </div>
  );
}

export function SolanaAuditFeed() {
  const { t } = useLanguage();
  const [records, setRecords] = useState<VerifyRecordResult[]>([]);
  const [feedState, setFeedState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [fundStatus, setFundStatus] = useState<FundStatus | null>(null);
  const [verifyId, setVerifyId] = useState("");
  const [verifyResult, setVerifyResult] = useState<VerifyRecordResult | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // The fund feature is optional; its card only shows when the server has it turned on.
    fetchFundStatus()
      .then((f) => !cancelled && setFundStatus(f))
      .catch(() => !cancelled && setFundStatus(null));

    fetchAuditFeed(RECENT_RECORDS_LIMIT)
      .then((records) => Promise.all(records.map((r) => fetchVerifyRecord(r.record_id).catch(() => null))))
      .then((results) => {
        if (cancelled) return;
        setRecords(results.filter((r): r is VerifyRecordResult => r !== null));
        setFeedState("ready");
      })
      .catch(() => !cancelled && setFeedState("unavailable"));
    return () => {
      cancelled = true;
    };
  }, []);

  const handleVerify = async () => {
    const id = verifyId.trim().toUpperCase();
    if (!id) return;
    setVerifyLoading(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      setVerifyResult(await fetchVerifyRecord(id));
    } catch (e) {
      setVerifyError(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setVerifyLoading(false);
    }
  };

  return (
    <div className="w-72 shrink-0 flex flex-col gap-3">
      {fundStatus && (
        <div className="bg-white rounded-sm border border-gray-300 shadow-sm overflow-hidden">
          <div className="border-b border-gray-300 px-3 py-2.5 flex items-center gap-2">
            <Wallet className="size-4 text-gray-900" />
            <h3 className="text-sm font-semibold text-gray-900 tracking-tight">Bail fund (devnet test)</h3>
          </div>
          <div className="px-3 py-2.5 text-sm space-y-1.5">
            <div className="flex justify-between"><span className="text-gray-600">Balance</span><span className="font-medium">{fundStatus.balance_sol ?? "—"} SOL</span></div>
            <div className="flex justify-between"><span className="text-gray-600">Cases funded</span><span className="font-medium">{fundStatus.cases_funded ?? "—"}</span></div>
          </div>
        </div>
      )}

      <div className="bg-white rounded-sm border border-gray-300 shadow-sm h-full flex flex-col min-w-0">
        <div className="border-b border-gray-300 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-gray-900" />
            <h3 className="text-sm font-semibold text-gray-900 tracking-tight">{t("solana_auditFeed")}</h3>
          </div>
          <p className="text-xs text-gray-500 leading-snug mt-1">
            Recently certified records, each checked against its on-chain proof just now.
          </p>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2 min-h-0" style={{ minHeight: 200 }}>
          {feedState === "loading" ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 rounded border border-gray-100 bg-gray-50 animate-pulse" />
              ))}
            </div>
          ) : feedState === "unavailable" ? (
            <p className="text-xs text-gray-500 py-2">The audit service is unavailable right now.</p>
          ) : records.length === 0 ? (
            <p className="text-xs text-gray-500 py-2">No certified records to show yet.</p>
          ) : (
            <div className="space-y-2">
              <AnimatePresence initial={true}>
                {records.map((entry, i) => (
                  <motion.div
                    key={entry.record_id}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.04, duration: 0.25 }}
                  >
                    <RecordCard entry={entry} />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-sm border border-gray-300 shadow-sm overflow-hidden">
        <div className="border-b border-gray-300 px-3 py-2.5 flex items-center gap-2">
          <CheckCircle className="size-4 text-gray-900" />
          <h3 className="text-sm font-semibold text-gray-900 tracking-tight">Verify a record</h3>
        </div>
        <div className="px-3 py-2.5 space-y-2">
          <input
            type="text"
            placeholder="Record ID (e.g. MA-12650277 or NY-...)"
            value={verifyId}
            onChange={(e) => setVerifyId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleVerify()}
            className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-gray-900 focus:border-transparent"
          />
          <button
            type="button"
            onClick={handleVerify}
            disabled={verifyLoading || !verifyId.trim()}
            className="w-full py-1.5 text-sm font-medium bg-gray-900 text-white rounded hover:bg-gray-800 disabled:opacity-50 disabled:pointer-events-none"
          >
            {verifyLoading ? "Checking…" : t("solana_verify")}
          </button>
          {verifyError && <p className="text-xs text-red-600">{verifyError}</p>}
          <AnimatePresence>
            {verifyResult && (
              <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <RecordCard entry={verifyResult} />
                <p className="mt-1.5 text-[11px] leading-snug text-gray-500">
                  {STATUS_STYLE[verifyResult.status]?.hint}
                  {verifyResult.mode === "merkle" && " This record was certified in a batch: its hash plus its Merkle proof rebuild the root stored on Solana."}{" "}
                  A proof shows the record has not changed since it was certified. It cannot show the original court record was correct.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
