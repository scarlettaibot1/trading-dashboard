"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ArrowLeftRight,
  BarChart3,
  Calendar,
  BookOpen,
  ShieldAlert,
  Lightbulb,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { SyncStatus } from "@/components/layout/sync-status";

const links = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/trades", label: "Trades", icon: ArrowLeftRight },
  { href: "/strategies", label: "Strategies", icon: BarChart3 },
  { href: "/calendar", label: "Calendar", icon: Calendar },
  { href: "/journal", label: "Journal", icon: BookOpen },
  { href: "/incidents", label: "Incidents", icon: ShieldAlert },
  { href: "/suggestions", label: "Suggestions", icon: Lightbulb },
];

export function Navigation() {
  const pathname = usePathname();
  const pendingCount = useQuery(api.botSuggestions.pendingCount, {});

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden md:flex md:w-56 md:flex-col border-r border-border bg-sidebar">
        <div className="px-4 py-5">
          <h1 className="text-base font-semibold text-foreground tracking-tight">
            Trading Dashboard
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Algo Bot Performance
          </p>
        </div>
        <nav className="flex-1 px-2 space-y-0.5">
          {links.map((link) => {
            const isActive =
              link.href === "/"
                ? pathname === "/"
                : pathname.startsWith(link.href);
            const showBadge =
              link.href === "/suggestions" &&
              pendingCount !== undefined &&
              pendingCount > 0;
            return (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50"
                )}
              >
                <link.icon className="size-4" />
                {link.label}
                {showBadge && (
                  <span className="ml-auto text-[10px] font-semibold bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded-full">
                    {pendingCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <SyncStatus />
      </aside>

      {/* Mobile bottom tabs */}
      <nav className="fixed bottom-0 left-0 right-0 z-50 flex md:hidden border-t border-border bg-sidebar/95 backdrop-blur-sm">
        {links.map((link) => {
          const isActive =
            link.href === "/"
              ? pathname === "/"
              : pathname.startsWith(link.href);
          const showBadge =
            link.href === "/suggestions" &&
            pendingCount !== undefined &&
            pendingCount > 0;
          return (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                "relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors",
                isActive
                  ? "text-primary"
                  : "text-muted-foreground"
              )}
            >
              <link.icon className="size-5" />
              {link.label}
              {showBadge && (
                <span className="absolute top-1 right-1/4 size-2 bg-amber-400 rounded-full" />
              )}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
