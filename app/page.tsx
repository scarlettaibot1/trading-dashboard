"use client";

import { useState } from "react";
import { MetricsCards } from "@/components/dashboard/metrics-cards";
import { EquityCurve } from "@/components/dashboard/equity-curve";
import { DailyPnlChart } from "@/components/dashboard/daily-pnl-chart";
import { RecentTrades } from "@/components/dashboard/recent-trades";
import { BotHealthCards } from "@/components/dashboard/bot-health-cards";
import { BotFilter } from "@/components/dashboard/bot-filter";

export default function DashboardPage() {
  const [bot, setBot] = useState("all");

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h2 className="text-lg font-semibold">Overview</h2>
        <BotFilter value={bot} onChange={setBot} />
      </div>
      <MetricsCards bot={bot === "all" ? undefined : bot} />
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <EquityCurve bot={bot === "all" ? undefined : bot} />
        <DailyPnlChart bot={bot === "all" ? undefined : bot} />
      </div>
      <BotHealthCards bot={bot === "all" ? undefined : bot} />
      <RecentTrades bot={bot === "all" ? undefined : bot} />
    </div>
  );
}
