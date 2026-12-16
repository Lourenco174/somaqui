"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Calendar, CheckSquare, Plus, X } from "lucide-react";
import { LoadErrorBanner } from "@/components/load-error-banner";
import { StatusBadge } from "@/components/status-badge";
import { ACTIVE_COMPANY_EVENT } from "@/lib/active-company";
import { apiFetchJson } from "@/lib/client-api";
import { formatDateAO } from "@/lib/format";

interface TaskItem {
  id: string;
  companyId: string;
  companyName: string;
  periodName: string | null;
  title: string;
  description: string;
  dueDate: string | null;
  status: string;
  priority: string;
  assignedToUserId: string | null;
  assignedToName: string | null;
}

interface Option {
  id: string;
  name: string;
}

interface MemberOption {
  userId: string;
  name: string;
}

const PRIORITY_LABELS: Record<string, string> = {
  HIGH: "Alta",
  MEDIUM: "Média",
  LOW: "Baixa",
};

function TarefasInner() {
  const searchParams = useSearchParams();
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [companyFilter, setCompanyFilter] = useState(searchParams.get("companyId") ?? "");
  const [statusFilter, setStatusFilter] = useState(searchParams.get("status") ?? "ALL");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [showCreate, setShowCreate] = useState(false);
  const [fCompany, setFCompany] = useState("");
  const [fTitle, setFTitle] = useState("");
  const [fDesc, setFDesc] = useState("");
  const [fDue, setFDue] = useState("");
  const [fPriority, setFPriority] = useState("MEDIUM");
  const [fAssignee, setFAssignee] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams();
      if (companyFilter) qs.set("companyId", companyFilter);
      if (statusFilter && statusFilter !== "ALL") qs.set("status", statusFilter);

      const [tJson, cJson, mJson] = await Promise.all([
        apiFetchJson<{ tasks?: TaskItem[] }>(`/api/tasks?${qs}`),
        apiFetchJson<{ companies?: Option[] }>("/api/companies?status=ACTIVE"),
        apiFetchJson<{ members?: MemberOption[] }>("/api/workspace/members"),
      ]);
      setTasks(tJson.tasks ?? []);
      const comps: Option[] = cJson.companies ?? [];
      setCompanies(comps);
      setMembers(mJson.members ?? []);
      if (!fCompany && comps.length > 0) setFCompany(companyFilter || comps[0].id);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Erro ao carregar tarefas.");
    } finally {
      setLoading(false);
    }
  }, [companyFilter, statusFilter, fCompany]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onCompanyChanged = (e: Event) => {
      const nextId = (e as CustomEvent<{ companyId?: string }>).detail?.companyId;
      if (!nextId) return;
      setSelectedIds([]);
      setCompanyFilter(nextId);
      setFCompany(nextId);
    };
    window.addEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
    return () => window.removeEventListener(ACTIVE_COMPANY_EVENT, onCompanyChanged);
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: fCompany,
        title: fTitle,
        description: fDesc,
        dueDate: fDue || null,
        priority: fPriority,
        assignedToUserId: fAssignee || null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Erro ao criar tarefa.");
      return;
    }
    setFTitle("");
    setFDesc("");
    setFDue("");
    setShowCreate(false);
    await load();
  }

  async function updateTaskStatus(taskId: string, status: string) {
    await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    await load();
  }

  async function batchUpdateStatus(status: string) {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        `Actualizar o estado de ${selectedIds.length} tarefa(s) seleccionada(s)?`
      )
    ) {
      return;
    }
    await Promise.all(
      selectedIds.map((id) =>
        fetch(`/api/tasks/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        })
      )
    );
    setSelectedIds([]);
    await load();
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17243A]">
            Tarefas de fecho e rotina
          </h1>
          <p className="text-sm text-[#5A6578] mt-0.5">
            Coordenação da equipa por empresa, prazo e responsável.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#17243A] hover:bg-[#233554] px-4 py-2 text-sm font-medium text-white cursor-pointer self-start"
        >
          {showCreate ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4 text-[#16B89A]" />}
          <span>{showCreate ? "Fechar" : "Nova tarefa"}</span>
        </button>
      </div>

      {showCreate ? (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-[#16B89A]/50 bg-white p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-[#17243A]">Criar e atribuir tarefa</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">Empresa</label>
              <select
                required
                value={fCompany}
                onChange={(e) => setFCompany(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Responsável</label>
              <select
                value={fAssignee}
                onChange={(e) => setFAssignee(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
              >
                <option value="">Eu próprio</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Prazo</label>
                <input
                  type="date"
                  value={fDue}
                  onChange={(e) => setFDue(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-2.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Prioridade</label>
                <select
                  value={fPriority}
                  onChange={(e) => setFPriority(e.target.value)}
                  className="w-full rounded-lg border border-[#D8D3C8] px-2.5 py-2 text-sm"
                >
                  <option value="HIGH">Alta</option>
                  <option value="MEDIUM">Média</option>
                  <option value="LOW">Baixa</option>
                </select>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Título</label>
            <input
              required
              value={fTitle}
              onChange={(e) => setFTitle(e.target.value)}
              placeholder="Ex.: Conciliar extracto bancário de Novembro"
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Notas</label>
            <textarea
              rows={2}
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] px-3 py-2 text-sm"
            />
          </div>
          {error ? (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-900">
              {error}
            </div>
          ) : null}
          <button
            type="submit"
            className="rounded-lg bg-[#17243A] px-4 py-2 text-sm font-semibold text-white cursor-pointer"
          >
            Guardar tarefa
          </button>
        </form>
      ) : null}

      {/* Filtros + acções em lote seguras */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <select
            aria-label="Filtrar empresa"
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
            aria-label="Filtrar estado"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-[#E5E1D7] bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">Todos os estados</option>
            <option value="TODO">Por fazer</option>
            <option value="IN_PROGRESS">Em curso</option>
            <option value="WAITING">A aguardar</option>
            <option value="DONE">Concluídas</option>
          </select>
        </div>

        {selectedIds.length > 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-[#16B89A] bg-[#E9F8F5] px-3 py-1.5 text-xs">
            <span className="font-semibold text-[#17243A]">
              {selectedIds.length} seleccionada(s):
            </span>
            <button
              type="button"
              onClick={() => batchUpdateStatus("IN_PROGRESS")}
              className="rounded bg-white border border-[#D8D3C8] px-2.5 py-1 font-medium cursor-pointer"
            >
              Marcar Em curso
            </button>
            <button
              type="button"
              onClick={() => batchUpdateStatus("DONE")}
              className="rounded bg-[#17243A] text-white px-2.5 py-1 font-medium cursor-pointer"
            >
              Concluir
            </button>
          </div>
        ) : null}
      </div>

      {loadError ? <LoadErrorBanner message={loadError} onRetry={load} /> : null}

      <div className="rounded-xl border border-[#E5E1D7] bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-[#5A6578]">A carregar tarefas...</div>
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CheckSquare className="h-8 w-8 text-[#94A3B8] mx-auto" />
            <p className="text-sm font-medium text-[#17243A]">Sem tarefas pendentes nesta vista.</p>
          </div>
        ) : (
          <div className="divide-y divide-[#ECE8DF]">
            {tasks.map((t) => (
              <div
                key={t.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAF8F2]/50"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <input
                    type="checkbox"
                    aria-label={`Seleccionar tarefa ${t.title}`}
                    checked={selectedIds.includes(t.id)}
                    onChange={() => toggleSelect(t.id)}
                    className="mt-1 accent-[#16B89A]"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#17243A]">{t.title}</span>
                      <StatusBadge status={t.status} />
                      <span className="text-[11px] rounded bg-[#FAF8F2] border border-[#E5E1D7] px-2 py-0.5 text-[#4A576B]">
                        Prioridade {PRIORITY_LABELS[t.priority] ?? t.priority}
                      </span>
                    </div>
                    {t.description ? (
                      <p className="text-xs text-[#5A6578] mt-0.5">{t.description}</p>
                    ) : null}
                    <p className="text-xs text-[#5A6578] mt-1 flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[#17243A]">{t.companyName}</span>
                      {t.assignedToName ? <span>· {t.assignedToName}</span> : null}
                      {t.dueDate ? (
                        <span className="inline-flex items-center gap-1">
                          · <Calendar className="h-3 w-3" /> Prazo {formatDateAO(t.dueDate)}
                        </span>
                      ) : null}
                    </p>
                  </div>
                </div>

                <select
                  aria-label={`Alterar estado da tarefa ${t.title}`}
                  value={t.status}
                  onChange={(e) => updateTaskStatus(t.id, e.target.value)}
                  className="rounded-lg border border-[#E5E1D7] bg-[#FAF8F2] px-2.5 py-1.5 text-xs font-medium self-start sm:self-center"
                >
                  <option value="TODO">Por fazer</option>
                  <option value="IN_PROGRESS">Em curso</option>
                  <option value="WAITING">A aguardar</option>
                  <option value="DONE">Concluída</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function TarefasPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5A6578]">A carregar tarefas...</div>}>
      <TarefasInner />
    </Suspense>
  );
}
