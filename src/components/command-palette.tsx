"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, Command, Search, Sparkles } from "lucide-react";
import { COMPANIES_CHANGED_EVENT } from "@/lib/active-company";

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
  { id: "nav-esc", group: "Gestão", label: "Escritório, Calendário Fiscal Vivo & Portal Cliente", hint: "/escritorio", href: "/escritorio" },
  { id: "nav-mig", group: "Automação", label: "Migração, SAF-T Faturação & Contabilidade", hint: "/migracao", href: "/migracao" },
  { id: "nav-rel", group: "Relatórios", label: "Demonstrações Financeiras (Balanço, DR, DFC, Notas)", hint: "/relatorios?tab=financial-statements", href: "/relatorios?tab=financial-statements" },
  { id: "nav-saft", group: "Relatórios", label: "Exportar & Validar SAF-T (AO) XML", hint: "/relatorios?tab=saft", href: "/relatorios?tab=saft" },
  { id: "nav-emp", group: "Gestão", label: "Empresas-clientes & Cadastro Fiscal", hint: "/empresas", href: "/empresas" },
  { id: "nav-tar", group: "Gestão", label: "Tarefas do Escritório", hint: "/tarefas", href: "/tarefas" },
  { id: "nav-eq", group: "Gestão", label: "Equipa, Permissões & Segregação", hint: "/equipa", href: "/equipa" },
];

export function CommandPalette({
  compact = false,
  workspaceId,
  onDarkBar = false,
}: {
  compact?: boolean;
  workspaceId?: string;
  onDarkBar?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [companies, setCompanies] = useState<Array<{ id: string; name: string; nif: string }>>([]);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);

  // Limpa cache de empresas ao trocar de escritório ou quando empresas são criadas/arquivadas
  useEffect(() => {
    setCompanies([]);
    setLoadedWorkspaceId(null);
  }, [workspaceId]);

  useEffect(() => {
    const onCompaniesChanged = () => {
      setCompanies([]);
      setLoadedWorkspaceId(null);
    };
    window.addEventListener(COMPANIES_CHANGED_EVENT, onCompaniesChanged);
    return () => window.removeEventListener(COMPANIES_CHANGED_EVENT, onCompaniesChanged);
  }, []);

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
    const currentKey = workspaceId ?? "__default__";
    if (!open || loadedWorkspaceId === currentKey) return;
    let active = true;
    fetch("/api/companies?status=ACTIVE", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        setCompanies(d.companies ?? []);
        setLoadedWorkspaceId(currentKey);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, loadedWorkspaceId, workspaceId]);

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
    if (compact) {
      return (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Pesquisar no Somaqui"
          className={`h-8 w-8 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
            onDarkBar
              ? "border-[#1E2738] bg-[#0C1018] hover:bg-[#161E2E] text-[#94A3B8] hover:text-white"
              : "border-[#DFE4EC] bg-[#F4F6F9] hover:bg-[#E8EDF4] text-[#525E70]"
          }`}
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Pesquisar no Somaqui (Ctrl+K)"
        className={`h-8 w-full max-w-[260px] xl:max-w-[320px] flex items-center justify-between gap-2.5 rounded-md border px-3 text-xs transition-colors cursor-pointer min-w-0 ${
          onDarkBar
            ? "border-[#1E2738] bg-[#0C1018] hover:bg-[#141B29] text-[#8B95A5] hover:text-white"
            : "border-[#DFE4EC] bg-[#F4F6F9] hover:bg-[#E8EDF4] text-[#525E70]"
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-normal">Pesquisar...</span>
        </span>
        <kbd
          className={`hidden md:inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono border ${
            onDarkBar
              ? "bg-[#05070B] border-[#1E2738] text-[#8B95A5]"
              : "bg-white border-[#DFE4EC] text-[#525E70]"
          }`}
        >
          Ctrl K
        </kbd>
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#05070B]/70 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        data-somaqui-dialog="true"
        aria-modal="true"
        aria-label="Pesquisa global Somaqui"
        className="w-full max-w-2xl rounded-xl border border-[#DFE4EC] bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[#DFE4EC] px-4 py-3 bg-[#F4F6F9]">
          <Command className="h-4 w-4 text-[#005288] shrink-0" aria-hidden="true" />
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
            placeholder="Escreva uma empresa, conta, relatório ou acção (ex.: DP IVA, Balancete, SAF-T)..."
            className="w-full bg-transparent text-sm text-[#090D14] placeholder:text-[#525E70] focus:outline-none border-none!"
          />
        </div>
        <ul className="max-h-96 overflow-y-auto p-1.5 space-y-0.5">
          {filtered.length === 0 ? (
            <li className="px-4 py-8 text-center text-sm text-[#525E70]">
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
                  className={`w-full px-3.5 py-2 rounded-md text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    idx === highlight ? "bg-[#E6F0F8] text-[#005288]" : "hover:bg-[#F4F6F9]"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.group === "Empresas" ? (
                      <Building2 className="h-4 w-4 text-[#005288] shrink-0" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-4 w-4 text-[#005288] shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#090D14] truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-[#525E70] font-mono">
                        {item.group} · {item.hint}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-[#525E70] shrink-0" aria-hidden="true" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
