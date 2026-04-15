"use client";

import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { BotFilter } from "@/components/dashboard/bot-filter";
import { BOT_LABELS, BOT_COLORS } from "@/lib/constants";
import {
  Lightbulb,
  Check,
  X,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  ArrowRight,
  Clock,
  CheckCircle2,
  XCircle,
  Timer,
} from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";

const TYPE_LABELS: Record<string, string> = {
  param_change: "Parameter Change",
  strategy_toggle: "Strategy Toggle",
  risk_adjustment: "Risk Adjustment",
  observation: "Observation",
};

const PRIORITY_COLORS: Record<string, string> = {
  low: "text-muted-foreground",
  medium: "text-blue-400",
  high: "text-amber-400",
  critical: "text-red-400",
};

const STATUS_CONFIG: Record<
  string,
  { icon: typeof Clock; color: string; label: string }
> = {
  pending: { icon: Clock, color: "text-amber-400", label: "Pending Review" },
  approved: {
    icon: CheckCircle2,
    color: "text-green-400",
    label: "Approved",
  },
  rejected: { icon: XCircle, color: "text-red-400", label: "Rejected" },
  expired: { icon: Timer, color: "text-muted-foreground", label: "Expired" },
};

type StatusFilter = "all" | "pending" | "approved" | "rejected" | "expired";

