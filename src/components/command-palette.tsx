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
  { id: "nav-home", group: "Início", label: "Painel Inicial & Mapa de Áreas", hint: "/ · Atalhos e empresas", href: "/" },
  { id: "nav-fecho-mensal", group: "Fechos", label: "Fecho Mensal Multiempresa", hint: "/fecho?tab=mensal · Checklist e bloqueios", href: "/fecho?tab=mensal" },
  { id: "nav-fecho-anual", group: "Fechos", label: "Fecho Anual / Encerramento de Exercício (6/7 → 88 → 81)", hint: "/fecho?tab=anual · Resultados e novo ano", href: "/fecho?tab=anual" },
  { id: "nav-docs", group: "Dia-a-Dia", label: "Facturas & Documentos (Cofre OCR / QR)", hint: "/documentos · Carregar e lançar em 1 clique", href: "/documentos" },
  { id: "nav-lanc", group: "Dia-a-Dia", label: "Lançamentos & Grelha Rápida (Excel / Split IVA)", hint: "/lancamentos · Diário e aprovação", href: "/lancamentos" },
  { id: "nav-recon", group: "Dia-a-Dia", label: "Extractos & Reconciliação Bancária", hint: "/reconciliacao · 9 bancos angolanos", href: "/reconciliacao" },
  { id: "nav-mig", group: "Dia-a-Dia", label: "Importar Dados (Excel, CSV, SAF-T Faturação)", hint: "/migracao · Migrar saldos e lotes", href: "/migracao" },
  { id: "nav-iva", group: "Impostos & Folha", label: "DP IVA Modelo 7 & Reconciliação AGT", hint: "/fiscalidade?tab=iva · Apuramento IVA", href: "/fiscalidade?tab=iva" },
  { id: "nav-folha", group: "Impostos & Folha", label: "Folha Salarial (Salários, IRT 2026, INSS, Recibos, Mod. 2)", hint: "/fiscalidade?tab=folha · Processar salários", href: "/fiscalidade?tab=folha" },
  { id: "nav-ret", group: "Impostos & Folha", label: "Retenções na Fonte (6,5% / IP / IAC / Selo)", hint: "/fiscalidade?tab=retencoes · Mapa e PDF/Excel", href: "/fiscalidade?tab=retencoes" },
  { id: "nav-ii", group: "Impostos & Folha", label: "Imposto Industrial (Modelo 1 / Prejuízos / Crédito 6,5%)", hint: "/fiscalidade?tab=industrial · Cálculo anual", href: "/fiscalidade?tab=industrial" },
  { id: "nav-activos", group: "Impostos & Folha", label: "Activos Fixos & Amortizações (DP 207/15)", hint: "/fiscalidade?tab=activos · Imobilizado", href: "/fiscalidade?tab=activos" },
  { id: "nav-inv", group: "Impostos & Folha", label: "Inventários / Existências & E-Fatura", hint: "/fiscalidade?tab=efatura · Circular 05/2026", href: "/fiscalidade?tab=efatura" },
  { id: "nav-tabelas", group: "Impostos & Folha", label: "Tabelas Fiscais & Câmbios BNA", hint: "/fiscalidade?tab=tabelas · IRT, INSS, USD/EUR", href: "/fiscalidade?tab=tabelas" },
  { id: "nav-tb", group: "Mapas & Relatórios", label: "Balancete Analítico de Verificação", hint: "/relatorios?tab=trial-balance · PDF, Excel, CSV", href: "/relatorios?tab=trial-balance" },
  { id: "nav-tb-razao", group: "Mapas & Relatórios", label: "Balancete do Razão (Contas Principais — 2 Dígitos)", hint: "/relatorios?tab=trial-balance&mode=razao · PDF, Excel, CSV", href: "/relatorios?tab=trial-balance&mode=razao" },
  { id: "nav-ledger", group: "Mapas & Relatórios", label: "Extracto de Razão por Conta", hint: "/relatorios?tab=ledger · Movimentos da conta", href: "/relatorios?tab=ledger" },
  { id: "nav-journal", group: "Mapas & Relatórios", label: "Diário Geral de Lançamentos", hint: "/relatorios?tab=journal · Diário oficial", href: "/relatorios?tab=journal" },
  { id: "nav-df", group: "Mapas & Relatórios", label: "Balanço, Demonstração de Resultados & Fluxos de Caixa (PGCA)", hint: "/relatorios?tab=financial-statements · PDF assinável", href: "/relatorios?tab=financial-statements" },
  { id: "nav-notas-auto", group: "Mapas & Relatórios", label: "Notas às Contas Automáticas (PGCA 1–18 + IAS/IFRS 19–22)", hint: "/relatorios?tab=financial-statements&kind=notes · PDF e Excel", href: "/relatorios?tab=financial-statements&kind=notes" },
  { id: "nav-ifrs", group: "Mapas & Relatórios", label: "Normas Internacionais (IAS/IFRS) na Contabilidade Angolana", hint: "/relatorios?tab=ifrs · Reconciliação PGCA → IFRS e IAS 29", href: "/relatorios?tab=ifrs" },
  { id: "nav-autopilot", group: "Fechos", label: "Piloto Automático Mensal do Contabilista", hint: "/fecho?tab=mensal#autopilot · Poupe horas em 1 clique", href: "/fecho?tab=mensal#autopilot" },
  { id: "nav-saft", group: "Mapas & Relatórios", label: "Exportar & Validar SAF-T (AO) XML", hint: "/relatorios?tab=saft · Validação XSD AGT", href: "/relatorios?tab=saft" },
  { id: "nav-emp", group: "Escritório", label: "Empresas, Plano de Contas PGCA & Períodos", hint: "/empresas · Cadastro fiscal", href: "/empresas" },
  { id: "nav-esc", group: "Escritório", label: "Calendário Fiscal AGT & Prazos", hint: "/escritorio?tab=calendario · Obrigações mensais e anuais", href: "/escritorio?tab=calendario" },
  { id: "nav-portal", group: "Escritório", label: "Portal do Empresário (WhatsApp)", hint: "/escritorio?tab=portal · Link seguro do cliente", href: "/escritorio?tab=portal" },
  { id: "nav-exec", group: "Escritório", label: "Relatório Executivo 1-Clique", hint: "/escritorio?tab=executivo · Resumo para o cliente", href: "/escritorio?tab=executivo" },
  { id: "nav-tar", group: "Escritório", label: "Tarefas do Escritório", hint: "/tarefas · Prazos e entregas", href: "/tarefas" },
  { id: "nav-copilot", group: "Escritório", label: "Assistente de Auditoria (IA)", hint: "/copilot · Alertas e perguntas", href: "/copilot" },
  { id: "nav-eq", group: "Escritório", label: "Equipa, Permissões & Segregação", hint: "/equipa · Utilizadores", href: "/equipa" },
];

export function CommandPalette({
  compact = false,
  workspaceId,
}: {
  compact?: boolean;
  workspaceId?: string;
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
          className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] hover:bg-[#E8EDF4] dark:hover:bg-[#161E2E] text-[#525E70] dark:text-[#94A3B8] hover:text-[#090D14] dark:hover:text-white transition-colors cursor-pointer shrink-0"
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
        className="h-8 w-full max-w-[260px] xl:max-w-[320px] flex items-center justify-between gap-2.5 rounded-md border border-[#DFE4EC] dark:border-[#1E2738] bg-[#F4F6F9] dark:bg-[#0C1018] hover:bg-[#E8EDF4] dark:hover:bg-[#141B29] px-3 text-xs text-[#525E70] dark:text-[#8B95A5] hover:text-[#090D14] dark:hover:text-white transition-colors cursor-pointer min-w-0"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate font-normal">Ir para... (IVA, Folha, Balanço, Fecho)</span>
        </span>
        <kbd className="hidden md:inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono border bg-white dark:bg-[#05070B] border-[#DFE4EC] dark:border-[#1E2738] text-[#525E70] dark:text-[#8B95A5]">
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
