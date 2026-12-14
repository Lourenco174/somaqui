"use client";

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export function LoadErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950 flex flex-wrap items-center justify-between gap-3"
    >
      <span className="inline-flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-900 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Tentar novamente
        </button>
      ) : null}
    </div>
  );
}
