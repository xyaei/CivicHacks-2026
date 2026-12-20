import { useEffect, useMemo, useState } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { fetchDistribution, fetchDistributionByCategory, type DistributionByCategoryEntry } from "../api";
import { useLanguage } from "../LanguageContext";

import { BAR_RAMP as COLORS, COLORS as PALETTE } from "../palette";
import { money } from "../format";

interface DistributionEntry {
  range: string;
  count: number;
}

interface BailDistributionProps {
  dateRange: string;
  state: string;
  crime: string;
  onCrimeChange: (value: string) => void;
}

export function BailDistribution({ dateRange, state, crime, onCrimeChange }: BailDistributionProps) {
  const { t } = useLanguage();
  const [data, setData] = useState<DistributionEntry[]>([]);
  const [byCategory, setByCategory] = useState<DistributionByCategoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [focusCategory, setFocusCategory] = useState<string>("");

  useEffect(() => {
    setError(null);
    setLoading(true);
    setData([]);
    setByCategory([]);
    Promise.all([
      fetchDistribution(dateRange, state, crime || null),
      fetchDistributionByCategory(dateRange, state),
    ])
      .then(([d, cat]) => {
        setData(Array.isArray(d) ? d : []);
        setByCategory(Array.isArray(cat) ? cat : []);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load distribution"))
      .finally(() => setLoading(false));
  }, [dateRange, state, crime]);

  useEffect(() => {
    setFocusCategory(crime);
  }, [crime]);

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-white border-2 border-gray-300 rounded-sm shadow-lg p-3">
          <p className="text-sm font-semibold text-gray-900">{payload[0].payload.range}</p>
          <p className="text-xs text-gray-600 mt-1">
            {t("dist_cases")}:{" "}
            <span className="font-semibold text-gray-900">{payload[0].value.toLocaleString()}</span>
          </p>
        </div>
      );
    }
    return null;
  };

  const categoriesWithData = byCategory.filter((c) => c.count > 0);
  const selectedCategory = useMemo(
    () => categoriesWithData.find((c) => c.category === (focusCategory || crime)) ?? null,
    [categoriesWithData, focusCategory, crime],
  );
  const hasAnyCases = data.some((row) => row.count > 0);

  if (error) {
    return (
      <div className="bg-white rounded-sm border border-gray-300 shadow-sm h-full flex flex-col min-h-[400px] p-6 text-gray-500">
        {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="bg-white rounded-sm border border-gray-300 shadow-sm h-full flex flex-col min-h-[400px]">
        <div className="border-b border-gray-300 px-6 py-4">
          <h3 className="text-lg font-semibold text-gray-900 tracking-tight">{t("dist_title")}</h3>
          <p className="text-sm text-gray-600 mt-1">{t("dist_subtitle")}</p>
        </div>
        <div className="flex-1 p-6">
          <div className="h-[280px] animate-pulse rounded-sm bg-gray-100" />
        </div>
      </div>
    );
  }

  if (!hasAnyCases) {
    return (
      <div className="bg-white rounded-sm border border-gray-300 shadow-sm min-h-[240px] p-6">
        <h3 className="text-lg font-semibold text-gray-900 tracking-tight">{t("dist_title")}</h3>
        <p className="mt-3 text-sm text-gray-500">{t("dist_empty")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-sm border border-gray-300 shadow-sm flex flex-col min-h-[320px]">
        <div className="border-b border-gray-300 px-6 py-4">
          <h3 className="text-lg font-semibold text-gray-900 tracking-tight">{t("dist_title")}</h3>
          <p className="text-sm text-gray-600 mt-1">
            {crime ? `${t("dist_subtitle")} · ${crime}` : t("dist_subtitle")}
          </p>
        </div>
        <div className="flex-1 p-6 min-h-[280px]">
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 50 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
              <XAxis
                dataKey="range"
                angle={-45}
                textAnchor="end"
                height={70}
                tick={{ fontSize: 11, fill: "#374151", fontWeight: 500 }}
                axisLine={{ stroke: "#d1d5db" }}
                tickLine={{ stroke: "#d1d5db" }}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#374151", fontWeight: 500 }}
                axisLine={{ stroke: "#d1d5db" }}
                tickLine={{ stroke: "#d1d5db" }}
              />
              <Tooltip content={<CustomTooltip />} cursor={{ fill: "rgba(0,0,0,0.05)" }} />
              <Bar dataKey="count" radius={[2, 2, 0, 0]}>
                {data.map((_, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {categoriesWithData.length > 0 && (
        <div className="bg-white rounded-sm border border-gray-300 shadow-sm flex flex-col">
          <div className="border-b border-gray-300 px-6 py-4">
            <h3 className="text-lg font-semibold text-gray-900 tracking-tight">{t("dist_byCategory")}</h3>
            <p className="text-sm text-gray-600 mt-1">{t("dist_clickCategory")}</p>
          </div>
          <div className="grid gap-6 p-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <div className="min-h-[320px]">
              <ResponsiveContainer width="100%" height={Math.max(360, categoriesWithData.length * 32)}>
                <BarChart
                  data={categoriesWithData}
                  margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
                  layout="vertical"
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: "#374151" }} />
                  <YAxis
                    type="category"
                    dataKey="category"
                    width={176}
                    interval={0}
                    tick={({ x, y, payload }) => (
                      <text x={x} y={y} dy={4} textAnchor="end" fill="#374151" fontSize={11}>
                        {payload.value}
                      </text>
                    )}
                    axisLine={{ stroke: "#d1d5db" }}
                    tickLine={{ stroke: "#d1d5db" }}
                  />
                  <Tooltip
                    formatter={(value: number, _name, item) => [
                      `${value.toLocaleString()} cases · median ${money(item?.payload?.medianBail, "too few cases")}`,
                      t("dist_countMedian"),
                    ]}
                    contentStyle={{ fontSize: 12 }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 2, 2, 0]}
                    minPointSize={4}
                    cursor="pointer"
                    onClick={(entry) => {
                      const category = entry?.category;
                      if (!category) return;
                      setFocusCategory(category);
                      onCrimeChange(crime === category ? "" : category);
                    }}
                  >
                    {categoriesWithData.map((row) => (
                      <Cell
                        key={row.category}
                        fill={row.category === (crime || focusCategory) ? PALETTE.primaryDark : COLORS[1]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-gray-900">
                  {selectedCategory ? selectedCategory.category : t("dist_byCategory")}
                </h4>
                {selectedCategory && (
                  <span className="text-xs text-gray-500">
                    {selectedCategory.count.toLocaleString()} cases · median {money(selectedCategory.medianBail, "too few cases")}
                  </span>
                )}
              </div>
              {selectedCategory ? (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={selectedCategory.histogram} margin={{ top: 10, right: 10, left: 0, bottom: 50 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                    <XAxis
                      dataKey="range"
                      angle={-45}
                      textAnchor="end"
                      height={70}
                      tick={{ fontSize: 11, fill: "#374151" }}
                    />
                    <YAxis tick={{ fontSize: 11, fill: "#374151" }} />
                    <Tooltip content={<CustomTooltip />} />
                    <Bar dataKey="count" fill={PALETTE.primary} radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-[260px] items-center justify-center rounded-sm border border-dashed border-gray-300 text-sm text-gray-500">
                  {t("dist_pickCategory")}
                </div>
              )}
              <div className="mt-4 max-h-48 overflow-auto rounded-sm border border-gray-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-3 py-2">{t("judges_charge")}</th>
                      <th className="px-3 py-2">{t("dist_cases")}</th>
                      <th className="px-3 py-2">{t("metrics_medianBail")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categoriesWithData.map((row) => (
                      <tr
                        key={row.category}
                        className={`cursor-pointer border-t border-gray-100 ${
                          row.category === (crime || focusCategory) ? "bg-blue-50" : "hover:bg-gray-50"
                        }`}
                        onClick={() => {
                          setFocusCategory(row.category);
                          onCrimeChange(crime === row.category ? "" : row.category);
                        }}
                      >
                        <td className="px-3 py-1.5 text-gray-900">{row.category}</td>
                        <td className="px-3 py-1.5">{row.count.toLocaleString()}</td>
                        <td className="px-3 py-1.5">{money(row.medianBail, "Too few cases")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
