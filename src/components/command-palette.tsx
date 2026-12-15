"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, Command, Search, Sparkles } from "lucide-react";

interface QuickItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  href: string;
}

const STATIC_COMMANDS: QuickItem[] = [
  { id: "nav-home", group: "Navegação", label: "Visão geral / Carteira", hint: "/", href: "/" },
  { id: "nav-fecho", group: "Navegação", label: "Fecho Mensal Multiempresa", hint: "/fecho", href: "/fecho" },
  { id: "nav-copilot", group: "Automação IA", label: "Copilot de Auditoria e Perguntas", hint: "/copilot", href: "/copilot" },
  { id: "nav-fiscal", group: "Fiscalidade AO", label: "Fiscalidade AO (DP IVA, IRT 2026, Modelo 1, Activos)", hint: "/fiscalidade", href: "/fiscalidade" },
  { id: "nav-lanc", group: "Acções rápidas", label: "Lançamentos & Grelha Rápida (Excel / Split IVA)", hint: "/lancamentos", href: "/lancamentos" },
  { id: "nav-docs", group: "Acções rápidas", label: "Documentos & Cofre Digital OCR/QR", hint: "/documentos", href: "/documentos" },
  { id: "nav-recon", group: "Automação", label: "Reconciliação Bancária (Bancos Angolanos)", hint: "/reconciliacao", href: "/reconciliacao" },
  { id: "nav-mig", group: "Automação", label: "Migração, SAF-T Faturação & Onboarding", hint: "/migracao", href: "/migracao" },
  { id: "nav-rel", group: "Relatórios", label: "Demonstrações Financeiras (Balanço, DR, DFC, Notas)", hint: "/relatorios?tab=financial-statements", href: "/relatorios?tab=financial-statements" },
  { id: "nav-saft", group: "Relatórios", label: "Exportar & Validar SAF-T (AO) XML", hint: "/relatorios?tab=saft", href: "/relatorios?tab=saft" },
  { id: "nav-emp", group: "Gestão", label: "Empresas-clientes & Cadastro Fiscal", hint: "/empresas", href: "/empresas" },
  { id: "nav-tar", group: "Gestão", label: "Tarefas & Calendário Fiscal Vivo", hint: "/tarefas", href: "/tarefas" },
  { id: "nav-eq", group: "Gestão", label: "Equipa, Permissões & Segregação", hint: "/equipa", href: "/equipa" },
];

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [companies, setCompanies] = useState<Array<{ id: string; name: string; nif: string }>>([]);
  const [highlight, setHighlight] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
        setHighlight(0);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!open || companies.length > 0) return;
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setCompanies(d.companies ?? []))
      .catch(() => {});
  }, [open, companies.length]);

  const allItems = useMemo<QuickItem[]>(() => {
    const compItems: QuickItem[] = companies.map((c) => ({
      id: `co-${c.id}`,
      group: "Empresas",
      label: c.name,
      hint: `NIF ${c.nif}`,
      href: `/empresas/${c.id}`,
    }));
    return [...STATIC_COMMANDS, ...compItems];
  }, [companies]);

  const filtered = useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    if (!q) return allItems.slice(0, 14);
    return allItems
      .filter((item) => {
        const hay = `${item.label} ${item.hint} ${item.group}`
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");
        return hay.includes(q);
      })
      .slice(0, 14);
  }, [allItems, query]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Pesquisa rápida (Ctrl+K)"
        className="hidden sm:inline-flex items-center gap-2 rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] hover:bg-white px-2.5 py-1.5 text-xs text-[#5A6578] cursor-pointer"
      >
        <Search className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Saltar para...</span>
        <kbd className="rounded bg-white border border-[#DCD6C8] px-1.5 py-0.5 text-[10px] font-mono">
          Ctrl+K
        </kbd>
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#17243A]/45 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos rápidos"
        className="w-full max-w-xl rounded-2xl border border-[#DCD6C8] bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[#ECE8DF] px-4 py-3 bg-[#FAF8F2]">
          <Command className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
          <input
            autoFocus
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
                setOpen(false);
                setQuery("");
                router.push(filtered[highlight].href);
              }
            }}
            placeholder="Escreva uma empresa, módulo ou acção (ex.: DP IVA, Copilot, Balanço)..."
            className="w-full bg-transparent text-sm text-[#17243A] focus:outline-none"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto divide-y divide-[#F3F0E9]">
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-xs text-[#5A6578]">
              Sem resultados para &ldquo;{query}&rdquo;.
            </li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setHighlight(idx)}
                  onClick={() => {
                    setOpen(false);
                    setQuery("");
                    router.push(item.href);
                  }}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer ${
                    idx === highlight ? "bg-[#E9F8F5]" : "hover:bg-[#FAF8F2]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.group === "Empresas" ? (
                      <Building2 className="h-4 w-4 text-[#0F967D] shrink-0" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-4 w-4 text-[#17243A] shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#17243A] truncate">{item.label}</div>
                      <div className="text-[11px] text-[#5A6578]">{item.group} · {item.hint}</div>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-[#5A6578] shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
