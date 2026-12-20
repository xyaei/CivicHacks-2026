import { useEffect, useState } from "react";
import { Filter, X } from "lucide-react";
import { fetchCategories } from "../api";
import { useLanguage } from "../LanguageContext";

interface FilterBarProps {
  dateRange: string;
  onDateRangeChange: (value: string) => void;
  state: string;
  onStateChange: (value: string) => void;
  crime: string;
  onCrimeChange: (value: string) => void;
  onReset: () => void;
}

const STATE_OPTIONS = [
  { value: "MA", labelKey: "app_massachusetts" as const },
  { value: "NY", labelKey: "app_newYork" as const },
  { value: "NJ", labelKey: "app_newJersey" as const },
  { value: "PA", labelKey: "app_pennsylvania" as const },
];

const DATE_LABELS: Record<string, "last30d" | "last90d" | "last6m" | "last1y" | "last2y" | "all"> = {
  "30d": "last30d",
  "90d": "last90d",
  "6m": "last6m",
  "1y": "last1y",
  "2y": "last2y",
  all: "all",
};

export function FilterBar({
  dateRange,
  onDateRangeChange,
  state,
  onStateChange,
  crime,
  onCrimeChange,
  onReset,
}: FilterBarProps) {
  const { t } = useLanguage();
  const [categories, setCategories] = useState<string[]>([]);

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  const stateLabel = STATE_OPTIONS.find((option) => option.value === state);
  const hasActiveFilters = state !== "MA" || dateRange !== "all" || Boolean(crime);

  return (
    <div className="bg-white border border-gray-300 rounded-sm p-4 mb-6 shadow-sm">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex items-center gap-2 text-gray-700 mr-2 pb-2">
          <Filter className="size-4" />
          <span className="text-sm font-semibold uppercase tracking-wide">{t("filterBar_filters")}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="state-select" className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
            {t("filterBar_state")}
          </label>
          <select
            id="state-select"
            value={state}
            onChange={(e) => onStateChange(e.target.value)}
            className="px-3 py-2 bg-white border border-gray-300 rounded-sm text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent shadow-sm min-w-[180px]"
          >
            {STATE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="date-range" className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
            {t("filterBar_dateRange")}
          </label>
          <select
            id="date-range"
            value={dateRange}
            onChange={(e) => onDateRangeChange(e.target.value)}
            className="px-3 py-2 bg-white border border-gray-300 rounded-sm text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent shadow-sm min-w-[160px]"
          >
            <option value="30d">{t("last30d")}</option>
            <option value="90d">{t("last90d")}</option>
            <option value="6m">{t("last6m")}</option>
            <option value="1y">{t("last1y")}</option>
            <option value="2y">{t("last2y")}</option>
            <option value="all">{t("all")}</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="crime-select" className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
            {t("filterBar_crime")}
          </label>
          <select
            id="crime-select"
            value={crime}
            onChange={(e) => onCrimeChange(e.target.value)}
            className="px-3 py-2 bg-white border border-gray-300 rounded-sm text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent shadow-sm min-w-[200px]"
          >
            <option value="">{t("filterBar_allCrimes")}</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onReset}
            className="mb-0.5 rounded-sm border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            {t("filterBar_reset")}
          </button>
        )}
      </div>
      {hasActiveFilters && (
        <div className="mt-3 flex flex-wrap gap-2">
          {state !== "MA" && stateLabel && (
            <button
              type="button"
              onClick={() => onStateChange("MA")}
              className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700"
            >
              {t(stateLabel.labelKey)}
              <X className="size-3" />
            </button>
          )}
          {dateRange !== "all" && (
            <button
              type="button"
              onClick={() => onDateRangeChange("all")}
              className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700"
            >
              {t(DATE_LABELS[dateRange] ?? "all")}
              <X className="size-3" />
            </button>
          )}
          {crime && (
            <button
              type="button"
              onClick={() => onCrimeChange("")}
              className="inline-flex items-center gap-1 rounded-full border border-gray-300 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-700"
            >
              {crime}
              <X className="size-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
