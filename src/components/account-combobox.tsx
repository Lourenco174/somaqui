"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, Star } from "lucide-react";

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
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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
    return scored.slice(0, 40).map((s) => s.acc);
  }, [postableAccounts, query, recentIds]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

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
  }

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
          setHighlight(0);
          setTimeout(() => inputRef.current?.focus(), 10);
        }}
        className="w-full flex items-center justify-between gap-2 rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5 text-left text-xs text-[#17243A] hover:border-[#16B89A] focus:outline-none focus:ring-2 focus:ring-[#16B89A]/30 disabled:bg-[#FAF8F2] cursor-pointer"
      >
        <span className="truncate">
          {selected ? (
            <>
              <span className="font-mono font-semibold text-[#0F967D]">{selected.code}</span>{" "}
              <span>— {selected.name}</span>
            </>
          ) : (
            <span className="text-[#7A8599]">{placeholder}</span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#5A6578]" aria-hidden="true" />
      </button>

      {open ? (
        <div className="absolute z-50 mt-1 w-full min-w-[290px] rounded-xl border border-[#DCD6C8] bg-white shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 border-b border-[#ECE8DF] px-2.5 py-2 bg-[#FAF8F2]">
            <Search className="h-3.5 w-3.5 text-[#5A6578] shrink-0" aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlight(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlight((h) => Math.min(filtered.length - 1, h + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlight((h) => Math.max(0, h - 1));
                } else if (e.key === "Enter" && filtered[highlight]) {
                  e.preventDefault();
                  pick(filtered[highlight]);
                } else if (e.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder="Código (34523), nome ou sinónimo (BAI, INSS, renda)..."
              className="w-full bg-transparent text-xs text-[#17243A] focus:outline-none"
            />
          </div>
          <ul className="max-h-60 overflow-y-auto divide-y divide-[#F3F0E9]">
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-xs text-[#5A6578]">
                Nenhuma conta movimentável encontrada para &ldquo;{query}&rdquo;.
              </li>
            ) : (
              filtered.map((acc, idx) => {
                const isRecent = recentIds.includes(acc.id);
                return (
                  <li key={acc.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setHighlight(idx)}
                      onClick={() => pick(acc)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        idx === highlight ? "bg-[#E9F8F5] text-[#17243A]" : "hover:bg-[#FAF8F2]"
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-mono font-semibold text-[#0F967D]">{acc.code}</span>{" "}
                        <span>{acc.name}</span>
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
        </div>
      ) : null}
    </div>
  );
}
