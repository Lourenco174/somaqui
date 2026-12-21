"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Calendar, Camera, CheckCircle2, ShieldCheck, Wallet } from "lucide-react";
import { SomaquiWordmark } from "@/components/somaqui-logo";
import { formatKz } from "@/lib/money";

export default function ClientPortalPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/portal/${token}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Link inválido.");
        setData(j);
      })
      .catch((e) => setError(e.message));
  }, [token]);

  async function handleUpload(file: File | null) {
    if (!file) return;
    setUploading(true);
    setUploadMsg(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch(`/api/portal/${token}`, { method: "POST", body: form });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Falha ao enviar documento.");
      setUploadMsg(
        `Documento "${j.uploaded.filename}" entregue em segurança ao seu escritório (leitura automática ${j.uploaded.ocrConfidence}%).`
      );
    } catch (e: any) {
      setUploadMsg(`Erro: ${e.message}`);
    } finally {
      setUploading(false);
    }
  }

  if (error) {
    return (
      <main className="min-h-screen bg-[#FAF8F2] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-rose-200 bg-white p-6 text-center space-y-3">
          <SomaquiWordmark className="h-8 mx-auto" />
          <h1 className="text-lg font-semibold text-[#17243A]">Acesso indisponível</h1>
          <p className="text-sm text-rose-700">{error}</p>
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="min-h-screen bg-[#FAF8F2] flex items-center justify-center p-6 text-sm text-[#5A6578]">
        A carregar painel seguro da sua empresa...
      </main>
    );
  }

  const h = data.simpleHealth;

  return (
    <main className="min-h-screen bg-[#FAF8F2] text-[#17243A] px-4 py-6 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="rounded-2xl bg-[#17243A] text-white p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-[#9EEBD9] font-medium">
              Portal do Empresário · {data.officeName}
            </div>
            <h1 className="text-xl font-semibold mt-0.5">{data.company.name}</h1>
            <div className="text-xs text-white/75">
              NIF {data.company.nif} · Período {data.activePeriod?.name ?? "Actual"}
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs text-[#9EEBD9]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Ligação encriptada
          </span>
        </header>

        {/* Saúde financeira em linguagem simples */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col justify-between rounded-xl border border-[#E5E1D7] bg-white p-4">
            <div className="text-xs text-[#5A6578] flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 text-[#0F967D]" aria-hidden="true" />
              Saldo real em Caixa e Bancos
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums whitespace-nowrap mt-1 text-[#0F967D]">
              {formatKz(h.saldoCaixaBancosMinor)}
            </div>
          </div>
          <div className="flex flex-col justify-between rounded-xl border border-[#E5E1D7] bg-white p-4">
            <div className="text-xs text-[#5A6578]">Quanto lhe devem (Clientes)</div>
            <div className="text-2xl font-bold font-mono tabular-nums whitespace-nowrap mt-1">{formatKz(h.quemDeveClientesMinor)}</div>
          </div>
          <div className="flex flex-col justify-between rounded-xl border border-[#E5E1D7] bg-white p-4">
            <div className="text-xs text-[#5A6578]">O que tem a pagar (Fornecedores / Estado)</div>
            <div className="text-2xl font-bold font-mono tabular-nums whitespace-nowrap mt-1">{formatKz(h.oQueTemPagarMinor)}</div>
          </div>
          <div className="flex flex-col justify-between rounded-xl border border-[#E5E1D7] bg-white p-4">
            <div className="text-xs text-[#5A6578]">Previsão de Impostos do Mês (IVA + IRT + INSS)</div>
            <div className="text-2xl font-bold font-mono tabular-nums whitespace-nowrap mt-1 text-amber-800">
              {formatKz(h.previsaoIvaPagarMinor + h.previsaoIrtMinor + h.previsaoInssMinor)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-[#5A6578] mt-1">
              IVA: {formatKz(h.previsaoIvaPagarMinor)} · IRT: {formatKz(h.previsaoIrtMinor)} · INSS:{" "}
              {formatKz(h.previsaoInssMinor)}
            </div>
          </div>
        </section>

        {/* Envio instantâneo por foto ou PDF */}
        <section className="rounded-2xl border border-[#16B89A]/50 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold">Enviar factura ou recibo ao contabilista</h2>
          <p className="text-xs text-[#5A6578]">
            Fotografe o talão no telemóvel ou carregue o PDF. O documento entra directamente no arquivo
            encriptado do seu escritório.
          </p>
          <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#16B89A] bg-[#E9F8F5]/40 p-6 text-center cursor-pointer">
            <Camera className="h-7 w-7 text-[#0F967D] mb-1.5" aria-hidden="true" />
            <span className="text-sm font-semibold text-[#17243A]">
              {uploading ? "A enviar em segurança..." : "Tirar foto ou seleccionar PDF"}
            </span>
            <input
              type="file"
              accept="image/*,.pdf"
              capture="environment"
              onChange={(e) => handleUpload(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </label>
          {uploadMsg ? (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-950 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>{uploadMsg}</span>
            </div>
          ) : null}
        </section>

        {/* Próximos prazos fiscais AGT */}
        <section className="rounded-2xl border border-[#E5E1D7] bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-[#0F967D]" aria-hidden="true" />
            Próximos prazos fiscais AGT
          </h2>
          {data.upcomingObligations?.length > 0 ? (
            <ul className="divide-y divide-[#ECE8DF] text-xs">
              {data.upcomingObligations.map((ob: any) => (
                <li key={ob.id} className="py-2.5 flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#17243A]">{ob.title}</div>
                    <div className="text-[#5A6578]">{ob.legalBasis}</div>
                  </div>
                  <span className="font-mono font-semibold tabular-nums whitespace-nowrap text-[#0F967D] shrink-0">
                    {ob.extendedDueDate || ob.dueDate}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#5A6578]">
              Sem prazos pendentes configurados para os próximos dias.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
