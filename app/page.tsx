"use client";

import { useState } from "react";
import { MetricsCards } from "@/components/dashboard/metrics-cards";
import { EquityCurve } from "@/components/dashboard/equity-curve";
import { DailyPnlChart } from "@/components/dashboard/daily-pnl-chart";
import { RecentTrades } from "@/components/dashboard/recent-trades";
import { BotHealthCards } from "@/components/dashboard/bot-health-cards";
import { BotFilter } from "@/components/dashboard/bot-filter";
import { PageHeader } from "@/components/layout/page-header";
import { DateRangePicker } from "@/components/layout/date-range-picker";
import { useDateRange } from "@/lib/hooks/useDateRange";
import { ErrorBoundary } from "@/components/error-boundary";

export default function DashboardPage() {
  const [bot, setBot] = useState("all");
  const { startDate, endDate, preset, setPreset, dateRange, setCustomRange } =
    useDateRange();

  return (
    <ErrorBoundary>
      <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
        <PageHeader
          title="Overview"
          filters={
            <>
              <BotFilter value={bot} onChange={setBot} />
              <DateRangePicker
                preset={preset}
                dateRange={dateRange}
                onPresetChange={setPreset}
                onCustomRangeChange={setCustomRange}
              />
            </>
          }
        />
        <MetricsCards
          bot={bot === "all" ? undefined : bot}
          startDate={startDate}
          endDate={endDate}
        />
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <EquityCurve
            bot={bot === "all" ? undefined : bot}
            startDate={startDate}
            endDate={endDate}
          />
          <DailyPnlChart
            bot={bot === "all" ? undefined : bot}
            startDate={startDate}
            endDate={endDate}
          />
        </div>
        <BotHealthCards bot={bot === "all" ? undefined : bot} />
        <RecentTrades bot={bot === "all" ? undefined : bot} />
      </div>
    </ErrorBoundary>
  );
}
