"use client";

import React from "react";
import { Moon, Sun } from "lucide-react";

export const THEME_STORAGE_KEY = "somaqui:theme";

export function applyThemePreference(theme: "light" | "dark") {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage restrictions
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#0F172A" : "#F8F9FA");
  }
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  function handleToggle() {
    if (typeof document === "undefined") return;
    const isDark = document.documentElement.classList.contains("dark");
    applyThemePreference(isDark ? "light" : "dark");
  }

  return (
    <button
      type="button"
      data-somaqui-theme-toggle="true"
      onClick={handleToggle}
      aria-label="Alternar entre modo claro e escuro"
      title="Alternar modo claro / escuro"
      className={`h-9 w-9 inline-flex items-center justify-center rounded-full border border-[#DADCE0] bg-white hover:bg-[#F1F3F4] text-[#3C4043] dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-amber-300 transition-colors cursor-pointer shrink-0 ${className}`}
    >
      <Moon className="h-4 w-4 dark:hidden" aria-hidden="true" />
      <Sun className="h-4 w-4 hidden dark:block" aria-hidden="true" />
    </button>
  );
}
