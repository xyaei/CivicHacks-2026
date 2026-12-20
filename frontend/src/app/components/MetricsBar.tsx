import { useEffect, useState } from "react";
import { DollarSign, Scale, Database, Users } from "lucide-react";
import { fetchSummary, type Summary } from "../api";
import { useLanguage } from "../LanguageContext";
import { money, shortDate, sourceLabel } from "../format";

function MetricCard({
  icon,
  label,
  value,
  valueClassName = "text-2xl font-semibold text-gray-900 mb-1",
  note,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  valueClassName?: string;
  note?: string;
}) {
  return (
    <div className="bg-white border border-gray-300 rounded-sm p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-center w-9 h-9 rounded bg-gray-100">
        {icon}
      </div>
      <div className={valueClassName}>{value}</div>
      <div className="text-xs font-medium uppercase tracking-wide text-gray-600">{label}</div>
      {note && <div className="mt-1 text-[11px] text-gray-500">{note}</div>}
    </div>
  );
}

interface MetricsBarProps {
  dateRange: string;
  state: string;
  crime: string;
}

export function MetricsBar({ dateRange, state, crime }: MetricsBarProps) {
  const { t } = useLanguage();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setSummary(null);
    fetchSummary(dateRange, state, crime || null)
      .then(setSummary)
      .catch((e: Error) => setError(e.message || "Failed to load metrics"));
  }, [dateRange, state, crime]);

  if (error) {
    return (
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="col-span-2 bg-amber-50 border border-amber-200 rounded-sm p-4 text-amber-800 text-sm lg:col-span-4">
          {error}. (Start the backend with <code className="bg-amber-100 px-1">uvicorn app.main:app --reload</code> in the backend folder.)
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="bg-white border border-gray-300 rounded-sm p-4 shadow-sm h-[100px] animate-pulse"
          />
        ))}
      </div>
    );
  }

  const totalCases = summary.total_cases ?? 0;
  const withBond = summary.cases_with_bond ?? 0;
  const charge = summary.most_common_charge?.trim() || "No data";
  const chargeDisplay = charge.length > 40 ? charge.slice(0, 37) + "…" : charge;

  return (
    <div className="mb-6">
      {totalCases === 0 && (
        <div className="mb-4 rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          No cases match these filters{summary.data_through ? `. The data for this state runs through ${shortDate(summary.data_through)}` : ""}.
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard
          icon={<Database className="size-5 text-gray-700" />}
          label={t("metrics_totalCases")}
          value={totalCases.toLocaleString()}
          note={totalCases ? `${withBond.toLocaleString()} with a recorded bond` : undefined}
        />
        <MetricCard
          icon={<Users className="size-5 text-gray-700" />}
          label={t("metrics_medianBail")}
          value={money(summary.median_bond)}
          note={summary.median_cash != null ? `Median cash bail: ${money(summary.median_cash)}` : undefined}
        />
        <MetricCard
          icon={<DollarSign className="size-5 text-gray-700" />}
          label={t("metrics_meanBail")}
          value={money(summary.mean_bond)}
          valueClassName="text-sm font-semibold text-gray-900 mb-1"
          note={summary.mean_bond != null ? "Pulled up by a few very large bonds" : undefined}
        />
        <MetricCard
          icon={<Scale className="size-5 text-gray-700" />}
          label={t("metrics_commonCrime")}
          value={chargeDisplay}
          valueClassName="text-sm font-semibold text-gray-900 mb-1 leading-tight"
          note="Charges are allegations, not convictions"
        />
      </div>
      <p className="mt-2 text-xs text-gray-500">
        Source: {sourceLabel(summary.source)}
        {summary.data_through && <> · Data through {shortDate(summary.data_through)} · Date filters use the case filing date and count back from that day</>}
        {" · "}Cases without a recorded bond are left out of bond figures.
      </p>
    </div>
  );
}
