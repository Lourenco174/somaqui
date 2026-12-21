"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Download,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Upload,
} from "lucide-react";
import { FilePicker } from "@/components/file-picker";
import { StatusBadge } from "@/components/status-badge";
import { isPgcPlaceholderAccount } from "@/lib/angola-tax";
import { formatDateTimeAO } from "@/lib/format";

export interface ChartAccountItem {
  id: string;
  code: string;
  name: string;
  classCode: string;
  level: number;
  parentCode: string | null;
  type: string;
  normalBalance: string;
  isOfficial: boolean;
  postingPolicy: string;
  postingPolicyValidated: boolean;
  sourceReference: string;
  isActive: boolean;
  validationStatus: string;
  notes: string;
}

export interface ChartMetaPayload {
  sectorRegime: string;
  chartVersion: {
    id: string;
    code: string;
    name: string;
    sourceDiploma: string;
    sourceUrl: string;
    sourceChecksum: string;
    consultedAt: string;
    effectiveDate: string;
    validationStatus: string;
    includesClass9: boolean;
  } | null;
}

export interface ImportBatchItem {
  id: string;
  fileName: string;
  conflictMode: string;
  status: string;
  summaryJson: { created?: number; updated?: number; skipped?: number } | null;
  createdAt: string;
  rolledBackAt: string | null;
}

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  ASSET: "Activo",
  LIABILITY: "Passivo",
  EQUITY: "Capital Próprio",
  REVENUE: "Proveito",
  EXPENSE: "Custo / Despesa",
  RESULT: "Resultado",
  MIXED: "Mista (Act./Pass.)",
};

const PGC_CLASS_LABELS: Record<string, string> = {
  "1": "Classe 1 — Meios Fixos e Investimentos",
  "2": "Classe 2 — Existências",
  "3": "Classe 3 — Terceiros",
  "4": "Classe 4 — Meios Monetários",
  "5": "Classe 5 — Capital e Reservas",
  "6": "Classe 6 — Proveitos por Natureza",
  "7": "Classe 7 — Custos por Natureza",
  "8": "Classe 8 — Resultados",
};

const LEGACY_CODES = new Set([
  "1100",
  "1200",
  "1300",
  "1400",
  "2100",
  "2200",
  "2300",
  "3100",
  "3200",
  "4100",
  "4200",
  "5100",
  "5200",
  "5300",
]);

