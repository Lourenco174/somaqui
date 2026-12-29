"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { AccountCombobox } from "@/components/account-combobox";
import { FastEntryGrid } from "@/components/fast-entry-grid";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { RecurringEntriesPanel } from "@/components/recurring-entries-panel";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { sanitizeEntryDescriptionForDisplay } from "@/lib/audit-labels";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";
import { formatKz, minorToInputString, parseMoneyToMinor } from "@/lib/money";
import { pickDefaultPeriod } from "@/lib/periods";

interface EntrySummary {
  id: string;
  companyId: string;
  companyName: string;
  periodId: string;
  periodName: string;
  periodStatus: string;
  journalCode: string;
  journalName: string;
  entryNumber: number;
  entryDate: string;
  description: string;
  status: string;
  totalDebitMinor: number;
  totalCreditMinor: number;
  createdByName: string | null;
}

interface CompanyOption {
  id: string;
  name: string;
}

interface PeriodOption {
  id: string;
  companyId: string;
  name: string;
  startDate: string;
  endDate: string;
  status: string;
}

interface AccountOption {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  postingPolicy: string;
}

interface CounterpartyOption {
  id: string;
  code: string;
  name: string;
  kind: string;
  nif: string;
}

interface JournalOption {
  id: string;
  code: string;
  name: string;
}

interface TemplateOption {
  id: string;
  name: string;
  journalId: string;
  description: string;
  linesJson: { accountId: string; description: string; side: "DEBIT" | "CREDIT" }[];
}

interface DocOption {
  id: string;
  docType: string;
  docNumber: string;
  docDate: string;
  description: string;
  amountMinor: number;
}

interface DraftLine {
  accountId: string;
  description: string;
  debitText: string;
  creditText: string;
}

function LancamentosInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialCompany = searchParams.get("companyId") ?? "";
  const initialStatus = searchParams.get("status") ?? "ALL";
  const fromDocId = searchParams.get("fromDoc") ?? "";
  const fromVaultFileId = searchParams.get("fromVaultFile") ?? "";

  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [periods, setPeriods] = useState<PeriodOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [companyFilter, setCompanyFilter] = useState(initialCompany);
  const [statusFilter, setStatusFilter] = useState(initialStatus);

  // Composer state (único painel com abas Rápido / Completo)
  const [showComposer, setShowComposer] = useState(Boolean(fromDocId || fromVaultFileId));
  const [composerMode, setComposerMode] = useState<"complete" | "fast">("complete");
  const [fCompanyId, setFCompanyId] = useState(initialCompany);
  const [fPeriodId, setFPeriodId] = useState(searchParams.get("periodId") ?? "");
  const [fJournalId, setFJournalId] = useState("");
  const [fDate, setFDate] = useState("2026-11-15");
  const [fDesc, setFDesc] = useState("");
  const [fDocId, setFDocId] = useState(fromDocId);
  const [fCounterpartyId, setFCounterpartyId] = useState("");

  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [counterparties, setCounterparties] = useState<CounterpartyOption[]>([]);
  const [journals, setJournals] = useState<JournalOption[]>([]);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [companyDocs, setCompanyDocs] = useState<DocOption[]>([]);

  const [lines, setLines] = useState<DraftLine[]>([
    { accountId: "", description: "", debitText: "", creditText: "" },
    { accountId: "", description: "", debitText: "", creditText: "" },
  ]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams();
      if (companyFilter) qs.set("companyId", companyFilter);
      if (statusFilter && statusFilter !== "ALL") qs.set("status", statusFilter);

      const [eJson, cJson, pJson] = await Promise.all([
        apiFetchJson<{ entries?: EntrySummary[] }>(`/api/entries?${qs}`),
        apiFetchJson<{ companies?: CompanyOption[] }>("/api/companies?status=ACTIVE"),
        apiFetchJson<{ periods?: PeriodOption[] }>("/api/periods"),
      ]);
      setEntries(eJson.entries ?? []);
      const comps: CompanyOption[] = cJson.companies ?? [];
      const pers: PeriodOption[] = pJson.periods ?? [];
      setCompanies(comps);
      setPeriods(pers);

      if (!fCompanyId && comps.length > 0) {
        const cid = companyFilter || comps[0].id;
        setFCompanyId(cid);
        const openP = pickDefaultPeriod(pers, cid);
        if (openP && !fPeriodId) {
          setFPeriodId(openP.id);
          setFDate(openP.startDate);
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar lançamentos.");
    } finally {
      setLoading(false);
    }
  }, [companyFilter, statusFilter, fCompanyId, fPeriodId]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  // Sincronizar com o botão superior "Trocar empresa" sem misturar dados entre empresas
  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setCompanyFilter(nextId);
      setFCompanyId(nextId);
      const openP = pickDefaultPeriod(periods, nextId);
      setFPeriodId(openP?.id ?? "");
      if (openP) setFDate(openP.startDate);
      setFJournalId("");
      setFDocId("");
      setFCounterpartyId("");
      setLines([
        { accountId: "", description: "", debitText: "", creditText: "" },
        { accountId: "", description: "", debitText: "", creditText: "" },
      ]);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, [periods]);

  // Carregar plano de contas, diários, modelos e documentos da empresa seleccionada no compositor
  useEffect(() => {
    if (!fCompanyId) return;
    let active = true;
    // Limpa imediatamente estado dependente da empresa anterior para evitar cruzamento visual
    setAccounts([]);
    setCounterparties([]);
    setJournals([]);
    setTemplates([]);
    setCompanyDocs([]);
    (async () => {
      const [aRes, jRes, tRes, dRes, cpRes, vfRes] = await Promise.all([
        fetch(`/api/accounts?companyId=${fCompanyId}`),
        fetch(`/api/journals?companyId=${fCompanyId}`),
        fetch(`/api/templates?companyId=${fCompanyId}`),
        fetch(`/api/documents?companyId=${fCompanyId}`),
        fetch(`/api/counterparties?companyId=${fCompanyId}`),
        fromVaultFileId
          ? fetch(`/api/documents/files?companyId=${fCompanyId}`, { cache: "no-store" })
          : Promise.resolve(null),
      ]);
      const [aJson, jJson, tJson, dJson, cpJson, vfJson] = await Promise.all([
        aRes.json(),
        jRes.json(),
        tRes.json(),
        dRes.json(),
        cpRes.json().catch(() => ({ counterparties: [] })),
        vfRes ? vfRes.json().catch(() => ({ files: [] })) : Promise.resolve({ files: [] }),
      ]);
      if (!active) return;
      // Exclui contas inactivas e contas integradoras (AGGREGATION) do selector de lançamento
      const accs: AccountOption[] = (aJson.accounts ?? []).filter(
        (a: AccountOption) => a.isActive && a.postingPolicy !== "AGGREGATION"
      );
      const js: JournalOption[] = jJson.journals ?? [];
      const docs: DocOption[] = dJson.documents ?? [];
      const cps: CounterpartyOption[] = cpJson.counterparties ?? [];
      setAccounts(accs);
      setCounterparties(cps);
      setJournals(js);
      setTemplates(tJson.templates ?? []);
      setCompanyDocs(docs);
      setFJournalId((prev) => (prev && js.some((j) => j.id === prev) ? prev : js[0]?.id ?? ""));
      setFCounterpartyId((prev) => (prev && cps.some((c) => c.id === prev) ? prev : ""));
      setFDocId((prev) => (prev && docs.some((d) => d.id === prev) ? prev : ""));

      if (fromVaultFileId && !fromDocId) {
        const vFiles: any[] = vfJson.files ?? [];
        const matchedVf = vFiles.find((f) => f.id === fromVaultFileId);
        if (matchedVf) {
          const ex = matchedVf.ocrExtractedJson ?? matchedVf.ocrExtracted ?? {};
          const supName = ex.supplierName?.value || ex.supplierNif?.value || matchedVf.filename;
          const invNum = ex.invoiceNumber?.value || "";
          const issueDt = ex.issueDate?.value || "";
          const totalM = Number(ex.totalMinor?.value ?? 0);
          const vatM = Number(ex.vatMinor?.value ?? 0);
          const baseM =
            ex.baseMinor?.value != null ? Number(ex.baseMinor.value) : Math.max(0, totalM - vatM);

          if (/^\d{4}-\d{2}-\d{2}$/.test(issueDt)) {
            setFDate(issueDt);
          }
          setFDesc(`${invNum ? `${invNum} — ` : ""}${supName}`);
          const findByPriority = (codes: string[]) => {
            for (const c of codes) {
              const exAcc = accs.find((a) => a.code === c);
              if (exAcc) return exAcc.id;
            }
            for (const c of codes) {
              const pAcc = accs.find((a) => a.code.startsWith(`${c}.`));
              if (pAcc) return pAcc.id;
            }
            return "";
          };
          const expAccId = findByPriority(["75.2.19", "75.2", "71.1"]) || accs[0]?.id || "";
          const vatAccId = findByPriority(["34.5.2.3", "34.5.2.2", "34.5.2.1", "34.5.1.3"]);
          const supAccId = findByPriority(["32.1.2.1", "32.1.2", "32.1.1", "32.1"]) || accs[1]?.id || "";

          const draftLines: DraftLine[] = [];
          if (vatM > 0 && vatAccId && baseM > 0) {
            draftLines.push({
              accountId: expAccId,
              description: `${supName}${invNum ? ` (${invNum})` : ""}`,
              debitText: minorToInputString(baseM),
              creditText: "",
            });
            draftLines.push({
              accountId: vatAccId,
              description: `IVA dedutível${ex.vatRatePct?.value != null ? ` ${ex.vatRatePct.value}%` : ""} ${invNum}`,
              debitText: minorToInputString(vatM),
              creditText: "",
            });
            draftLines.push({
              accountId: supAccId,
              description: `${supName} ${invNum}`.trim(),
              debitText: "",
              creditText: minorToInputString(baseM + vatM),
            });
          } else if (totalM > 0) {
            draftLines.push({
              accountId: expAccId,
              description: `${supName}${invNum ? ` (${invNum})` : ""}`,
              debitText: minorToInputString(totalM),
              creditText: "",
            });
            draftLines.push({
              accountId: supAccId,
              description: `${supName} ${invNum}`.trim(),
              debitText: "",
              creditText: minorToInputString(totalM),
            });
          }
          if (draftLines.length >= 2) {
            setLines(draftLines);
          }
        }
      } else if (fromDocId) {
        const matched = docs.find((d) => d.id === fromDocId);
        if (matched) {
          setFDocId(matched.id);
          setFDate(matched.docDate);
          setFDesc(`${matched.docType} ${matched.docNumber} — ${matched.description}`);
          const amountStr = minorToInputString(matched.amountMinor);
          setLines([
            {
              accountId: accs.find((a) => a.code === "75.2.19")?.id ?? accs[0]?.id ?? "",
              description: matched.description,
              debitText: amountStr,
              creditText: "",
            },
            {
              accountId: accs.find((a) => a.code === "32.1.2.1")?.id ?? accs[1]?.id ?? "",
              description: `${matched.docType} ${matched.docNumber}`,
              debitText: "",
              creditText: amountStr,
            },
          ]);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [fCompanyId, fromDocId, fromVaultFileId]);

  const companyPeriods = periods.filter((p) => p.companyId === fCompanyId);
  const selectedPeriod = companyPeriods.find((p) => p.id === fPeriodId) ?? null;

  // Cálculo em tempo real com aritmética inteira exata (cêntimos!)
  const liveCalc = useMemo(() => {
    let debit = 0;
    let credit = 0;
    let parseErr: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      try {
        const d = parseMoneyToMinor(lines[i].debitText);
        const c = parseMoneyToMinor(lines[i].creditText);
        if (d > 0 && c > 0) {
          parseErr = `Linha ${i + 1}: preencha apenas Débito OU Crédito.`;
        }
        debit += d;
        credit += c;
      } catch (e) {
        parseErr = `Linha ${i + 1}: ${e instanceof Error ? e.message : "valor inválido"}`;
      }
    }
    const diff = debit - credit;
    return {
      debit,
      credit,
      diff,
      isBalanced: !parseErr && debit > 0 && diff === 0,
      parseErr,
    };
  }, [lines]);

  function applyTemplate(tplId: string) {
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setFJournalId(tpl.journalId);
    if (!fDesc.trim()) setFDesc(tpl.name);
    setLines(
      tpl.linesJson.map((l) => ({
        accountId: l.accountId,
        description: l.description,
        debitText: l.side === "DEBIT" ? "" : "",
        creditText: "",
      }))
    );
  }

  async function handleSaveEntry(e: React.FormEvent, alsoSubmit: boolean) {
    e.preventDefault();
    setFormError(null);
    if (liveCalc.parseErr) {
      setFormError(liveCalc.parseErr);
      return;
    }

    const parsedLines = lines.map((l) => ({
      accountId: l.accountId,
      description: l.description.trim() || fDesc.trim(),
      sourceDocumentId: fDocId || null,
      lineDate: fDate,
      debitMinor: parseMoneyToMinor(l.debitText),
      creditMinor: parseMoneyToMinor(l.creditText),
    }));

    setSubmitting(true);
    try {
      const res = await fetch("/api/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: fCompanyId,
          periodId: fPeriodId,
          journalId: fJournalId,
          entryDate: fDate,
          description: fDesc,
          sourceDocumentId: fDocId || null,
          counterpartyId: fCounterpartyId || null,
          lines: parsedLines,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error ?? "Não foi possível gravar o lançamento.");
        return;
      }

      if (alsoSubmit && data.entry?.id) {
        const subRes = await fetch(`/api/entries/${data.entry.id}/submit`, { method: "POST" });
        if (!subRes.ok) {
          const subErr = await subRes.json();
          setFormError(subErr.error ?? "Rascunho criado, mas falhou a submissão para revisão.");
          await loadList();
          return;
        }
      }

      router.push(`/lancamentos/${data.entry.id}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Lançamentos contabilísticos
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Partidas dobradas com validação de equilíbrio no servidor, bloqueio de períodos fechados
            e correcção apenas por estorno rastreável.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start shrink-0">
          <button
            type="button"
            onClick={() => setShowComposer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer whitespace-nowrap shrink-0"
          >
            {showComposer ? <X className="h-4 w-4 shrink-0" /> : <Plus className="h-4 w-4 text-[#16B89A] shrink-0" />}
            <span>{showComposer ? "Fechar compositor" : "Novo lançamento"}</span>
          </button>
        </div>
      </div>

      {/* COMPOSITOR UNIFICADO DE LANÇAMENTOS (Abas: Completo / Rápido) */}
      {showComposer ? (
        <div className="rounded-2xl border border-[#DADCE0] bg-white">
          <div className="rounded-t-2xl px-4 sm:px-5 py-3 bg-[#F8F9FA] border-b border-[#E8EAED] flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-full bg-[#E8EAED]/80 p-1" role="tablist" aria-label="Modo de lançamento">
              <button
                type="button"
                role="tab"
                aria-selected={composerMode === "complete"}
                onClick={() => setComposerMode("complete")}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  composerMode === "complete"
                    ? "bg-white text-[#1967D2] shadow-xs"
                    : "text-[#5F6368] hover:text-[#202124]"
                }`}
              >
                Completo (Formulário)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={composerMode === "fast"}
                onClick={() => setComposerMode("fast")}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  composerMode === "fast"
                    ? "bg-white text-[#1967D2] shadow-xs"
                    : "text-[#5F6368] hover:text-[#202124]"
                }`}
              >
                Rápido (Split IVA + Excel)
              </button>
            </div>
            <span className="text-[11px] text-[#5F6368]">
              {composerMode === "fast"
                ? "Ideal para facturas rápidas com divisão automática de IVA (34.5.2.3) ou colagem do Excel."
                : "Suporta documento de origem, terceiro (SAF-T), modelos reutilizáveis e submissão para revisão."}
            </span>
          </div>

          {composerMode === "fast" ? (
            <div className="p-4 sm:p-5">
              {fCompanyId && fPeriodId && fJournalId ? (
                <FastEntryGrid
                  companyId={fCompanyId}
                  periodId={fPeriodId}
                  journalId={fJournalId}
                  entryDate={fDate}
                  accounts={accounts}
                  onCreated={loadList}
                />
              ) : (
                <p className="text-xs text-[#5F6368]">
                  Seleccione uma empresa com período aberto para utilizar a Grelha Rápida.
                </p>
              )}
            </div>
          ) : (
            <form
              onSubmit={(e) => handleSaveEntry(e, false)}
              className="p-4 sm:p-5 space-y-5"
            >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECE8DF] pb-3">
            <div>
              <h2 className="text-base font-semibold text-[#17243A]">
                Preparar lançamento em partidas dobradas
              </h2>
              <p className="text-xs text-[#5A6578]">
                Revise sempre contas e valores em AOA/Kz antes de confirmar.
              </p>
            </div>
            {templates.length > 0 ? (
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
                <select
                  aria-label="Aplicar modelo de lançamento"
                  defaultValue=""
                  onChange={(e) => applyTemplate(e.target.value)}
                  className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium"
                >
                  <option value="">Usar modelo reutilizável...</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Empresa</label>
              <select
                required
                value={fCompanyId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setFCompanyId(cid);
                  setFCounterpartyId("");
                  const openP = pickDefaultPeriod(periods, cid);
                  setFPeriodId(openP?.id ?? "");
                  if (openP) setFDate(openP.startDate);
                }}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Período</label>
              <select
                required
                value={fPeriodId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setFPeriodId(pid);
                  const p = companyPeriods.find((x) => x.id === pid);
                  if (p) setFDate(p.startDate);
                }}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                <option value="">Seleccione...</option>
                {companyPeriods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.status === "CLOSED" ? "— FECHADO" : "(Aberto)"}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Diário</label>
              <select
                required
                value={fJournalId}
                onChange={(e) => setFJournalId(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                {journals.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.code} — {j.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Data do lançamento</label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          {selectedPeriod?.status === "CLOSED" ? (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex items-center gap-2"
            >
              <Lock className="h-4 w-4 shrink-0" />
              <span>
                O período <strong>{selectedPeriod.name}</strong> está fechado. O servidor impedirá
                gravação até reabertura autorizada no detalhe da empresa.
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold mb-1">Descrição do lançamento</label>
              <input
                required
                value={fDesc}
                onChange={(e) => setFDesc(e.target.value)}
                placeholder="Ex.: Pagamento de energia e comunicações — Novembro 2026"
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Documento de origem (opcional)</label>
              <select
                value={fDocId}
                onChange={(e) => setFDocId(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                <option value="">Sem documento associado</option>
                {companyDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.docType} {d.docNumber} ({formatKz(d.amountMinor)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Cliente / Fornecedor (SAF-T)</label>
              <select
                value={fCounterpartyId}
                onChange={(e) => setFCounterpartyId(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] bg-white px-3 py-2 text-sm"
              >
                <option value="">Sem terceiro associado</option>
                {counterparties.map((cp) => (
                  <option key={cp.id} value={cp.id}>
                    {cp.code} — {cp.name} ({cp.nif})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Linhas de débito e crédito */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#5A6578]">
                Linhas do lançamento (AOA / Kz)
              </span>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { accountId: "", description: "", debitText: "", creditText: "" },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E8A73] hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar linha
              </button>
            </div>

            {/* Cartões mobile para linhas de lançamento (sem scroll horizontal!) */}
            <div className="md:hidden space-y-3">
              {lines.map((line, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-[#E8EAED] bg-[#F8F9FA]/70 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#5F6368]">Linha {idx + 1}</span>
                    {lines.length > 2 ? (
                      <button
                        type="button"
                        aria-label={`Remover linha ${idx + 1}`}
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#5F6368] hover:text-rose-700 cursor-pointer p-1"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                  <AccountCombobox
                    accounts={accounts}
                    value={line.accountId}
                    companyId={fCompanyId}
                    ariaLabel={`Conta da linha ${idx + 1}`}
                    onChange={(val) => {
                      setLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, accountId: val } : l))
                      );
                    }}
                  />
                  <input
                    required
                    aria-label={`Descrição da linha ${idx + 1}`}
                    value={line.description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, description: val } : l))
                      );
                    }}
                    placeholder="Descrição do movimento"
                    className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#5F6368] mb-1">Débito (Kz)</label>
                      <input
                        inputMode="decimal"
                        aria-label={`Débito linha ${idx + 1}`}
                        value={line.debitText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, debitText: val, creditText: val ? "" : l.creditText }
                                : l
                            )
                          );
                        }}
                        placeholder="0,00"
                        className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm text-right tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#5F6368] mb-1">Crédito (Kz)</label>
                      <input
                        inputMode="decimal"
                        aria-label={`Crédito linha ${idx + 1}`}
                        value={line.creditText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, creditText: val, debitText: val ? "" : l.debitText }
                                : l
                            )
                          );
                        }}
                        placeholder="0,00"
                        className="w-full min-h-[42px] rounded-xl border border-[#DADCE0] bg-white px-3 py-2 text-sm text-right tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Tabela desktop para linhas de lançamento */}
            <div className="hidden md:block overflow-x-auto border border-[#E5E1D7] rounded-lg">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF8F2] text-xs text-[#5A6578] border-b border-[#E5E1D7]">
                  <tr>
                    <th className="px-3 py-2 text-left">Conta</th>
                    <th className="px-3 py-2 text-left">Descrição da linha</th>
                    <th className="px-3 py-2 text-right w-36">Débito (Kz)</th>
                    <th className="px-3 py-2 text-right w-36">Crédito (Kz)</th>
                    <th className="px-2 py-2 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF]">
                  {lines.map((line, idx) => (
                    <tr key={idx}>
                      <td className="px-2.5 py-2 min-w-[290px]">
                        <AccountCombobox
                          accounts={accounts}
                          value={line.accountId}
                          companyId={fCompanyId}
                          ariaLabel={`Conta da linha ${idx + 1}`}
                          onChange={(val) => {
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, accountId: val } : l))
                            );
                          }}
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          required
                          aria-label={`Descrição da linha ${idx + 1}`}
                          value={line.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, description: val } : l))
                            );
                          }}
                          placeholder="Detalhe do movimento"
                          className="w-full min-w-[180px] rounded border border-[#D8D3C8] px-2.5 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          aria-label={`Débito linha ${idx + 1}`}
                          value={line.debitText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? { ...l, debitText: val, creditText: val ? "" : l.creditText }
                                  : l
                              )
                            );
                          }}
                          placeholder="0,00"
                          className="w-full rounded border border-[#D8D3C8] px-2.5 py-1.5 text-xs text-right font-mono tabular-nums"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          aria-label={`Crédito linha ${idx + 1}`}
                          value={line.creditText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? { ...l, creditText: val, debitText: val ? "" : l.debitText }
                                  : l
                              )
                            );
                          }}
                          placeholder="0,00"
                          className="w-full rounded border border-[#D8D3C8] px-2.5 py-1.5 text-xs text-right font-mono tabular-nums"
                        />
                      </td>
                      <td className="px-2 py-2 text-center">
                        {lines.length > 2 ? (
                          <button
                            type="button"
                            aria-label={`Remover linha ${idx + 1}`}
                            onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-[#8A94A6] hover:text-rose-700 cursor-pointer p-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Barra de equilíbrio em tempo real */}
            <div
              className={`rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                liveCalc.isBalanced
                  ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                  : "border-amber-200 bg-amber-50 text-amber-950"
              }`}
            >
              <div className="flex flex-wrap items-center gap-4 tabular-nums">
                <span>
                  Débito: <strong>{formatKz(liveCalc.debit)}</strong>
                </span>
                <span>
                  Crédito: <strong>{formatKz(liveCalc.credit)}</strong>
                </span>
                <span>
                  Diferença: <strong>{formatKz(Math.abs(liveCalc.diff))}</strong>
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {liveCalc.isBalanced ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-[#0E8A73]" />
                    Equilibrado — pronto a gravar
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-700" />
                    {liveCalc.parseErr ??
                      (liveCalc.debit === 0 && liveCalc.credit === 0
                        ? "Introduza valores positivos e equilibrados (> 0,00 Kz)"
                        : "Ajuste débitos e créditos até a diferença ser 0,00 Kz")}
                  </>
                )}
              </span>
            </div>
          </div>

          {formError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
              {formError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            >
              {submitting ? "A guardar..." : "Guardar rascunho"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={(e) => handleSaveEntry(e, true)}
              className="rounded-full bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:opacity-100 px-4 py-2 text-sm font-semibold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              Guardar e submeter para revisão
            </button>
          </div>
        </form>
          )}
        </div>
      ) : null}

      {/* LANÇAMENTOS RECORRENTES, ACRÉSCIMOS E DIFERIMENTOS */}
      {fCompanyId && fPeriodId && fJournalId ? (
        <RecurringEntriesPanel
          companyId={fCompanyId}
          periodId={fPeriodId}
          journalId={fJournalId}
          accounts={accounts}
          onExecuted={loadList}
        />
      ) : null}

      {/* Filtros da lista */}
      <div className="flex flex-wrap gap-3">
        <select
          aria-label="Filtrar lançamentos por empresa"
          value={companyFilter}
          onChange={(e) => setCompanyFilter(e.target.value)}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="">Todas as empresas</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar lançamentos por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">Todos os estados</option>
          <option value="DRAFT">Rascunho</option>
          <option value="SUBMITTED">Para revisão</option>
          <option value="POSTED">Publicados</option>
          <option value="REVERSED">Estornados</option>
        </select>
      </div>

      {/* Tabela de lançamentos */}
      {loadError ? <LoadErrorBanner message={loadError} onRetry={loadList} /> : null}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-[#5A6578]">A carregar lançamentos...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <BookOpen className="h-8 w-8 text-[#94A3B8] mx-auto" />
            <p className="text-sm font-medium text-[#17243A]">Nenhum lançamento encontrado.</p>
          </div>
        ) : (
          <>
            {/* Cartões mobile para lançamentos */}
            <div className="md:hidden divide-y divide-[#F1F3F4]">
              {entries.map((e) => (
                <Link
                  key={e.id}
                  href={`/lancamentos/${e.id}`}
                  className="block p-4 hover:bg-[#F8F9FA] transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs text-[#5F6368]">
                        #{e.entryNumber} · {e.journalCode}
                      </span>
                      <p className="font-medium text-sm text-[#202124] line-clamp-2 mt-0.5">
                        {sanitizeEntryDescriptionForDisplay(e.description)}
                      </p>
                    </div>
                    <StatusBadge status={e.status} />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#5F6368] truncate">
                      {e.companyName} · {formatDateAO(e.entryDate)}
                    </span>
                    <span className="font-medium tabular-nums text-[#202124] shrink-0">
                      {formatKz(e.totalDebitMinor)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>

            {/* Tabela desktop */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
                  <tr>
                    <th className="px-5 py-3">N.º</th>
                    <th className="px-4 py-3">Data / Período</th>
                    <th className="px-4 py-3">Empresa & Descrição</th>
                    <th className="px-4 py-3">Diário</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Total (AOA)</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-5 py-3 text-right">Detalhe</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE8DF]">
                  {entries.map((e) => (
                    <tr key={e.id} className="hover:bg-[#FAF8F2]/60">
                      <td className="px-5 py-3 font-mono font-semibold text-xs whitespace-nowrap">#{e.entryNumber}</td>
                      <td className="px-4 py-3 text-xs text-[#4A576B] whitespace-nowrap">
                        <div className="font-medium text-[#17243A]">{formatDateAO(e.entryDate)}</div>
                        <div>{e.periodName}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          href={`/lancamentos/${e.id}`}
                          className="font-semibold text-[#17243A] hover:text-[#0E8A73]"
                        >
                          {sanitizeEntryDescriptionForDisplay(e.description)}
                        </Link>
                        <div className="text-xs text-[#5A6578]">{e.companyName}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-[#4A576B]">{e.journalCode}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatKz(e.totalDebitMinor)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={e.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Link
                          href={`/lancamentos/${e.id}`}
                          className="text-xs font-semibold text-[#17243A] hover:text-[#0E8A73]"
                        >
                          Abrir →
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function LancamentosPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar lançamentos...</div>}>
      <LancamentosInner />
    </Suspense>
  );
}
