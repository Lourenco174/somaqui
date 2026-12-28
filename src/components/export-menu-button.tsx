"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Printer,
} from "lucide-react";

export interface ExportMenuItem {
  label: string;
  href?: string;
  onClick?: () => void;
  format: "docx" | "pdf" | "xlsx" | "csv" | "xml" | "print";
  newTab?: boolean;
  separatorBefore?: boolean;
}

interface ExportMenuButtonProps {
  items: ExportMenuItem[];
  disabled?: boolean;
  label?: string;
}

function getFormatIcon(format: ExportMenuItem["format"]) {
  switch (format) {
    case "docx":
      return <FileCode2 className="h-4 w-4 text-[#185ABC] dark:text-[#7DD3FC] shrink-0" aria-hidden="true" />;
    case "pdf":
      return <FileText className="h-4 w-4 text-[#C5221F] dark:text-[#FDA4AF] shrink-0" aria-hidden="true" />;
    case "xlsx":
      return <FileSpreadsheet className="h-4 w-4 text-[#188038] dark:text-[#6EE7B7] shrink-0" aria-hidden="true" />;
    case "xml":
      return <FileCode2 className="h-4 w-4 text-[#0E8A73] dark:text-[#5EEAD4] shrink-0" aria-hidden="true" />;
    case "print":
      return <Printer className="h-4 w-4 text-[#5F6368] dark:text-[#94A3B8] shrink-0" aria-hidden="true" />;
    default:
      return <Download className="h-4 w-4 text-[#5F6368] dark:text-[#94A3B8] shrink-0" aria-hidden="true" />;
  }
}

export function ExportMenuButton({
  items,
  disabled = false,
  label = "Exportar",
}: ExportMenuButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed px-4 py-2 text-xs sm:text-sm font-medium text-white whitespace-nowrap shadow-xs transition-colors cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-60 rounded-xl border border-[#DADCE0] dark:border-[#2A3447] bg-white dark:bg-[#141B29] py-1.5 shadow-lg z-40"
        >
          {items.map((item, idx) => (
            <React.Fragment key={`${item.format}-${item.label}-${idx}`}>
              {item.separatorBefore ? (
                <div className="my-1 border-t border-[#E8EAED] dark:border-[#243045]" />
              ) : null}
              {item.href ? (
                <a
                  role="menuitem"
                  href={item.href}
                  target={item.newTab ? "_blank" : undefined}
                  rel={item.newTab ? "noopener noreferrer" : undefined}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 px-3.5 py-2 text-xs sm:text-[13px] font-medium text-[#202124] dark:text-[#E2E8F0] hover:bg-[#F1F3F4] dark:hover:bg-[#1E293B] transition-colors"
                >
                  {getFormatIcon(item.format)}
                  <span>{item.label}</span>
                </a>
              ) : (
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    item.onClick?.();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-xs sm:text-[13px] font-medium text-[#202124] dark:text-[#E2E8F0] hover:bg-[#F1F3F4] dark:hover:bg-[#1E293B] transition-colors cursor-pointer"
                >
                  {getFormatIcon(item.format)}
                  <span>{item.label}</span>
                </button>
              )}
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}