export function CompanyChartTab({
  companyId,
  accounts,
  chartMeta,
  importBatches,
  canManage,
  runAction,
  onRefresh,
  setMsg,
}: {
  companyId: string;
  accounts: ChartAccountItem[];
  chartMeta?: ChartMetaPayload | null;
  importBatches?: ImportBatchItem[];
  canManage: boolean;
  runAction: (fn: () => Promise<Response>, okText: string) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  setMsg: (m: { type: "ok" | "err"; text: string } | null) => void;
}) {
  // Filters
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState<string>("ALL");
  const [visibleLimit, setVisibleLimit] = useState(120);

  // Add extension form
  const [accCode, setAccCode] = useState("");
  const [accName, setAccName] = useState("");
  const [accParent, setAccParent] = useState("");
  const [accType, setAccType] = useState("EXPENSE");
  const [accNormal, setAccNormal] = useState("DEBIT");

  // Import state
  const [showImport, setShowImport] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [conflictMode, setConflictMode] = useState<"skip" | "update_non_official" | "fail">("skip");
  const [importPreview, setImportPreview] = useState<any>(null);
  const [importBusy, setImportBusy] = useState(false);

  // Legacy migration state
  const [migrationPreview, setMigrationPreview] = useState<any>(null);
  const [confirmRenameInUse, setConfirmRenameInUse] = useState(false);
  const [migrationBusy, setMigrationBusy] = useState(false);

  // Rename placeholder / non-official account state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState("");

  const hasLegacyCodes = useMemo(
    () => accounts.some((a) => LEGACY_CODES.has(a.code)),
    [accounts]
  );

  const showMigrationCard =
    canManage &&
    chartMeta?.sectorRegime !== "OTHER_CUSTOM" &&
    (!chartMeta?.chartVersion || hasLegacyCodes);

  const stats = useMemo(() => {
    const official = accounts.filter((a) => a.isOfficial).length;
    const active = accounts.filter((a) => a.isActive).length;
    return {
      total: accounts.length,
      official,
      extensions: accounts.length - official,
      active,
    };
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (classFilter === "EXT" && a.isOfficial) return false;
      if (classFilter !== "ALL" && classFilter !== "EXT" && a.classCode !== classFilter) {
        return false;
      }
      if (!q) return true;
      return a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q);
    });
  }, [accounts, search, classFilter]);

  const displayedAccounts = filteredAccounts.slice(0, visibleLimit);

  async function handleMigration(mode: "preview" | "apply") {
    setMigrationBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/companies/${companyId}/chart/migrate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          confirmRenameInUse: mode === "apply" ? confirmRenameInUse : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro na migração do plano de contas." });
        return;
      }
      if (mode === "preview") {
        setMigrationPreview(json.preview);
      } else {
        setMigrationPreview(null);
        setConfirmRenameInUse(false);
        setMsg({
          type: "ok",
          text: `Migração aplicada: ${json.result.addedOfficialAccounts} conta(s) PGC adicionada(s) e ${json.result.remappedLinesCount} linha(s) de lançamento preservada(s).`,
        });
        await onRefresh();
      }
    } finally {
      setMigrationBusy(false);
    }
  }

  async function handleImport(mode: "preview" | "apply") {
    if (!importFile) {
      setMsg({ type: "err", text: "Seleccione um ficheiro .csv ou .xlsx primeiro." });
      return;
    }
    setImportBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.set("companyId", companyId);
      fd.set("mode", mode);
      fd.set("conflictMode", conflictMode);
      fd.set("file", importFile);

      const res = await fetch("/api/accounts/import", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error ?? "Erro ao processar importação." });
        return;
      }
      if (mode === "preview") {
        setImportPreview(json.preview);
      } else {
        setImportPreview(null);
        setImportFile(null);
        setMsg({
          type: "ok",
          text: `Importação concluída: ${json.preview.toCreateCount} criada(s), ${json.preview.toUpdateCount} actualizada(s), ${json.preview.skippedCount} ignorada(s).`,
        });
        await onRefresh();
      }
    } finally {
      setImportBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Banner de proveniência e versão do PGC */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#17243A]">
                {chartMeta?.chartVersion
                  ? chartMeta.chartVersion.name
                  : chartMeta?.sectorRegime === "OTHER_CUSTOM"
                  ? "Plano de Contas Sectorial / Próprio (sem PGC comercial)"
                  : "Plano de Contas Sem Versão Oficial PGC"}
              </h2>
              {chartMeta?.chartVersion ? (
                <>
                  <span className="font-mono text-[11px] rounded bg-[#FAF8F2] border border-[#E5E1D7] px-2 py-0.5 text-[#17243A]">
                    {chartMeta.chartVersion.code}
                  </span>
                  <StatusBadge status="VALIDATED" />
                </>
              ) : null}
            </div>
            {chartMeta?.chartVersion ? (
              <p className="text-xs text-[#5A6578]">
                Fonte: <strong>{chartMeta.chartVersion.sourceDiploma}</strong> · Consulta:{" "}
                {chartMeta.chartVersion.consultedAt} · SHA-256:{" "}
                <code className="font-mono text-[11px]">
                  {chartMeta.chartVersion.sourceChecksum.slice(0, 12)}…
                </code>{" "}
                · Classe 9 analítica:{" "}
                {chartMeta.chartVersion.includesClass9 ? "Incluída" : "Excluída por omissão"}
              </p>
            ) : (
              <p className="text-xs text-[#5A6578]">
                Regime: <strong>{chartMeta?.sectorRegime ?? "COMMERCIAL_PGC"}</strong>. Associe o
                PGC oficial (Decreto n.º 82/01) ou importe um plano próprio.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/accounts/export?companyId=${companyId}&format=pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-semibold text-[#202124]"
            >
              <Printer className="h-3.5 w-3.5 text-[#1A73E8]" aria-hidden="true" /> PDF
            </a>
            <a
              href={`/api/accounts/export?companyId=${companyId}&format=xlsx`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DADCE0] bg-white hover:bg-[#F8F9FA] px-3 py-1.5 text-xs font-semibold text-[#202124]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#188038]" aria-hidden="true" /> Excel (.xlsx)
            </a>
            <a
              href={`/api/accounts/export?companyId=${companyId}&format=csv`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3 py-1.5 text-xs font-semibold text-[#17243A]"
            >
              <Download className="h-3.5 w-3.5 text-[#0E8A73]" /> Exportar CSV
            </a>
            <a
              href={`/api/accounts/export?companyId=${companyId}&format=json`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E1D7] bg-white hover:bg-[#FAF8F2] px-3 py-1.5 text-xs font-semibold text-[#17243A]"
            >
              <Download className="h-3.5 w-3.5 text-[#5A6578]" /> JSON
            </a>
            {canManage ? (
              <button
                type="button"
                onClick={() => setShowImport((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-[#16B89A]" />
                {showImport ? "Fechar importação" : "Importar CSV/XLSX"}
              </button>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#ECE8DF] text-xs">
          <div className="rounded-lg bg-[#FAF8F2] px-3 py-2">
            <div className="text-[#5A6578]">Total de contas</div>
            <div className="text-base font-semibold text-[#17243A]">{stats.total}</div>
          </div>
          <div className="rounded-lg bg-[#FAF8F2] px-3 py-2">
            <div className="text-[#5A6578]">Oficiais PGC</div>
            <div className="text-base font-semibold text-[#17243A]">{stats.official}</div>
          </div>
          <div className="rounded-lg bg-[#FAF8F2] px-3 py-2">
            <div className="text-[#5A6578]">Extensões internas</div>
            <div className="text-base font-semibold text-[#17243A]">{stats.extensions}</div>
          </div>
          <div className="rounded-lg bg-[#FAF8F2] px-3 py-2">
            <div className="text-[#5A6578]">Contas activas</div>
            <div className="text-base font-semibold text-[#17243A]">{stats.active}</div>
          </div>
        </div>
      </div>

      {/* Migração explícita de plano legado para PGC oficial */}
      {showMigrationCard ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-amber-950">
                Migração assistida para o PGC Angolano oficial (Decreto n.º 82/01)
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                {hasLegacyCodes
                  ? "Foram detectados códigos legados (ex.: 4100 em Classe 4). Pré-visualize o mapa de conversão antes de aplicar."
                  : "Esta empresa ainda não tem a versão oficial PGC-AO-82-01-IVA-2019 associada."}
              </p>
            </div>
            <button
              type="button"
              disabled={migrationBusy}
              onClick={() => handleMigration("preview")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] px-3.5 py-2 text-xs font-semibold text-white cursor-pointer self-start"
            >
              <ArrowUpRight className="h-3.5 w-3.5 text-[#16B89A]" />
              {migrationBusy ? "A analisar..." : "Pré-visualizar migração PGC"}
            </button>
          </div>

          {migrationPreview ? (
            <div className="rounded-lg border border-amber-200 bg-white p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap gap-3 text-[#17243A]">
                <span>
                  Destino: <strong className="font-mono">{migrationPreview.targetVersionCode}</strong>
                </span>
                <span>
                  Contas PGC a adicionar: <strong>{migrationPreview.accountsToAddCount}</strong>
                </span>
                <span>
                  Códigos legados mapeados:{" "}
                  <strong>{migrationPreview.mappedLegacyAccounts.length}</strong>
                </span>
              </div>
              {migrationPreview.mappedLegacyAccounts.length > 0 ? (
                <div className="overflow-x-auto max-h-52 border border-[#ECE8DF] rounded">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F2] text-[11px] text-[#5A6578]">
                      <tr>
                        <th className="px-3 py-1.5">Código antigo</th>
                        <th className="px-3 py-1.5">Destino PGC</th>
                        <th className="px-3 py-1.5 text-right whitespace-nowrap">Linhas lanç.</th>
                        <th className="px-3 py-1.5">Justificação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECE8DF]">
                      {migrationPreview.mappedLegacyAccounts.map((m: any) => (
                        <tr key={m.oldAccountId}>
                          <td className="px-3 py-1.5 font-mono">
                            {m.oldCode} — {m.oldName}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-[#0E8A73] font-semibold">
                            {m.targetCode} — {m.targetName}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{m.entryLineCount}</td>
                          <td className="px-3 py-1.5 text-[#5A6578]">{m.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {migrationPreview.requiresExplicitConfirmationForUsedAccounts ? (
                <label className="flex items-start gap-2 text-amber-950 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmRenameInUse}
                    onChange={(e) => setConfirmRenameInUse(e.target.checked)}
                    className="mt-0.5 accent-[#17243A]"
                  />
                  <span>
                    Confirmo a re-associação auditada das linhas de lançamentos existentes para os
                    novos códigos oficiais do PGC (os montantes e saldos mantêm integridade total).
                  </span>
                </label>
              ) : null}

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={
                    migrationBusy ||
                    (migrationPreview.requiresExplicitConfirmationForUsedAccounts &&
                      !confirmRenameInUse)
                  }
                  onClick={() => handleMigration("apply")}
                  className="rounded-lg bg-[#0E8A73] hover:bg-[#0B715E] disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Aplicar migração auditada
                </button>
                <button
                  type="button"
                  onClick={() => setMigrationPreview(null)}
                  className="rounded-lg border border-[#E5E1D7] px-3 py-1.5 text-xs text-[#4A576B] cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Painel de importação CSV / XLSX de plano próprio */}
      {showImport && canManage ? (
        <div className="rounded-xl border border-[#16B89A]/50 bg-white p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-[#17243A]">
              Importar plano próprio ou extensões (CSV / XLSX)
            </h3>
            <p className="text-xs text-[#5A6578] mt-0.5">
              Versão activa antes de importar:{" "}
              <strong>{chartMeta?.chartVersion?.code ?? "Sem versão oficial"}</strong> (
              {chartMeta?.chartVersion?.sourceDiploma ?? "Plano personalizado"}). Contas oficiais
              PGC nunca são sobrescritas silenciosamente. Colunas suportadas:{" "}
              <code>codigo</code>, <code>designacao</code>, <code>tipo</code>, <code>saldo</code>,{" "}
              <code>conta_pai</code>, <code>movimentavel</code>, <code>notas</code>.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold mb-1">Ficheiro (.csv ou .xlsx)</label>
              <FilePicker
                accept=".csv,.xlsx,.txt"
                file={importFile}
                onChange={(f) => {
                  setImportFile(f);
                  setImportPreview(null);
                }}
                ariaLabel="Seleccionar ficheiro de plano de contas"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Resolução de conflitos</label>
              <select
                value={conflictMode}
                onChange={(e) => setConflictMode(e.target.value as any)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-xs bg-white"
              >
                <option value="skip">Ignorar códigos já existentes (recomendado)</option>
                <option value="update_non_official">
                  Actualizar apenas extensões internas (preserva oficiais PGC)
                </option>
                <option value="fail">Bloquear se houver qualquer conflito</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={importBusy || !importFile}
                onClick={() => handleImport("preview")}
                className="rounded-lg bg-[#17243A] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {importBusy ? "A validar..." : "Pré-visualizar"}
              </button>
              {importPreview && importPreview.errorCount === 0 ? (
                <button
                  type="button"
                  disabled={importBusy}
                  onClick={() => handleImport("apply")}
                  className="rounded-lg bg-[#0E8A73] hover:bg-[#0B715E] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Aplicar lote
                </button>
              ) : null}
            </div>
          </div>

          {importPreview ? (
            <div className="rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] p-3 text-xs space-y-2">
              <div className="flex flex-wrap gap-4 font-medium text-[#17243A]">
                <span>Linhas válidas: {importPreview.totalRows}</span>
                <span className="text-emerald-800">A criar: {importPreview.toCreateCount}</span>
                <span className="text-sky-800">A actualizar: {importPreview.toUpdateCount}</span>
                <span className="text-[#5A6578]">Ignoradas: {importPreview.skippedCount}</span>
                <span className={importPreview.errorCount > 0 ? "text-rose-700 font-semibold" : ""}>
                  Erros: {importPreview.errorCount}
                </span>
              </div>
              {importPreview.errors?.length > 0 ? (
                <ul className="list-disc pl-5 text-rose-800 space-y-0.5">
                  {importPreview.errors.slice(0, 8).map((err: any, i: number) => (
                    <li key={i}>
                      Linha {err.rowNumber}: {err.message}
                    </li>
                  ))}
                </ul>
              ) : null}
              {importPreview.hierarchyWarnings?.length > 0 ? (
                <p className="text-amber-900">
                  Aviso hierárquico: {importPreview.hierarchyWarnings.length} conta(s) sem conta-pai
                  directa na empresa (ex.: {importPreview.hierarchyWarnings[0].code} → pai esperado{" "}
                  {importPreview.hierarchyWarnings[0].expectedParent}).
                </p>
              ) : null}
            </div>
          ) : null}

          {importBatches && importBatches.length > 0 ? (
            <div className="space-y-2 pt-2 border-t border-[#ECE8DF]">
              <h4 className="text-xs font-semibold text-[#17243A]">
                Lotes recentes (com opção de reversão)
              </h4>
              <ul className="divide-y divide-[#ECE8DF] text-xs">
                {importBatches.slice(0, 5).map((b) => (
                  <li key={b.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#17243A]">{b.fileName}</span> ·{" "}
                      <span className="text-[#5A6578]">{formatDateTimeAO(b.createdAt)}</span> ·{" "}
                      <span>
                        {b.summaryJson?.created ?? 0} criada(s), {b.summaryJson?.updated ?? 0}{" "}
                        actualizada(s)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={b.status} />
                      {b.status === "APPLIED" ? (
                        <button
                          type="button"
                          onClick={() =>
                            runAction(
                              () =>
                                fetch(`/api/accounts/import/${b.id}/rollback`, {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ companyId }),
                                }),
                              `Importação "${b.fileName}" revertida com sucesso.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" /> Reverter
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Formulário para adicionar subconta/extensão interna */}
      {canManage ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await runAction(
              () =>
                fetch("/api/accounts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    companyId,
                    code: accCode,
                    name: accName,
                    parentCode: accParent || undefined,
                    type: accType,
                    normalBalance: accNormal,
                    postingPolicy: "POSTABLE",
                  }),
                }),
              "Subconta/extensão adicionada ao plano de contas."
            );
            if (ok) {
              setAccCode("");
              setAccName("");
              setAccParent("");
            }
          }}
          className="rounded-xl border border-[#E5E1D7] bg-white p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-xs font-semibold mb-1">Código subconta</label>
            <input
              required
              value={accCode}
              onChange={(e) => setAccCode(e.target.value)}
              placeholder="Ex.: 43.1.101"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold mb-1">Designação (extensão interna)</label>
            <input
              required
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Ex.: Banco BAI — Conta Principal AOA"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Conta-pai (opc.)</label>
            <input
              value={accParent}
              onChange={(e) => setAccParent(e.target.value)}
              placeholder="Ex.: 43.1"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Natureza</label>
            <select
              value={accType}
              onChange={(e) => {
                const t = e.target.value;
                setAccType(t);
                setAccNormal(
                  t === "ASSET" || t === "EXPENSE"
                    ? "DEBIT"
                    : t === "RESULT" || t === "MIXED"
                    ? "MIXED"
                    : "CREDIT"
                );
              }}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            >
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#17243A] px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#16B89A]" /> Adicionar
          </button>
        </form>
      ) : null}

      {/* Pesquisa e filtro por classe */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="h-4 w-4 text-[#6D7A8E] absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleLimit(120);
            }}
            placeholder="Pesquisar conta por código (ex.: 43.1, 62.1, 34.5) ou designação..."
            className="w-full rounded-lg border border-[#E5E1D7] bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <select
          aria-label="Filtrar por classe PGC"
          value={classFilter}
          onChange={(e) => {
            setClassFilter(e.target.value);
            setVisibleLimit(120);
          }}
          className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">Todas as classes ({accounts.length})</option>
          {Object.entries(PGC_CLASS_LABELS).map(([cls, label]) => (
            <option key={cls} value={cls}>
              {label}
            </option>
          ))}
          <option value="EXT">Apenas extensões internas ({stats.extensions})</option>
        </select>
      </div>

      {/* Tabela hierárquica */}
      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-[#FAF8F2] text-xs uppercase text-[#5A6578] border-b border-[#ECE8DF]">
            <tr>
              <th className="px-4 py-3">Código</th>
              <th className="px-4 py-3">Conta</th>
              <th className="px-3 py-3">Origem</th>
              <th className="px-3 py-3">Movimentação</th>
              {canManage ? <th className="px-4 py-3 text-right">Acções</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#ECE8DF]">
            {displayedAccounts.map((a) => {
              const indentPx = Math.min(Math.max(a.level - 1, 0) * 14, 56);
              return (
                <tr
                  key={a.id}
                  className={`${!a.isActive ? "opacity-55" : ""} ${
                    a.level === 1 ? "bg-[#FAF8F2]/80 font-semibold" : ""
                  }`}
                >
                  <td className="px-4 py-2 font-mono font-semibold text-xs whitespace-nowrap">
                    {a.code}
                  </td>
                  <td className="px-4 py-2">
                    <div style={{ paddingLeft: `${indentPx}px` }}>
                      {renamingId === a.id ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const ok = await runAction(
                              () =>
                                fetch(`/api/accounts/${a.id}`, {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ name: renamingName }),
                                }),
                              `Designação da conta ${a.code} actualizada.`
                            );
                            if (ok) {
                              setRenamingId(null);
                              setRenamingName("");
                            }
                          }}
                          className="inline-flex items-center gap-1.5"
                        >
                          <input
                            required
                            minLength={2}
                            value={renamingName}
                            onChange={(e) => setRenamingName(e.target.value)}
                            className="rounded border border-[#16B89A] px-2 py-0.5 text-xs text-[#17243A] w-56"
                          />
                          <button
                            type="submit"
                            className="rounded bg-[#0E8A73] px-2 py-0.5 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="text-[11px] text-[#5A6578] cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </form>
                      ) : (
                        <>
                          <span className="text-[#17243A]">{a.name}</span>
                          <span className="ml-2 text-[11px] text-[#6D7A8E]">
                            {ACCOUNT_TYPE_LABELS[a.type] ?? a.type}
                          </span>
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-[11px] whitespace-nowrap">
                    {a.isOfficial ? (
                      <span className="rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-slate-700 font-medium">
                        PGC Oficial
                      </span>
                    ) : (
                      <span className="rounded bg-teal-50 border border-teal-200 px-2 py-0.5 text-teal-800 font-medium">
                        Extensão
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-[11px] whitespace-nowrap">
                    {a.postingPolicy === "AGGREGATION" ? (
                      <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 border bg-slate-100 border-slate-200 text-slate-800 font-medium">
                        {a.postingPolicyValidated ? <Lock className="h-3 w-3" /> : null}
                        Agregação{a.postingPolicyValidated ? " (bloqueada)" : ""}
                      </span>
                    ) : (
                      <span className="text-[#4A576B]">Movimentável</span>
                    )}
                  </td>
                  {canManage ? (
                    <td className="px-4 py-2 text-right space-x-2 whitespace-nowrap text-xs">
                      {!a.isOfficial || isPgcPlaceholderAccount(a.code, a.name) ? (
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(a.id);
                            setRenamingName(a.name);
                          }}
                          className="inline-flex items-center gap-1 text-[#0E8A73] hover:underline cursor-pointer"
                        >
                          <Pencil className="h-3 w-3" /> Renomear
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            () =>
                              fetch(`/api/accounts/${a.id}`, {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ isActive: !a.isActive }),
                              }),
                            a.isActive ? "Conta desactivada." : "Conta reactivada."
                          )
                        }
                        className="text-[#5A6578] hover:text-[#17243A] cursor-pointer"
                      >
                        {a.isActive ? "Desactivar" : "Activar"}
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {filteredAccounts.length > displayedAccounts.length ? (
          <div className="px-4 py-3 border-t border-[#ECE8DF] bg-[#FAF8F2] flex items-center justify-between text-xs text-[#5A6578]">
            <span>
              A mostrar {displayedAccounts.length} de {filteredAccounts.length} contas.
            </span>
            <button
              type="button"
              onClick={() => setVisibleLimit((v) => v + 200)}
              className="rounded-lg border border-[#D8D3C8] bg-white px-3 py-1.5 font-semibold text-[#17243A] hover:bg-[#FAF8F2] cursor-pointer"
            >
              Mostrar mais 200
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
