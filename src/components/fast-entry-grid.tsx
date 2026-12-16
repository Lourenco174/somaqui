"use client";

import React, { useEffect, useState } from "react";
import { Plus, Save, Sparkles, Trash2 } from "lucide-react";
import { AccountCombobox, type ComboboxAccount } from "./account-combobox";
import { formatKz } from "@/lib/money";

interface GridLine {
  accountId: string;
  description: string;
  debitKz: string;
  creditKz: string;
}

interface Props {
  companyId: string;
  periodId: string;
  journalId: string;
  entryDate: string;
  accounts: ComboboxAccount[];
  onCreated: () => void;
}

function parseKzToMinor(v: string): number {
  const n = Number(v.replace(/\s+/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

export function resolveAccountByPriority(
  accounts: ComboboxAccount[],
  prefixes: string[]
): string {
  const postable = accounts.filter(
    (a) => a.isActive !== false && a.postingPolicy !== "AGGREGATION"
  );
  // Respeita estritamente a ordem de prioridade de `prefixes` (correspondência exacta primeiro, depois subconta)
  for (const p of prefixes) {
    const exact = postable.find((a) => a.code === p);
    if (exact) return exact.id;
    const sub = postable.find((a) => a.code.startsWith(`${p}.`));
    if (sub) return sub.id;
  }
  return "";
}

export function FastEntryGrid({
  companyId,
  periodId,
  journalId,
  entryDate,
  accounts,
  onCreated,
}: Props) {
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<GridLine[]>([
    { accountId: "", description: "", debitKz: "", creditKz: "" },
    { accountId: "", description: "", debitKz: "", creditKz: "" },
  ]);
  const [quickTotalKz, setQuickTotalKz] = useState("");
  const [quickVatPct, setQuickVatPct] = useState("14");
  const [quickWithholding65, setQuickWithholding65] = useState(false);
  const [quickExpenseCode, setQuickExpenseCode] = useState("75.2.12");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const totalDebitMinor = lines.reduce((s, l) => s + parseKzToMinor(l.debitKz), 0);
  const totalCreditMinor = lines.reduce((s, l) => s + parseKzToMinor(l.creditKz), 0);
  const diffMinor = totalDebitMinor - totalCreditMinor;

  const findByPrefix = (prefixes: string[]) => resolveAccountByPriority(accounts, prefixes);

  function applyQuickVatSplit() {
    const grossMinor = parseKzToMinor(quickTotalKz);
    if (grossMinor <= 0) {
      setErr("Indique o valor total da factura (Kz) para gerar o split automático.");
      return;
    }
    const vatRate = Number(quickVatPct) / 100;
    const baseMinor = Math.round(grossMinor / (1 + vatRate));
    const vatMinor = grossMinor - baseMinor;
    const iiMinor = quickWithholding65 ? Math.round(baseMinor * 0.065) : 0;
    const payableMinor = grossMinor - iiMinor;

    const expId = findByPrefix([quickExpenseCode, "75.2.19", "75.2.12"]);
    // Regime Geral: lançar directamente em IVA Dedutível (34.5.2.3) para evitar saldo residual em 34.5.1
    const vatId = findByPrefix(["34.5.2.3", "34.5.2.2", "34.5.2.1", "34.5.2", "34.5.1.3"]);
    const supId = findByPrefix(["32.1.2.1", "32.1.2", "43.1.1"]);
    const iiId = findByPrefix(["34.1.4", "34.1.1", "34.1"]);

    const newLines: GridLine[] = [
      {
        accountId: expId,
        description: `Base tributável (${quickExpenseCode})`,
        debitKz: (baseMinor / 100).toFixed(2),
        creditKz: "",
      },
    ];
    if (vatMinor > 0 && vatId) {
      newLines.push({
        accountId: vatId,
        description: `IVA Dedutível (${quickVatPct}%)`,
        debitKz: (vatMinor / 100).toFixed(2),
        creditKz: "",
      });
    }
    if (iiMinor > 0 && iiId) {
      newLines.push({
        accountId: iiId,
        description: "Retenção II 6,5% a entregar à AGT",
        debitKz: "",
        creditKz: (iiMinor / 100).toFixed(2),
      });
    }
    newLines.push({
      accountId: supId,
      description: "Fornecedor / Pagamento líquido",
      debitKz: "",
      creditKz: (payableMinor / 100).toFixed(2),
    });

    setLines(newLines);
    if (!description) {
      setDescription(`Factura com split automático IVA ${quickVatPct}%${quickWithholding65 ? " + Retenção II 6,5%" : ""}`);
    }
    setErr(null);
    setMsg("Linhas equilibradas preenchidas automaticamente. Reveja as contas e pressione Ctrl+S para gravar.");
  }

  function handlePasteExcel(e: React.ClipboardEvent<HTMLDivElement>) {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\t")) return;
    e.preventDefault();
    const pastedRows = text
      .trim()
      .split(/\r?\n/)
      .map((r) => r.split("\t").map((c) => c.trim()))
      .filter((cols) => cols.length >= 3);
    if (pastedRows.length === 0) return;

    const mapped: GridLine[] = pastedRows.map((cols) => {
      const codeClean = cols[0].replace(/\s+/g, "");
      const matched = accounts.find(
        (a) =>
          a.postingPolicy !== "AGGREGATION" &&
          (a.code === codeClean || a.code.replace(/\./g, "") === codeClean.replace(/\./g, ""))
      );
      return {
        accountId: matched?.id ?? "",
        description: cols[1] ?? "",
        debitKz: cols[2] ?? "",
        creditKz: cols[3] ?? "",
      };
    });
    setLines(mapped);
    setMsg(`${mapped.length} linha(s) coladas do Excel.`);
  }

  async function handleSave() {
    if (!companyId || !periodId || !journalId) {
      setErr("Seleccione empresa, período e diário antes de gravar.");
      return;
    }
    const cleanLines = lines
      .map((l) => ({
        accountId: l.accountId,
        description: l.description.trim() || description.trim() || "Movimento contabilístico",
        debitMinor: parseKzToMinor(l.debitKz),
        creditMinor: parseKzToMinor(l.creditKz),
      }))
      .filter((l) => l.accountId && (l.debitMinor > 0 || l.creditMinor > 0));

    if (cleanLines.length < 2) {
      setErr("Preencha pelo menos 2 linhas com conta movimentável e valor positivo.");
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          periodId,
          journalId,
          entryDate,
          description: description.trim() || "Lançamento em grelha rápida",
          lines: cleanLines,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao gravar lançamento.");
      setMsg(`Rascunho n.º ${json.entry.entryNumber} gravado com sucesso!`);
      setDescription("");
      setLines([
        { accountId: "", description: "", debitKz: "", creditKz: "" },
        { accountId: "", description: "", debitKz: "", creditKz: "" },
      ]);
      onCreated();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setLines((prev) => [...prev, { accountId: "", description: "", debitKz: "", creditKz: "" }]);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, description, companyId, periodId, journalId, entryDate]);

  return (
    <div
      onPaste={handlePasteExcel}
      className="rounded-xl border border-[#16B89A]/40 bg-white p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#17243A] flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-[#16B89A]" aria-hidden="true" />
            Grelha Rápida Power-User (Excel + Split Automático IVA/Retenção)
          </h3>
          <p className="text-[11px] text-[#5A6578]">
            Atalhos: <code>=</code> equilibra automaticamente a linha · <code>Alt+N</code> nova linha ·{" "}
            <code>Ctrl+S</code> guardar rascunho · Cole blocos directo do Excel (Código ⇥ Descrição ⇥ Débito ⇥ Crédito).
          </p>
        </div>
      </div>

      {/* Barra Split Rápido IVA + Retenção 6,5% */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#FAF8F2] border border-[#ECE8DF] p-2.5 text-xs">
        <span className="font-semibold text-[#17243A]">Split rápido factura:</span>
        <input
          value={quickTotalKz}
          onChange={(e) => setQuickTotalKz(e.target.value)}
          placeholder="Total c/ IVA (ex.: 114000)"
          className="w-40 rounded border border-[#DCD6C8] bg-white px-2 py-1"
        />
        <select
          value={quickExpenseCode}
          onChange={(e) => setQuickExpenseCode(e.target.value)}
          className="rounded border border-[#DCD6C8] bg-white px-2 py-1"
        >
          <option value="75.2.12">75.2.12 — Electricidade</option>
          <option value="75.2.11">75.2.11 — Água</option>
          <option value="75.2.13">75.2.13 — Combustíveis</option>
          <option value="75.2.21">75.2.21 — Rendas e Alugueres</option>
          <option value="75.2.19">75.2.19 — Outros Serviços</option>
        </select>
        <select
          value={quickVatPct}
          onChange={(e) => setQuickVatPct(e.target.value)}
          className="rounded border border-[#DCD6C8] bg-white px-2 py-1"
        >
          <option value="14">IVA 14%</option>
          <option value="7">IVA 7%</option>
          <option value="5">IVA 5% (Lei 14/25)</option>
          <option value="1">IVA 1% (Cabinda)</option>
          <option value="0">IVA 0% (Isento)</option>
        </select>
        <label className="inline-flex items-center gap-1">
          <input
            type="checkbox"
            checked={quickWithholding65}
            onChange={(e) => setQuickWithholding65(e.target.checked)}
          />
          Retenção II 6,5%
        </label>
        <button
          type="button"
          onClick={applyQuickVatSplit}
          className="rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1 font-medium cursor-pointer transition-colors whitespace-nowrap"
        >
          Gerar linhas
        </button>
      </div>

      <input
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Descrição geral do lançamento (ex.: Factura ENDE Novembro 2026)"
        className="w-full rounded-lg border border-[#DCD6C8] px-3 py-2 text-xs text-[#202124] placeholder:text-slate-500"
      />

      <div className="space-y-1.5">
        <div className="hidden md:grid md:grid-cols-[minmax(250px,2.2fr)_minmax(170px,1.5fr)_132px_132px_32px] gap-2 px-1 text-[11px] font-medium text-slate-600">
          <span>Conta (PGCA)</span>
          <span>Histórico</span>
          <span className="text-right">Débito (=)</span>
          <span className="text-right">Crédito (=)</span>
          <span className="sr-only">Acções</span>
        </div>
        {lines.map((line, idx) => (
          <div
            key={idx}
            className="grid grid-cols-12 md:grid-cols-[minmax(250px,2.2fr)_minmax(170px,1.5fr)_132px_132px_32px] gap-2 items-center"
          >
            <div className="col-span-12 md:col-span-1 min-w-0">
              <AccountCombobox
                accounts={accounts}
                value={line.accountId}
                companyId={companyId}
                ariaLabel={`Conta da linha ${idx + 1}`}
                onChange={(id) =>
                  setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, accountId: id } : r)))
                }
              />
            </div>
            <div className="col-span-12 md:col-span-1 min-w-0">
              <input
                value={line.description}
                onChange={(e) =>
                  setLines((prev) =>
                    prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                  )
                }
                placeholder="Histórico da linha"
                className="w-full rounded-lg border border-[#DCD6C8] px-2.5 py-1.5 text-xs text-[#202124] placeholder:text-slate-500"
              />
            </div>
            <div className="col-span-5 md:col-span-1 min-w-0">
              <input
                value={line.debitKz}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "=" && diffMinor < 0) {
                    const fill = (Math.abs(diffMinor) / 100).toFixed(2);
                    setLines((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, debitKz: fill, creditKz: "" } : r))
                    );
                    return;
                  }
                  setLines((prev) =>
                    prev.map((r, i) =>
                      i === idx ? { ...r, debitKz: val, creditKz: val ? "" : r.creditKz } : r
                    )
                  );
                }}
                placeholder="Débito (=)"
                className="w-full rounded-lg border border-[#DCD6C8] px-2 py-1.5 text-xs text-right font-mono tabular-nums text-[#202124] placeholder:text-slate-500"
              />
            </div>
            <div className="col-span-5 md:col-span-1 min-w-0">
              <input
                value={line.creditKz}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "=" && diffMinor > 0) {
                    const fill = (diffMinor / 100).toFixed(2);
                    setLines((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, creditKz: fill, debitKz: "" } : r))
                    );
                    return;
                  }
                  setLines((prev) =>
                    prev.map((r, i) =>
                      i === idx ? { ...r, creditKz: val, debitKz: val ? "" : r.debitKz } : r
                    )
                  );
                }}
                placeholder="Crédito (=)"
                className="w-full rounded-lg border border-[#DCD6C8] px-2 py-1.5 text-xs text-right font-mono tabular-nums text-[#202124] placeholder:text-slate-500"
              />
            </div>
            <div className="col-span-2 md:col-span-1 flex justify-end">
              {lines.length > 2 ? (
                <button
                  type="button"
                  aria-label="Remover linha"
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-1 text-slate-600 hover:text-rose-700 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECE8DF] text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() =>
              setLines((prev) => [...prev, { accountId: "", description: "", debitKz: "", creditKz: "" }])
            }
            className="inline-flex items-center gap-1 rounded-lg border border-[#DCD6C8] px-2.5 py-1.5 hover:bg-[#FAF8F2] cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Linha (Alt+N)
          </button>
          <span className="font-mono text-[#5A6578]">
            D: <strong>{formatKz(totalDebitMinor)}</strong> · C:{" "}
            <strong>{formatKz(totalCreditMinor)}</strong> ·{" "}
            {totalDebitMinor === 0 && totalCreditMinor === 0 ? (
              <span>Introduza valores positivos (&gt; 0,00 Kz)</span>
            ) : diffMinor === 0 ? (
              <span className="text-emerald-700 font-semibold">Equilibrado</span>
            ) : (
              <span className="text-rose-700 font-semibold">
                Diferença: {formatKz(Math.abs(diffMinor))}
              </span>
            )}
          </span>
        </div>

        <button
          type="button"
          disabled={busy || totalDebitMinor <= 0 || diffMinor !== 0}
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] text-white px-4 py-1.5 font-medium cursor-pointer disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          Guardar Rascunho (Ctrl+S)
        </button>
      </div>

      {msg ? <p className="text-xs text-emerald-800">{msg}</p> : null}
      {err ? <p className="text-xs text-rose-700">{err}</p> : null}
    </div>
  );
}
