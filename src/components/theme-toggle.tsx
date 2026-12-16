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
    meta.setAttribute("content", theme === "dark" ? "#05070B" : "#05070B");
  }
}

export function ThemeToggle({
  className = "",
  onDarkBar = false,
}: {
  className?: string;
  onDarkBar?: boolean;
}) {
  function handleToggle() {
    if (typeof document === "undefined") return;
    const isDark = document.documentElement.classList.contains("dark");
    applyThemePreference(isDark ? "light" : "dark");
  }

  const baseTone = onDarkBar
    ? "border-[#1E2738] bg-[#0C1018] hover:bg-[#161E2E] text-[#CBD5E1] hover:text-white"
    : "border-[#DFE4EC] bg-white hover:bg-[#F4F6F9] text-[#334155] dark:border-[#1E2738] dark:bg-[#0C1018] dark:hover:bg-[#161E2E] dark:text-amber-300";

  return (
    <button
      type="button"
      data-somaqui-theme-toggle={onDarkBar ? "darkbar" : "true"}
      onClick={handleToggle}
      aria-label="Alternar entre modo claro e escuro"
      title="Alternar Cockpit Escuro / Branco Cirúrgico"
      className={`h-8 w-8 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${baseTone} ${className}`}
    >
      <Moon className="h-3.5 w-3.5 dark:hidden" aria-hidden="true" />
      <Sun className="h-3.5 w-3.5 hidden dark:block text-amber-300" aria-hidden="true" />
    </button>
  );
}
