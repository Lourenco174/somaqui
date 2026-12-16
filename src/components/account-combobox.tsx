"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, Star, X } from "lucide-react";

export interface ComboboxAccount {
  id: string;
  code: string;
  name: string;
  postingPolicy?: string;
  isActive?: boolean;
}

const ANGOLA_SYNONYMS: Record<string, string[]> = {
  bai: ["43.1", "43.1.1"],
  bfa: ["43.1", "43.1.1"],
  bic: ["43.1", "43.1.1"],
  banco: ["43.1", "43.1.1", "43.2"],
  caixa: ["45.1", "45.1.1"],
  inss: ["34.9.1", "72.5.2"],
  irt: ["34.3", "34.3.1", "34.3.2"],
  iva: ["34.5.1", "34.5.2", "34.5.3", "34.5.5", "34.5.6", "34.5.7"],
  energia: ["75.2.12", "75.2.11"],
  agua: ["75.2.11"],
  electricidade: ["75.2.12"],
  renda: ["75.2.21"],
  aluguer: ["75.2.21"],
  combustivel: ["75.2.13"],
  salarios: ["72.2", "36.1.2"],
  pessoal: ["72.2", "72.5.2", "36.1.2"],
  clientes: ["31.1.2.1", "31.1"],
  fornecedores: ["32.1.2.1", "32.1"],
  vendas: ["61.1", "61.2", "61.3"],
  servicos: ["62.1.1", "62.1", "75.2.19"],
  honorarios: ["75.2.22", "75.2.19"],
  comissoes: ["75.2.27", "76.8"],
  selo: ["75.3.1", "34.9.2"],
  amortizacao: ["73.1", "18.1"],
};

function normText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

