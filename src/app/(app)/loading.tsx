import React from "react";

export default function AppLoading() {
  return (
    <div className="space-y-4 py-4" aria-busy="true" aria-live="polite">
      <div className="h-7 w-56 rounded-lg bg-[#ECE8DF] animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-28 rounded-xl border border-[#E5E1D7] bg-white p-4 animate-pulse"
          />
        ))}
      </div>
      <div className="h-64 rounded-xl border border-[#E5E1D7] bg-white animate-pulse" />
    </div>
  );
}
