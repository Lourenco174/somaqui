"use client";

import React, { useEffect, useState } from "react";
import { Play, Plus, Repeat } from "lucide-react";
import { AccountCombobox, type ComboboxAccount } from "./account-combobox";
import { formatKz } from "@/lib/money";

interface Props {
  companyId: string;
  periodId: string;
  journalId: string;
  accounts: ComboboxAccount[];
  onExecuted: () => void;
}

export function RecurringEntriesPanel({
  companyId,
  periodId,
  journalId,
  accounts,
  onExecuted,
}: Props) {
  const [templates, setTemplates] = useState<any[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("RENDA");
  const [debitAccountId, setDebitAccountId] = useState("");
  const [creditAccountId, setCreditAccountId] = useState("");
  const [amountKz, setAmountKz] = useState("");
  const [dayOfMonth, setDayOfMonth] = useState("5");
  const [installments, setInstallments] = useState("12");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    if (!companyId) return;
    const res = await fetch(`/api/recurring?companyId=${companyId}`, { cache: "no-store" });
    if (res.ok) {
      const j = await res.json();
      setTemplates(j.templates ?? []);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const minor = Math.round((Number(amountKz.replace(",", ".")) || 0) * 100);
    if (!debitAccountId || !creditAccountId || minor <= 0) {
      setErr("Seleccione conta a débito, conta a crédito e valor positivo.");
      return;
    }
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/recurring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          journalId,
          name,
          category,
          frequency: "MONTHLY",
          dayOfMonth: Number(dayOfMonth),
          startDate: new Date().toISOString().slice(0, 10),
          totalInstallments: installments ? Number(installments) : null,
          lines: [
            { accountId: debitAccountId, description: name, debitMinor: minor, creditMinor: 0 },
            { accountId: creditAccountId, description: name, debitMinor: 0, creditMinor: minor },
          ],
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro ao criar modelo recorrente.");
      setMsg(`Modelo recorrente "${j.template.name}" guardado.`);
      setName("");
      setAmountKz("");
      setShowNew(false);
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunPeriod() {
    if (!companyId || !periodId) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/recurring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_period", companyId, periodId }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Erro ao gerar recorrentes.");
      setMsg(
        `Execução concluída: ${j.generated.length} rascunho(s) criado(s), ${j.skipped.length} ignorado(s).`
      );
      await load();
      if (j.generated.length > 0) onExecuted();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-[#E5E1D7] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#17243A] flex items-center gap-1.5">
            <Repeat className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
            Lançamentos Recorrentes, Acréscimos e Diferimentos ({templates.length})
          </h3>
          <p className="text-[11px] text-[#5A6578]">
            Agende rendas, seguros, avenças e diferimentos mensais e gere todos os rascunhos do período em 1 clique.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DCD6C8] px-3 py-1.5 font-medium hover:bg-[#FAF8F2] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Novo recorrente
          </button>
          <button
            type="button"
            disabled={busy || !periodId || templates.length === 0}
            onClick={handleRunPeriod}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white px-3 py-1.5 font-medium cursor-pointer disabled:bg-slate-200 disabled:text-slate-600 disabled:border disabled:border-slate-300 disabled:hover:bg-slate-200 disabled:opacity-100 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Gerar rascunhos deste período
          </button>
        </div>
      </div>

      {showNew ? (
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs bg-[#FAF8F2] p-3 rounded-lg border border-[#ECE8DF]">
          <input
            required
            placeholder="Descrição (ex.: Seguro anual / Renda)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="lg:col-span-2 rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          >
            <option value="RENDA">Renda</option>
            <option value="SEGURO">Seguro</option>
            <option value="AVENCA">Avença</option>
            <option value="ACRESCIMO">Acréscimo</option>
            <option value="DIFERIMENTO">Diferimento</option>
          </select>
          <input
            required
            placeholder="Valor mensal (Kz)"
            value={amountKz}
            onChange={(e) => setAmountKz(e.target.value)}
            className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          />
          <input
            type="number"
            min={1}
            max={28}
            placeholder="Dia (1-28)"
            value={dayOfMonth}
            onChange={(e) => setDayOfMonth(e.target.value)}
            className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          />
          <input
            type="number"
            min={1}
            placeholder="N.º meses (ex.: 12)"
            value={installments}
            onChange={(e) => setInstallments(e.target.value)}
            className="rounded-lg border border-[#DCD6C8] bg-white px-2.5 py-1.5"
          />
          <div className="lg:col-span-3">
            <AccountCombobox
              accounts={accounts}
              value={debitAccountId}
              companyId={companyId}
              placeholder="Conta a Débito (ex.: 75.2.21 Rendas)..."
              onChange={setDebitAccountId}
            />
          </div>
          <div className="lg:col-span-2">
            <AccountCombobox
              accounts={accounts}
              value={creditAccountId}
              companyId={companyId}
              placeholder="Conta a Crédito (ex.: 37.5 / 32.1)..."
              onChange={setCreditAccountId}
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[#17243A] text-white px-3 py-1.5 font-medium cursor-pointer"
          >
            Guardar
          </button>
        </form>
      ) : null}

      {templates.length > 0 ? (
        <div className="flex flex-wrap gap-2 text-xs">
          {templates.map((t) => {
            const totalVal = Array.isArray(t.linesJson)
              ? t.linesJson.reduce((s: number, l: any) => s + Number(l.debitMinor ?? 0), 0)
              : 0;
            return (
              <div
                key={t.id}
                className="rounded-lg border border-[#ECE8DF] bg-[#FAF8F2] px-3 py-1.5 flex items-center gap-2"
              >
                <span className="font-semibold text-[#17243A]">{t.name}</span>
                <span className="text-[#5A6578]">
                  ({t.category} · {formatKz(totalVal)} · {t.executedCount}
                  {t.totalInstallments ? `/${t.totalInstallments}` : ""})
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {msg ? <p className="text-xs text-emerald-800">{msg}</p> : null}
      {err ? <p className="text-xs text-rose-700">{err}</p> : null}
    </div>
  );
}