interface Props {
  accounts: ComboboxAccount[];
  value: string;
  onChange: (accountId: string) => void;
  companyId?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

interface MenuPosition {
  left: number;
  width: number;
  maxListHeight: number;
  placement: "bottom" | "top";
  top?: number;
  bottom?: number;
}

export function AccountCombobox({
  accounts,
  value,
  onChange,
  companyId = "default",
  placeholder = "Pesquisar conta (ex.: 34523, energia, BAI, INSS)...",
  disabled = false,
  ariaLabel = "Seleccionar conta PGCA",
  className = "",
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const storageKey = `somaqui:recentAccounts:${companyId}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) setRecentIds(JSON.parse(raw));
    } catch {
      // ignore
    }
  }, [storageKey]);

  const postableAccounts = useMemo(
    () =>
      accounts.filter(
        (a) => a.isActive !== false && a.postingPolicy !== "AGGREGATION"
      ),
    [accounts]
  );

  const selected = useMemo(
    () => postableAccounts.find((a) => a.id === value) ?? accounts.find((a) => a.id === value) ?? null,
    [postableAccounts, accounts, value]
  );

  const filtered = useMemo(() => {
    const q = normText(query.trim());
    if (!q) {
      const recentSet = new Set(recentIds);
      const recents = recentIds
        .map((id) => postableAccounts.find((a) => a.id === id))
        .filter((a): a is ComboboxAccount => Boolean(a));
      const rest = postableAccounts.filter((a) => !recentSet.has(a.id)).slice(0, 60);
      return [...recents, ...rest];
    }

    const qNoDots = q.replace(/\./g, "");
    const synPrefixes: string[] = [];
    for (const [kw, prefixes] of Object.entries(ANGOLA_SYNONYMS)) {
      if (kw.includes(q) || q.includes(kw)) {
        synPrefixes.push(...prefixes);
      }
    }

    const scored: Array<{ acc: ComboboxAccount; score: number }> = [];
    for (const acc of postableAccounts) {
      const codeNorm = acc.code.toLowerCase();
      const codeCompact = codeNorm.replace(/\./g, "");
      const nameNorm = normText(acc.name);
      let score = 0;

      if (codeNorm === q || codeCompact === qNoDots) score = 100;
      else if (codeNorm.startsWith(q) || codeCompact.startsWith(qNoDots)) score = 85;
      else if (synPrefixes.some((p) => codeNorm === p || codeNorm.startsWith(`${p}.`))) score = 75;
      else if (nameNorm.includes(q)) score = 65;
      else if (codeCompact.includes(qNoDots)) score = 50;

      if (score > 0) {
        if (recentIds.includes(acc.id)) score += 5;
        scored.push({ acc, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.acc.code.localeCompare(b.acc.code));
    return scored.slice(0, 50).map((s) => s.acc);
  }, [postableAccounts, query, recentIds]);

  const computePosition = useCallback((): MenuPosition | null => {
    const el = buttonRef.current;
    if (!el || typeof window === "undefined") return null;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 340), Math.max(240, viewportW - 16));
    const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportW - width - 8));
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 230 && spaceAbove > spaceBelow;

    if (openUp) {
      return {
        left,
        width,
        placement: "top",
        bottom: Math.max(8, viewportH - rect.top + 4),
        maxListHeight: Math.min(260, Math.max(120, spaceAbove - 74)),
      };
    }
    return {
      left,
      width,
      placement: "bottom",
      top: Math.max(8, rect.bottom + 4),
      maxListHeight: Math.min(260, Math.max(120, spaceBelow - 74)),
    };
  }, []);

  const openMenu = useCallback(
    (initialQuery?: string) => {
      if (disabled) return;
      const pos = computePosition();
      setMenuPos(pos);
      if (initialQuery !== undefined) {
        setQuery(initialQuery);
      }
      setHighlight(0);
      setOpen(true);
      requestAnimationFrame(() => {
        inputRef.current?.focus({ preventScroll: true });
      });
    },
    [computePosition, disabled]
  );

  useEffect(() => {
    if (!open) return;

    const handleOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleViewportChange = (e: Event) => {
      // Não recalcular quando o utilizador está apenas a rolar dentro da própria lista de contas
      if (e.type === "scroll" && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      const next = computePosition();
      if (next) setMenuPos(next);
    };

    document.addEventListener("mousedown", handleOutsideMouseDown);
    window.addEventListener("scroll", handleViewportChange, { capture: true, passive: true });
    window.addEventListener("resize", handleViewportChange);

    return () => {
      document.removeEventListener("mousedown", handleOutsideMouseDown);
      window.removeEventListener("scroll", handleViewportChange, { capture: true });
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [open, computePosition]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const item = listRef.current.children[highlight] as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [highlight, open]);

  function pick(acc: ComboboxAccount) {
    onChange(acc.id);
    setOpen(false);
    setQuery("");
    const next = [acc.id, ...recentIds.filter((id) => id !== acc.id)].slice(0, 8);
    setRecentIds(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore
    }
    buttonRef.current?.focus({ preventScroll: true });
  }

  const dropdownPortal =
    open && menuPos && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            data-somaqui-combobox-menu="true"
            role="dialog"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              ...(menuPos.placement === "top"
                ? { bottom: `${menuPos.bottom}px` }
                : { top: `${menuPos.top}px` }),
              zIndex: 9999,
            }}
            className="rounded-xl border border-slate-300 bg-white shadow-2xl overflow-hidden text-slate-900"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 bg-slate-50">
              <Search className="h-3.5 w-3.5 text-slate-600 shrink-0" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlight(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setHighlight((h) => Math.min(Math.max(0, filtered.length - 1), h + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setHighlight((h) => Math.max(0, h - 1));
                  } else if (e.key === "Enter" && filtered[highlight]) {
                    e.preventDefault();
                    pick(filtered[highlight]);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                    buttonRef.current?.focus({ preventScroll: true });
                  } else if (e.key === "Tab") {
                    setOpen(false);
                  }
                }}
                placeholder="Escreva o código (ex.: 34523, 72.2) ou nome..."
                className="w-full min-w-0 bg-white rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-900 placeholder:text-slate-500 focus:border-[#1A73E8] focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Limpar pesquisa de conta"
                  onClick={() => {
                    setQuery("");
                    setHighlight(0);
                    inputRef.current?.focus({ preventScroll: true });
                  }}
                  className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <ul
              ref={listRef}
              role="listbox"
              style={{ maxHeight: `${menuPos.maxListHeight}px` }}
              className="overflow-y-auto overscroll-contain divide-y divide-slate-100 bg-white"
            >
              {filtered.length === 0 ? (
                <li className="px-3 py-3 text-xs text-slate-600">
                  {postableAccounts.length === 0
                    ? "Nenhuma conta movimentável disponível para esta empresa."
                    : `Nenhuma conta movimentável encontrada para "${query}".`}
                </li>
              ) : (
                filtered.map((acc, idx) => {
                  const isRecent = recentIds.includes(acc.id);
                  const isActive = idx === highlight;
                  const isSelected = acc.id === value;
                  return (
                    <li key={acc.id} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onMouseEnter={() => setHighlight(idx)}
                        onMouseDown={(e) => {
                          // Impede blur prematuro antes do clique seleccionar a conta
                          e.preventDefault();
                        }}
                        onClick={() => pick(acc)}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isActive
                            ? "bg-[#E8F0FE] text-slate-950"
                            : isSelected
                            ? "bg-slate-50 text-slate-900"
                            : "text-slate-900 hover:bg-slate-50"
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-mono font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0">
                            {acc.code}
                          </span>
                          <span className="truncate text-slate-900">{acc.name}</span>
                        </span>
                        {isRecent ? (
                          <Star className="h-3 w-3 text-amber-500 shrink-0" aria-label="Recente" />
                        ) : null}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
            <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
              <span>
                {filtered.length} conta(s){query ? ` para "${query}"` : ""}
              </span>
              <span className="hidden sm:inline">↑↓ navegar · Enter seleccionar</span>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={containerRef} className={`relative min-w-0 ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={selected ? `${selected.code} — ${selected.name}` : placeholder}
        onClick={() => {
          if (disabled) return;
          if (open) {
            setOpen(false);
          } else {
            openMenu();
          }
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!open && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && e.key !== " ") {
            e.preventDefault();
            openMenu(e.key);
          } else if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openMenu();
          }
        }}
        className="w-full min-w-0 flex items-center justify-between gap-2 rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5 text-left text-xs text-[#17243A] hover:border-[#1A73E8] focus:outline-none focus:ring-2 focus:ring-[#1A73E8]/30 disabled:bg-slate-100 disabled:text-slate-600 cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1">
          {selected ? (
            <>
              <span className="font-mono font-semibold text-emerald-800 shrink-0">
                {selected.code}
              </span>
              <span className="truncate text-[#202124]">— {selected.name}</span>
            </>
          ) : (
            <span className="truncate text-slate-600">{placeholder}</span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-600" aria-hidden="true" />
      </button>

      {dropdownPortal}
    </div>
  );
}
