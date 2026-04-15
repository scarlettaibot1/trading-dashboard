"use client";

import { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  icon?: ReactNode;
  actions?: ReactNode; // Right side (export button, etc.)
  filters?: ReactNode; // Below title row (date picker, bot filter, etc.)
}

export function PageHeader({ title, icon, actions, filters }: PageHeaderProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="text-lg font-semibold">{title}</h2>
        </div>
        {actions}
      </div>
      {filters && (
        <div className="flex flex-wrap items-center gap-3">{filters}</div>
      )}
    </div>
  );
}