export default function SuggestionsPage() {
  const [bot, setBot] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [confirmingAction, setConfirmingAction] = useState<{
    id: string;
    action: "approve" | "reject";
  } | null>(null);

  const suggestions = useQuery(api.botSuggestions.list, {
    bot: bot === "all" ? undefined : bot,
    status: statusFilter === "all" ? undefined : statusFilter,
    limit: 100,
  });

  const pendingCount = useQuery(api.botSuggestions.pendingCount, {});
  const approveMutation = useMutation(api.botSuggestions.approve);
  const rejectMutation = useMutation(api.botSuggestions.reject);

  const handleAction = async (
    id: string,
    action: "approve" | "reject"
  ) => {
    const fn = action === "approve" ? approveMutation : rejectMutation;
    await fn({
      id: id as Id<"botSuggestions">,
      reviewNote: reviewNote.trim() || undefined,
    });
    setConfirmingAction(null);
    setReviewNote("");
  };

  return (
    <ErrorBoundary>
    <div className="p-4 md:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          <Lightbulb className="size-5 text-amber-400" />
          <h2 className="text-lg font-semibold">Bot Suggestions</h2>
          {pendingCount !== undefined && pendingCount > 0 && (
            <Badge variant="destructive" className="text-[10px]">
              {pendingCount} pending
            </Badge>
          )}
        </div>
        <BotFilter value={bot} onChange={setBot} />
      </div>

      {/* Status filter tabs */}
      <div className="flex gap-1.5 flex-wrap">
        {(["all", "pending", "approved", "rejected", "expired"] as const).map(
          (s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                statusFilter === s
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "all" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          )
        )}
      </div>

      {/* Content */}
      {!suggestions ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[140px] w-full rounded-xl" />
          ))}
        </div>
      ) : suggestions.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-col items-center justify-center h-[200px] text-muted-foreground text-sm gap-2">
              <Lightbulb className="size-8 text-muted-foreground/50" />
              <p>No suggestions yet.</p>
              <p className="text-xs">
                Bots will submit parameter change proposals here based on
                observed performance patterns.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {suggestions.map((suggestion) => {
            const isExpanded = expandedId === suggestion._id;
            const isConfirming = confirmingAction?.id === suggestion._id;
            const statusCfg = STATUS_CONFIG[suggestion.status] ?? STATUS_CONFIG.pending;
            const StatusIcon = statusCfg.icon;

            return (
              <Card key={suggestion._id}>
                <CardContent className="pt-0">
                  {/* Summary row */}
                  <button
                    onClick={() =>
                      setExpandedId(isExpanded ? null : suggestion._id)
                    }
                    className="w-full text-left"
                  >
                    <div className="flex items-start justify-between gap-3 py-2">
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="text-xs font-semibold px-2 py-0.5 rounded"
                            style={{
                              backgroundColor:
                                BOT_COLORS[suggestion.bot] + "20",
                              color: BOT_COLORS[suggestion.bot],
                            }}
                          >
                            {BOT_LABELS[suggestion.bot] ?? suggestion.bot}
                          </span>
                          <Badge variant="secondary" className="text-[10px]">
                            {TYPE_LABELS[suggestion.type] ?? suggestion.type}
                          </Badge>
                          <span
                            className={`text-[10px] font-semibold uppercase ${PRIORITY_COLORS[suggestion.priority]}`}
                          >
                            {suggestion.priority}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-foreground">
                          {suggestion.title}
                        </p>
                        {suggestion.strategy && (
                          <p className="text-xs text-muted-foreground">
                            Strategy: {suggestion.strategy}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1">
                          <StatusIcon
                            className={`size-3.5 ${statusCfg.color}`}
                          />
                          <span
                            className={`text-xs font-medium ${statusCfg.color}`}
                          >
                            {statusCfg.label}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="size-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="size-4 text-muted-foreground" />
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Expanded detail */}
                  {isExpanded && (
                    <div className="border-t border-border pt-3 mt-1 space-y-4">
                      {/* Description */}
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">
                          Description
                        </p>
                        <p className="text-sm whitespace-pre-wrap">
                          {suggestion.description}
                        </p>
                      </div>

                      {/* Proposed change */}
                      {suggestion.currentValue && suggestion.proposedValue && (
                        <div className="bg-secondary/30 rounded-lg p-3 space-y-2">
                          <p className="text-xs font-medium text-muted-foreground">
                            Proposed Change
                          </p>
                          {suggestion.configPath && (
                            <p className="text-xs text-muted-foreground font-mono">
                              {suggestion.configPath}
                            </p>
                          )}
                          <div className="flex items-center gap-3 text-sm">
                            <code className="bg-red-500/10 text-red-400 px-2 py-0.5 rounded text-xs">
                              {suggestion.currentValue}
                            </code>
                            <ArrowRight className="size-3 text-muted-foreground" />
                            <code className="bg-green-500/10 text-green-400 px-2 py-0.5 rounded text-xs">
                              {suggestion.proposedValue}
                            </code>
                          </div>
                        </div>
                      )}

                      {/* Evidence */}
                      <div>
                        <p className="text-xs font-medium text-muted-foreground mb-1">
                          Evidence
                        </p>
                        <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-mono leading-relaxed bg-secondary/20 rounded-lg p-3 max-h-[300px] overflow-y-auto">
                          {suggestion.evidence}
                        </pre>
                      </div>

                      {/* Metadata */}
                      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                        <span>
                          Submitted:{" "}
                          {new Date(suggestion.createdAt).toLocaleDateString(
                            "en-US",
                            {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            }
                          )}
                        </span>
                        {suggestion.expiresAt && (
                          <span>
                            Expires:{" "}
                            {new Date(
                              suggestion.expiresAt
                            ).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })}
                          </span>
                        )}
                        {suggestion.reviewedAt && (
                          <span>
                            Reviewed:{" "}
                            {new Date(
                              suggestion.reviewedAt
                            ).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        )}
                      </div>

                      {/* Review note (if already reviewed) */}
                      {suggestion.reviewNote && (
                        <div className="bg-secondary/30 rounded-lg p-3">
                          <p className="text-xs font-medium text-muted-foreground mb-1">
                            Review Note
                          </p>
                          <p className="text-sm">{suggestion.reviewNote}</p>
                        </div>
                      )}

                      {/* Action buttons (only for pending) */}
                      {suggestion.status === "pending" && (
                        <div className="space-y-3">
                          {isConfirming ? (
                            <div className="space-y-2">
                              <textarea
                                placeholder="Optional note (why approve/reject)..."
                                value={reviewNote}
                                onChange={(e) => setReviewNote(e.target.value)}
                                className="w-full text-sm bg-secondary/30 border border-border rounded-lg p-2.5 text-foreground placeholder:text-muted-foreground resize-none focus:outline-none focus:ring-1 focus:ring-primary"
                                rows={2}
                              />
                              <div className="flex gap-2">
                                <Button
                                  size="sm"
                                  variant={
                                    confirmingAction?.action === "approve"
                                      ? "default"
                                      : "destructive"
                                  }
                                  onClick={() =>
                                    handleAction(
                                      suggestion._id,
                                      confirmingAction!.action
                                    )
                                  }
                                >
                                  {confirmingAction?.action === "approve" ? (
                                    <Check className="size-3.5 mr-1" />
                                  ) : (
                                    <X className="size-3.5 mr-1" />
                                  )}
                                  Confirm{" "}
                                  {confirmingAction?.action === "approve"
                                    ? "Approval"
                                    : "Rejection"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setConfirmingAction(null);
                                    setReviewNote("");
                                  }}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() =>
                                  setConfirmingAction({
                                    id: suggestion._id,
                                    action: "approve",
                                  })
                                }
                              >
                                <Check className="size-3.5 mr-1" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() =>
                                  setConfirmingAction({
                                    id: suggestion._id,
                                    action: "reject",
                                  })
                                }
                              >
                                <X className="size-3.5 mr-1" />
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
    </ErrorBoundary>
  );
}
