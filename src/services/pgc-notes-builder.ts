import { formatKz } from "@/lib/money";
import { comparePgcCodes } from "@/lib/pgc-catalog";

export interface PgcNoteSnapshot {
  accountId: string;
  code: string;
  name: string;
  classCode: string;
  type: string;
  openingNetMinor: number; // >0 devedor, <0 credor
  periodDebitMinor: number;
  periodCreditMinor: number;
  closingNetMinor: number; // >0 devedor, <0 credor
}

export interface NoteTableRow {
  code: string;
  label: string;
  currentMinor: number;
  priorMinor: number;
  isTotal?: boolean;
}

export interface NoteTableColumn {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  isMoney?: boolean;
}

export interface NoteTable {
  title: string;
  rows: NoteTableRow[];
  columns?: NoteTableColumn[];
  matrixRows?: Array<Record<string, string | number | boolean | null>>;
}

export type FinancialNoteCategory =
  | "INTRODUCAO"
  | "BALANCO"
  | "RESULTADOS"
  | "OUTRAS"
  | "FLUXOS_CAIXA"
  | "IFRS";

export interface PgcNoteSpec {
  num: number;
  title: string;
  pgcaRef: string;
  ifrsRefs: string[];
  category: FinancialNoteCategory;
  hasActivity: boolean;
  isMaterial: boolean;
  autoContent: string;
  tables: NoteTable[];
}

export interface BuildPgcNotesContext {
  company: {
    name: string;
    nif: string;
    address: string | null;
    municipality: string | null;
    city: string | null;
    province: string | null;
    caePrincipal: string | null;
    regimeIva: string;
    regimeImpostoIndustrial: string;
    aipexZone: string | null;
    grandeContribuinte: boolean;
    accountantName: string | null;
    ocpcaNumber: string | null;
    defaultCurrency: string;
  };
  periodLabel: string;
  startDate: string;
  endDate: string;
  fiscalYear: number;
  framework: "PGCA" | "PGCA_IFRS";
  curSnaps: PgcNoteSnapshot[];
  priSnaps: PgcNoteSnapshot[];
  findBs: (code: string) => number;
  findBsPri: (code: string) => number;
  findDr: (code: string) => number;
  findDrPri: (code: string) => number;
  totalActivoMinor: number;
  proveitosOperacionaisMinor: number;
  raiMinor: number;
  impostoLucroMinor: number;
  resultadoLiquidoMinor: number;
  pessoalMinor: number;
  volumeNegociosMinor: number;
  assetsCount: number;
  totalAcquisitionCost: number;
  totalAccumDepr: number;
  totalExcessDepr: number;
  totalLossRemaining: number;
  invItemsCount: number;
  totalInvCatalogMinor: number;
  customersCount: number;
  suppliersCount: number;
  activeEmployeesCount: number;
  payrollGrossSum: number;
  payrollIrtSum: number;
  payrollInssSum: number;
  totalWithholdings: number;
  indFilingCollectedMinor: number | null;
  latestUsdRate: { rateToAoaMicro: number; rateDate: string } | null;
  latestEurRate: { rateToAoaMicro: number; rateDate: string } | null;
  cashFlowSummary: {
    openingCashMinor: number;
    closingCashMinor: number;
    netCashVariationMinor: number;
    fluxoOperacionalMinor: number;
    fluxoInvestimentoMinor: number;
    fluxoFinanciamentoMinor: number;
    reconciliationDiffMinor: number;
    isReconciled: boolean;
  };
  cashBreakdown: Array<{
    code: string;
    name: string;
    openingMinor: number;
    variationMinor: number;
    closingMinor: number;
  }>;
}

function matchesPrefix(code: string, prefixes: string[]): boolean {
  return prefixes.some((p) => code === p || code.startsWith(`${p}.`));
}

function sumNet(
  snaps: PgcNoteSnapshot[],
  predicate: (s: PgcNoteSnapshot) => boolean,
  mode: "DEBIT_NET" | "CREDIT_NET" | "PERIOD_CREDIT_NET" | "PERIOD_DEBIT_NET"
): number {
  let total = 0;
  for (const s of snaps) {
    if (!predicate(s)) continue;
    if (mode === "DEBIT_NET") total += s.closingNetMinor;
    else if (mode === "CREDIT_NET") total += -s.closingNetMinor;
    else if (mode === "PERIOD_CREDIT_NET") total += s.periodCreditMinor - s.periodDebitMinor;
    else total += s.periodDebitMinor - s.periodCreditMinor;
  }
  return total;
}

function sumOpenAndMoves(
  snaps: PgcNoteSnapshot[],
  predicate: (s: PgcNoteSnapshot) => boolean,
  side: "DEBIT" | "CREDIT"
) {
  let opening = 0;
  let debit = 0;
  let credit = 0;
  let closing = 0;
  for (const s of snaps) {
    if (!predicate(s)) continue;
    opening += side === "DEBIT" ? s.openingNetMinor : -s.openingNetMinor;
    debit += s.periodDebitMinor;
    credit += s.periodCreditMinor;
    closing += side === "DEBIT" ? s.closingNetMinor : -s.closingNetMinor;
  }
  const increases = side === "DEBIT" ? debit : credit;
  const decreases = side === "DEBIT" ? credit : debit;
  return { opening, increases, decreases, closing };
}

function fmtVarSuffix(cur: number, pri: number): string {
  if (pri === 0) return "";
  const pct = Math.round(((cur - pri) / Math.abs(pri)) * 1000) / 10;
  const sign = pct > 0 ? "+" : "";
  return ` (N-1: ${formatKz(pri)}, var. ${sign}${pct}%)`;
}

function buildSubaccountTable(
  title: string,
  curSnaps: PgcNoteSnapshot[],
  priSnaps: PgcNoteSnapshot[],
  predicate: (s: PgcNoteSnapshot) => boolean,
  mode: "DEBIT_NET" | "CREDIT_NET" | "PERIOD_CREDIT_NET" | "PERIOD_DEBIT_NET"
): NoteTable[] {
  const priMap = new Map(priSnaps.map((s) => [s.code, s]));
  const rows: NoteTableRow[] = [];
  let sumCur = 0;
  let sumPri = 0;

  for (const s of curSnaps) {
    if (!predicate(s)) continue;
    const p = priMap.get(s.code);
    const valCur =
      mode === "DEBIT_NET"
        ? s.closingNetMinor
        : mode === "CREDIT_NET"
        ? -s.closingNetMinor
        : mode === "PERIOD_CREDIT_NET"
        ? s.periodCreditMinor - s.periodDebitMinor
        : s.periodDebitMinor - s.periodCreditMinor;
    const valPri = p
      ? mode === "DEBIT_NET"
        ? p.closingNetMinor
        : mode === "CREDIT_NET"
        ? -p.closingNetMinor
        : mode === "PERIOD_CREDIT_NET"
        ? p.periodCreditMinor - p.periodDebitMinor
        : p.periodDebitMinor - p.periodCreditMinor
      : 0;
    if (valCur === 0 && valPri === 0) continue;
    sumCur += valCur;
    sumPri += valPri;
    rows.push({ code: s.code, label: s.name, currentMinor: valCur, priorMinor: valPri });
  }

  if (rows.length === 0) return [];
  rows.sort((a, b) => comparePgcCodes(a.code, b.code));
  rows.push({
    code: "TOTAL",
    label: `Total — ${title}`,
    currentMinor: sumCur,
    priorMinor: sumPri,
    isTotal: true,
  });
  return [{ title, rows }];
}

function buildGrossProvNetTable(
  title: string,
  curSnaps: PgcNoteSnapshot[],
  priSnaps: PgcNoteSnapshot[],
  categories: Array<{
    code: string;
    label: string;
    isSection?: boolean;
    isSubtotal?: boolean;
    grossPred?: (s: PgcNoteSnapshot) => boolean;
    provPred?: (s: PgcNoteSnapshot) => boolean;
    override?: { gross: number; prov: number; net: number; netPri: number };
  }>,
  totalLabel: string,
  provHeader = "Amort./Prov. (N)"
): NoteTable | null {
  const matrixRows: Array<Record<string, string | number | boolean | null>> = [];
  let totGross = 0;
  let totProv = 0;
  let totNet = 0;
  let totNetPri = 0;
  let anyNonZero = false;

  for (const cat of categories) {
    if (cat.isSection) {
      matrixRows.push({
        label: cat.label,
        gross: null,
        prov: null,
        net: null,
        netPri: null,
        isSection: true,
      });
      continue;
    }
    if (cat.override) {
      const { gross, prov, net, netPri } = cat.override;
      if (gross !== 0 || prov !== 0 || net !== 0 || netPri !== 0 || cat.isSubtotal) {
        matrixRows.push({
          label: cat.label,
          gross,
          prov,
          net,
          netPri,
          isTotal: Boolean(cat.isSubtotal),
        });
      }
      continue;
    }
    const gross = cat.grossPred ? sumNet(curSnaps, cat.grossPred, "DEBIT_NET") : 0;
    const prov = cat.provPred ? sumNet(curSnaps, cat.provPred, "DEBIT_NET") : 0; // negativo quando credor
    const net = gross + prov;
    const grossPri = cat.grossPred ? sumNet(priSnaps, cat.grossPred, "DEBIT_NET") : 0;
    const provPri = cat.provPred ? sumNet(priSnaps, cat.provPred, "DEBIT_NET") : 0;
    const netPri = grossPri + provPri;
    if (gross !== 0 || prov !== 0 || net !== 0 || netPri !== 0) {
      anyNonZero = true;
      totGross += gross;
      totProv += prov;
      totNet += net;
      totNetPri += netPri;
      matrixRows.push({ label: cat.label, gross, prov, net, netPri });
    }
  }

  if (!anyNonZero) return null;
  matrixRows.push({
    label: totalLabel,
    gross: totGross,
    prov: totProv,
    net: totNet,
    netPri: totNetPri,
    isTotal: true,
  });

  return {
    title,
    rows: [],
    columns: [
      { key: "label", label: "Rubrica PGC", align: "left" },
      { key: "gross", label: "Valor Bruto (N)", align: "right", isMoney: true },
      { key: "prov", label: provHeader, align: "right", isMoney: true },
      { key: "net", label: "Valor Líquido (N)", align: "right", isMoney: true },
      { key: "netPri", label: "Líquido (N-1)", align: "right", isMoney: true },
    ],
    matrixRows,
  };
}

function buildMovementsTable(
  title: string,
  curSnaps: PgcNoteSnapshot[],
  items: Array<{
    label: string;
    pred: (s: PgcNoteSnapshot) => boolean;
    side: "DEBIT" | "CREDIT";
  }>,
  includeTotal = true
): NoteTable | null {
  const matrixRows: Array<Record<string, string | number | boolean | null>> = [];
  let totOpen = 0;
  let totInc = 0;
  let totDec = 0;
  let totClose = 0;

  for (const item of items) {
    const m = sumOpenAndMoves(curSnaps, item.pred, item.side);
    if (m.opening === 0 && m.increases === 0 && m.decreases === 0 && m.closing === 0) continue;
    totOpen += m.opening;
    totInc += m.increases;
    totDec += m.decreases;
    totClose += m.closing;
    matrixRows.push({
      label: item.label,
      opening: m.opening,
      increases: m.increases,
      decreases: m.decreases,
      closing: m.closing,
    });
  }

  if (matrixRows.length === 0) return null;
  if (includeTotal) {
    matrixRows.push({
      label: `Total — ${title}`,
      opening: totOpen,
      increases: totInc,
      decreases: totDec,
      closing: totClose,
      isTotal: true,
    });
  }

  return {
    title,
    rows: [],
    columns: [
      { key: "label", label: "Rubrica / Movimento", align: "left" },
      { key: "opening", label: "Saldo Abertura", align: "right", isMoney: true },
      { key: "increases", label: "Aumentos / Reforços", align: "right", isMoney: true },
      { key: "decreases", label: "Diminuições / Anul.", align: "right", isMoney: true },
      { key: "closing", label: "Saldo Fecho", align: "right", isMoney: true },
    ],
    matrixRows,
  };
}

/**
 * Constrói todas as 49 Notas às Contas Oficiais do PGCA (Decreto n.º 82/01)
 * e, quando framework === "PGCA_IFRS", as 3 Notas Complementares Internacionais (50–52).
 */
export function buildPgcOfficialNoteSpecs(ctx: BuildPgcNotesContext): PgcNoteSpec[] {
  const { curSnaps, priSnaps, company: co, findBs, findBsPri, findDr, findDrPri } = ctx;
  const assetThreshold = Math.abs(ctx.totalActivoMinor) * 0.1; // 10% do Activo (Dec. 82/01 sec. 5.2)
  const revThreshold = Math.abs(ctx.proveitosOperacionaisMinor) * 0.05; // 5% dos Proveitos Operacionais (sec. 5.2)

  const isBsMaterial = (val: number, pri = 0) => {
    const absMax = Math.max(Math.abs(val), Math.abs(pri));
    if (absMax === 0) return false;
    return assetThreshold === 0 || absMax >= assetThreshold;
  };
  const isDrMaterial = (val: number, pri = 0) => {
    const absMax = Math.max(Math.abs(val), Math.abs(pri));
    if (absMax === 0) return false;
    return revThreshold === 0 || absMax >= revThreshold;
  };

  const nominalRate = co.regimeImpostoIndustrial === "REDUZIDO" ? 10 : 25;
  const effectiveTaxRatePct =
    ctx.raiMinor > 0 ? Math.round((ctx.impostoLucroMinor / ctx.raiMinor) * 1000) / 10 : 0;
  const deferredTaxAssetMinor = Math.round(
    ((ctx.totalExcessDepr + ctx.totalLossRemaining) * 25) / 100
  );

  // ========================================================================
  // NOTA 4 — Imobilizado corpóreo
  // ========================================================================
  const n4Tables: NoteTable[] = [];
  const n4Comp = buildGrossProvNetTable(
    "Composição do Imobilizado Corpóreo",
    curSnaps,
    priSnaps,
    [
      { label: "Terrenos e recursos naturais (11.1)", code: "11.1", grossPred: (s) => matchesPrefix(s.code, ["11.1"]), provPred: (s) => matchesPrefix(s.code, ["18.1.1"]) },
      { label: "Edifícios e outras construções (11.2)", code: "11.2", grossPred: (s) => matchesPrefix(s.code, ["11.2"]), provPred: (s) => matchesPrefix(s.code, ["18.1.2"]) },
      { label: "Equipamento básico (11.3)", code: "11.3", grossPred: (s) => matchesPrefix(s.code, ["11.3"]), provPred: (s) => matchesPrefix(s.code, ["18.1.3"]) },
      { label: "Equipamento de carga e transporte (11.4)", code: "11.4", grossPred: (s) => matchesPrefix(s.code, ["11.4"]), provPred: (s) => matchesPrefix(s.code, ["18.1.4"]) },
      { label: "Equipamento administrativo (11.5)", code: "11.5", grossPred: (s) => matchesPrefix(s.code, ["11.5"]), provPred: (s) => matchesPrefix(s.code, ["18.1.5"]) },
      { label: "Taras e vasilhame (11.6)", code: "11.6", grossPred: (s) => matchesPrefix(s.code, ["11.6"]), provPred: (s) => matchesPrefix(s.code, ["18.1.6"]) },
      { label: "Outras imobilizações corpóreas (11.9)", code: "11.9", grossPred: (s) => matchesPrefix(s.code, ["11.9"]), provPred: (s) => matchesPrefix(s.code, ["18.1.9"]) },
      { label: "Imobilizado corpóreo em curso e adiantamentos (14.1/14.7)", code: "14.1", grossPred: (s) => matchesPrefix(s.code, ["14.1", "14.7"]) },
    ],
    "Total do Imobilizado Corpóreo",
    "Amort. Acum. (18.1)"
  );
  if (n4Comp) n4Tables.push(n4Comp);
  const n4Moves = buildMovementsTable("Movimentos no Exercício (Imobilizado Corpóreo)", curSnaps, [
    { label: "Valor bruto (11, 14.1, 14.7)", pred: (s) => matchesPrefix(s.code, ["11", "14.1", "14.7"]), side: "DEBIT" },
    { label: "Amortizações acumuladas (18.1)", pred: (s) => matchesPrefix(s.code, ["18.1"]), side: "CREDIT" },
  ], false);
  if (n4Moves) n4Tables.push(n4Moves);
  n4Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Imobilizado Corpóreo",
      curSnaps,
      priSnaps,
      (s) => matchesPrefix(s.code, ["11", "14.1", "14.7", "18.1"]),
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 5 — Imobilizado incorpóreo
  // ========================================================================
  const n5Tables: NoteTable[] = [];
  const n5Comp = buildGrossProvNetTable(
    "Composição do Imobilizado Incorpóreo",
    curSnaps,
    priSnaps,
    [
      { label: "Trespasses (12.1)", code: "12.1", grossPred: (s) => matchesPrefix(s.code, ["12.1"]), provPred: (s) => matchesPrefix(s.code, ["18.2.1"]) },
      { label: "Despesas de investigação e desenvolvimento (12.2)", code: "12.2", grossPred: (s) => matchesPrefix(s.code, ["12.2"]), provPred: (s) => matchesPrefix(s.code, ["18.2.2"]) },
      { label: "Propriedade industrial, software e direitos (12.3)", code: "12.3", grossPred: (s) => matchesPrefix(s.code, ["12.3"]), provPred: (s) => matchesPrefix(s.code, ["18.2.3"]) },
      { label: "Despesas de constituição (12.4)", code: "12.4", grossPred: (s) => matchesPrefix(s.code, ["12.4"]), provPred: (s) => matchesPrefix(s.code, ["18.2.4"]) },
      { label: "Outras imobilizações incorpóreas (12.9)", code: "12.9", grossPred: (s) => matchesPrefix(s.code, ["12.9"]), provPred: (s) => matchesPrefix(s.code, ["18.2.9"]) },
      { label: "Em curso e adiantamentos (14.2/14.8)", code: "14.2", grossPred: (s) => matchesPrefix(s.code, ["14.2", "14.8"]) },
    ],
    "Total do Imobilizado Incorpóreo",
    "Amort. Acum. (18.2)"
  );
  if (n5Comp) n5Tables.push(n5Comp);
  const n5Moves = buildMovementsTable("Movimentos no Exercício (Imobilizado Incorpóreo)", curSnaps, [
    { label: "Valor bruto (12, 14.2, 14.8)", pred: (s) => matchesPrefix(s.code, ["12", "14.2", "14.8"]), side: "DEBIT" },
    { label: "Amortizações acumuladas (18.2)", pred: (s) => matchesPrefix(s.code, ["18.2"]), side: "CREDIT" },
  ], false);
  if (n5Moves) n5Tables.push(n5Moves);
  n5Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Imobilizado Incorpóreo",
      curSnaps,
      priSnaps,
      (s) => matchesPrefix(s.code, ["12", "14.2", "14.8", "18.2"]),
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 6 — Investimentos em filiais e associadas
  // ========================================================================
  const n6Tables: NoteTable[] = [];
  const n6Comp = buildGrossProvNetTable(
    "Investimentos em Filiais e Associadas",
    curSnaps,
    priSnaps,
    [
      { label: "Empresas subsidiárias (13.1)", code: "13.1", grossPred: (s) => matchesPrefix(s.code, ["13.1"]), provPred: (s) => matchesPrefix(s.code, ["19.1"]) },
      { label: "Empresas associadas (13.2)", code: "13.2", grossPred: (s) => matchesPrefix(s.code, ["13.2"]), provPred: (s) => matchesPrefix(s.code, ["19.2"]) },
    ],
    "Total Investimentos em Filiais e Associadas",
    "Provisões (19.1–19.2)"
  );
  if (n6Comp) n6Tables.push(n6Comp);
  n6Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Filiais e Associadas",
      curSnaps,
      priSnaps,
      (s) => matchesPrefix(s.code, ["13.1", "13.2", "19.1", "19.2"]),
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 7 — Outros activos financeiros
  // ========================================================================
  const isOtherClass1 = (s: PgcNoteSnapshot) =>
    s.classCode === "1" &&
    !matchesPrefix(s.code, ["11", "12", "14.1", "14.2", "14.7", "14.8", "18.1", "18.2", "13.1", "13.2", "19.1", "19.2"]);
  const n7Tables: NoteTable[] = [];
  const n7Comp = buildGrossProvNetTable(
    "Outros Activos Financeiros",
    curSnaps,
    priSnaps,
    [
      { label: "Outras empresas (13.3)", code: "13.3", grossPred: (s) => matchesPrefix(s.code, ["13.3"]), provPred: (s) => matchesPrefix(s.code, ["19.3"]) },
      { label: "Investimentos em imóveis (13.4)", code: "13.4", grossPred: (s) => matchesPrefix(s.code, ["13.4"]), provPred: (s) => matchesPrefix(s.code, ["18.3"]) },
      { label: "Fundos (13.5)", code: "13.5", grossPred: (s) => matchesPrefix(s.code, ["13.5"]), provPred: (s) => matchesPrefix(s.code, ["19.4"]) },
      { label: "Outros investimentos financeiros e adiantamentos (13.9/14.9)", code: "13.9", grossPred: (s) => matchesPrefix(s.code, ["13.9", "14.9"]), provPred: (s) => matchesPrefix(s.code, ["19.9"]) },
    ],
    "Total de Outros Activos Financeiros",
    "Amort./Prov. (18.3/19)"
  );
  if (n7Comp) n7Tables.push(n7Comp);
  n7Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Outros Activos Financeiros",
      curSnaps,
      priSnaps,
      isOtherClass1,
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 8 — Existências
  // ========================================================================
  const n8Tables: NoteTable[] = [];
  const n8Comp = buildGrossProvNetTable(
    "Composição das Existências (Classe 2)",
    curSnaps,
    priSnaps,
    [
      { label: "Compras (21)", code: "21", grossPred: (s) => matchesPrefix(s.code, ["21"]) },
      { label: "Matérias-primas, subsidiárias e de consumo (22)", code: "22", grossPred: (s) => matchesPrefix(s.code, ["22"]), provPred: (s) => matchesPrefix(s.code, ["29.2"]) },
      { label: "Produtos e trabalhos em curso (23)", code: "23", grossPred: (s) => matchesPrefix(s.code, ["23"]), provPred: (s) => matchesPrefix(s.code, ["29.3"]) },
      { label: "Produtos acabados e intermédios (24)", code: "24", grossPred: (s) => matchesPrefix(s.code, ["24"]), provPred: (s) => matchesPrefix(s.code, ["29.4"]) },
      { label: "Sub-produtos, desperdícios, resíduos e refugos (25)", code: "25", grossPred: (s) => matchesPrefix(s.code, ["25"]), provPred: (s) => matchesPrefix(s.code, ["29.5"]) },
      { label: "Mercadorias (26)", code: "26", grossPred: (s) => matchesPrefix(s.code, ["26"]), provPred: (s) => matchesPrefix(s.code, ["29.6"]) },
      { label: "Matérias e mercadorias em trânsito (27)", code: "27", grossPred: (s) => matchesPrefix(s.code, ["27"]) },
      { label: "Adiantamentos por conta de compras (28)", code: "28", grossPred: (s) => matchesPrefix(s.code, ["28"]) },
    ],
    "Total de Existências (Líquido)",
    "Provisões (29)"
  );
  if (n8Comp) n8Tables.push(n8Comp);
  n8Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Existências (Classe 2)",
      curSnaps,
      priSnaps,
      (s) => s.classCode === "2",
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 9 — Outros activos não correntes e contas a receber (COMPLETA PGCA!)
  // ========================================================================
  const isDebitBal = (s: PgcNoteSnapshot) => s.closingNetMinor > 0;
  const isCreditBal = (s: PgcNoteSnapshot) => s.closingNetMinor < 0;

  const isAnc5Pred = (s: PgcNoteSnapshot) =>
    matchesPrefix(s.code, ["37.1", "37.2"]) && isDebitBal(s);

  const isAc2GrossPred = (s: PgcNoteSnapshot) =>
    s.classCode === "3" &&
    !matchesPrefix(s.code, ["38", "37.1", "37.2", "37.4"]) &&
    isDebitBal(s);

  const isN9SubPred = (s: PgcNoteSnapshot) =>
    isAnc5Pred(s) || isAc2GrossPred(s) || matchesPrefix(s.code, ["38"]);

  const n9Gross = (pred: (s: PgcNoteSnapshot) => boolean, snaps = curSnaps) =>
    sumNet(snaps, (s) => pred(s) && s.closingNetMinor > 0, "DEBIT_NET");
  const n9Prov = (pred: (s: PgcNoteSnapshot) => boolean, snaps = curSnaps) =>
    sumNet(snaps, pred, "DEBIT_NET"); // negativo quando credor (contra-activo)

  const n9RowCalc = (
    label: string,
    grossPred: (s: PgcNoteSnapshot) => boolean,
    provPred?: (s: PgcNoteSnapshot) => boolean
  ) => {
    const gross = n9Gross(grossPred, curSnaps);
    const prov = provPred ? n9Prov(provPred, curSnaps) : 0;
    const net = gross + prov;
    const grossPri = n9Gross(grossPred, priSnaps);
    const provPri = provPred ? n9Prov(provPred, priSnaps) : 0;
    const netPri = grossPri + provPri;
    return { label, gross, prov, net, netPri };
  };

  const n9AncRow = n9RowCalc(
    "Compras/vendas de imobilizado e outros devedores LP (37.1, 37.2)",
    (s) => matchesPrefix(s.code, ["37.1", "37.2"])
  );

  const n9CurRows = [
    n9RowCalc("Clientes — correntes (31.1)", (s) => matchesPrefix(s.code, ["31.1"])),
    n9RowCalc("Clientes — títulos a receber e descontados (31.2, 31.3)", (s) => matchesPrefix(s.code, ["31.2", "31.3"])),
    n9RowCalc(
      "Clientes — cobrança duvidosa e outros (31.8, 31.9 dev.)",
      (s) => matchesPrefix(s.code, ["31"]) && !matchesPrefix(s.code, ["31.1", "31.2", "31.3"]),
      (s) => matchesPrefix(s.code, ["38.1"])
    ),
    n9RowCalc(
      "Fornecedores — saldos devedores e adiantamentos (32.9 / 32 dev.)",
      (s) => matchesPrefix(s.code, ["32"]),
      (s) => matchesPrefix(s.code, ["38.2"])
    ),
    n9RowCalc("Estado — IVA a recuperar (34.5 dev.)", (s) => matchesPrefix(s.code, ["34.5"])),
    n9RowCalc("Estado — Crédito fiscal a compensar (34.6 dev.)", (s) => matchesPrefix(s.code, ["34.6"])),
    n9RowCalc(
      "Estado — outros impostos e subsídios a receber (34 dev.)",
      (s) => matchesPrefix(s.code, ["34"]) && !matchesPrefix(s.code, ["34.5", "34.6"])
    ),
    n9RowCalc(
      "Entidades participantes e participadas — saldos devedores (35 dev.)",
      (s) => matchesPrefix(s.code, ["35"]),
      (s) => matchesPrefix(s.code, ["38.3"])
    ),
    n9RowCalc(
      "Pessoal — adiantamentos e outros saldos devedores (36 dev.)",
      (s) => matchesPrefix(s.code, ["36"]),
      (s) => matchesPrefix(s.code, ["38.4"])
    ),
    n9RowCalc(
      "Outros devedores (37.3, 37.5–37.9, 33/39 dev.)",
      (s) =>
        (matchesPrefix(s.code, ["37"]) && !matchesPrefix(s.code, ["37.1", "37.2", "37.4"])) ||
        matchesPrefix(s.code, ["33", "39"]),
      (s) => matchesPrefix(s.code, ["38.9"])
    ),
  ];

  // Garantir que provisões 38 aparecem mesmo se não houver saldo bruto na respectiva subconta
  const curGrossSum = n9CurRows.reduce((a, r) => a + r.gross, 0);
  const curProvSum = n9CurRows.reduce((a, r) => a + r.prov, 0);
  const curNetSum = curGrossSum + curProvSum;
  const curNetPriSum = n9CurRows.reduce((a, r) => a + r.netPri, 0);

  const n9TotalGross = n9AncRow.gross + curGrossSum;
  const n9TotalProv = n9AncRow.prov + curProvSum;
  const n9TotalNet = n9AncRow.net + curNetSum;
  const n9TotalNetPri = n9AncRow.netPri + curNetPriSum;

  const n9Tables: NoteTable[] = [];
  const n9Matrix: Array<Record<string, string | number | boolean | null>> = [];
  n9Matrix.push({
    label: "ACTIVOS NÃO CORRENTES — Outros activos não correntes",
    gross: null,
    prov: null,
    net: null,
    netPri: null,
    isSection: true,
  });
  n9Matrix.push({ ...n9AncRow });
  n9Matrix.push({
    label: "Subtotal — Outros Activos Não Correntes (Balanço ANC.5)",
    gross: n9AncRow.gross,
    prov: n9AncRow.prov,
    net: n9AncRow.net,
    netPri: n9AncRow.netPri,
    isTotal: true,
  });
  n9Matrix.push({
    label: "ACTIVOS CORRENTES — Contas a receber (por natureza)",
    gross: null,
    prov: null,
    net: null,
    netPri: null,
    isSection: true,
  });
  for (const row of n9CurRows) {
    if (row.gross !== 0 || row.prov !== 0 || row.net !== 0 || row.netPri !== 0) {
      n9Matrix.push({ ...row });
    }
  }
  n9Matrix.push({
    label: "Subtotal — Contas a Receber Correntes (Balanço AC.2)",
    gross: curGrossSum,
    prov: curProvSum,
    net: curNetSum,
    netPri: curNetPriSum,
    isTotal: true,
  });
  n9Matrix.push({
    label: "TOTAL — Outros Activos Não Correntes e Contas a Receber",
    gross: n9TotalGross,
    prov: n9TotalProv,
    net: n9TotalNet,
    netPri: n9TotalNetPri,
    isTotal: true,
  });

  if (n9TotalGross !== 0 || n9TotalProv !== 0 || n9TotalNetPri !== 0) {
    n9Tables.push({
      title: "Composição por Natureza — Valor Bruto, Provisões (38) e Líquido",
      rows: [],
      columns: [
        { key: "label", label: "Natureza / Rubrica PGC", align: "left" },
        { key: "gross", label: "Valor Bruto (N)", align: "right", isMoney: true },
        { key: "prov", label: "Provisões (38)", align: "right", isMoney: true },
        { key: "net", label: "Valor Líquido (N)", align: "right", isMoney: true },
        { key: "netPri", label: "Líquido (N-1)", align: "right", isMoney: true },
      ],
      matrixRows: n9Matrix,
    });
  }

  const n9ProvMoves = buildMovementsTable("Movimentos das Provisões para Cobranças Duvidosas (Conta 38)", curSnaps, [
    { label: "Provisões para clientes (38.1)", pred: (s) => matchesPrefix(s.code, ["38.1"]), side: "CREDIT" },
    { label: "Provisões para saldos devedores de fornecedores (38.2)", pred: (s) => matchesPrefix(s.code, ["38.2"]), side: "CREDIT" },
    { label: "Provisões para participantes e participadas (38.3)", pred: (s) => matchesPrefix(s.code, ["38.3"]), side: "CREDIT" },
    { label: "Provisões para dívidas do pessoal (38.4)", pred: (s) => matchesPrefix(s.code, ["38.4"]), side: "CREDIT" },
    { label: "Provisões para outros saldos a receber (38.9)", pred: (s) => matchesPrefix(s.code, ["38.9"]), side: "CREDIT" },
  ]);
  if (n9ProvMoves) n9Tables.push(n9ProvMoves);

  n9Tables.push(
    ...buildSubaccountTable(
      "Decomposição Analítica por Subconta (Saldos Devedores e Provisões 38)",
      curSnaps,
      priSnaps,
      isN9SubPred,
      "DEBIT_NET"
    )
  );

  // Saldos específicos para narrativa da Nota 9
  const n9ClientesTotal = n9CurRows[0].net + n9CurRows[1].net + n9CurRows[2].net;
  const n9ClientesDuvidososBruto = n9Gross((s) => matchesPrefix(s.code, ["31.8"]));
  const n9ProvClientes = Math.abs(n9Prov((s) => matchesPrefix(s.code, ["38.1"])));
  const n9FornDev = n9CurRows[3].net;
  const n9EstadoDev = n9CurRows[4].net + n9CurRows[5].net + n9CurRows[6].net;
  const n9PartDev = n9CurRows[7].net;
  const n9PessoalDev = n9CurRows[8].net;
  const n9OutrosDev = n9CurRows[9].net;
  const n9ClientesCredores = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["31"]) && isCreditBal(s), "CREDIT_NET");
  const n9DuvidososAlert =
    n9ClientesDuvidososBruto > 0 && n9ProvClientes === 0
      ? ` ATENÇÃO: Existem ${formatKz(n9ClientesDuvidososBruto)} em Clientes de cobrança duvidosa (31.8) sem provisão constituída na conta 38.1.`
      : "";

  // ========================================================================
  // NOTA 10 — Disponibilidades
  // ========================================================================
  const n10Tables: NoteTable[] = [];
  const n10Comp = buildGrossProvNetTable(
    "Composição das Disponibilidades (Classe 4)",
    curSnaps,
    priSnaps,
    [
      { label: "Títulos negociáveis (41)", code: "41", grossPred: (s) => matchesPrefix(s.code, ["41"]) && isDebitBal(s), provPred: (s) => matchesPrefix(s.code, ["49.1"]) },
      { label: "Depósitos a prazo — moeda nacional e estrangeira (42)", code: "42", grossPred: (s) => matchesPrefix(s.code, ["42"]) && isDebitBal(s) },
      { label: "Depósitos à ordem — moeda nacional (43.1)", code: "43.1", grossPred: (s) => matchesPrefix(s.code, ["43.1"]) && isDebitBal(s) },
      { label: "Depósitos à ordem — moeda estrangeira (43.2)", code: "43.2", grossPred: (s) => matchesPrefix(s.code, ["43.2"]) && isDebitBal(s) },
      { label: "Outros depósitos (44)", code: "44", grossPred: (s) => matchesPrefix(s.code, ["44"]) && isDebitBal(s) },
      { label: "Caixa — fundo fixo e valores (45)", code: "45", grossPred: (s) => matchesPrefix(s.code, ["45"]) && isDebitBal(s) },
      { label: "Contas transitórias de tesouraria (48)", code: "48", grossPred: (s) => matchesPrefix(s.code, ["48"]) && isDebitBal(s), provPred: (s) => matchesPrefix(s.code, ["49.2"]) },
    ],
    "Total de Disponibilidades (Balanço AC.3)",
    "Provisões (49)"
  );
  if (n10Comp) n10Tables.push(n10Comp);
  n10Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Disponibilidades (Saldos Devedores e 49)",
      curSnaps,
      priSnaps,
      (s) =>
        (matchesPrefix(s.code, ["41", "42", "43", "44", "45", "48"]) && isDebitBal(s)) ||
        matchesPrefix(s.code, ["49"]),
      "DEBIT_NET"
    )
  );

  // ========================================================================
  // NOTA 15 — Empréstimos MLP e parte corrente
  // ========================================================================
  const n15Tables: NoteTable[] = [];
  const n15Moves = buildMovementsTable("Movimentos dos Empréstimos e Descobertos Bancários", curSnaps, [
    { label: "Empréstimos bancários (33.1)", pred: (s) => matchesPrefix(s.code, ["33.1"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Obrigações e títulos de participação (33.2, 33.3)", pred: (s) => matchesPrefix(s.code, ["33.2", "33.3"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Outros empréstimos de curto prazo (33.4–33.9)", pred: (s) => matchesPrefix(s.code, ["33"]) && !matchesPrefix(s.code, ["33.1", "33.2", "33.3"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Descobertos bancários (41–48 credores)", pred: (s) => s.classCode === "4" && !matchesPrefix(s.code, ["49"]) && isCreditBal(s), side: "CREDIT" },
  ]);
  if (n15Moves) n15Tables.push(n15Moves);
  n15Tables.push(
    ...buildSubaccountTable(
      "Subcontas de Financiamentos Obtidos",
      curSnaps,
      priSnaps,
      (s) => (matchesPrefix(s.code, ["33"]) || (s.classCode === "4" && !matchesPrefix(s.code, ["49"]))) && isCreditBal(s),
      "CREDIT_NET"
    )
  );

  // ========================================================================
  // NOTA 20 — Contas a pagar (simétrica à Nota 9!)
  // ========================================================================
  const isPc1CredPred = (s: PgcNoteSnapshot) =>
    s.classCode === "3" &&
    !matchesPrefix(s.code, ["33", "34.1.9", "37.1.9", "37.5", "37.6", "38", "39"]) &&
    isCreditBal(s);

  const n20NatureRows: NoteTableRow[] = [
    { code: "32.1", label: "Fornecedores — correntes", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["32.1"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["32.1"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "32.2", label: "Fornecedores — títulos a pagar", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["32.2"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["32.2"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "32.8", label: "Fornecedores — facturas em recepção e conferência", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["32.8"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["32.8"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "31.9", label: "Clientes — saldos credores e adiantamentos", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["31"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["31"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "34.1", label: "Estado — Imposto sobre os lucros (II)", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["34.1"]) && !matchesPrefix(s.code, ["34.1.9"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["34.1"]) && !matchesPrefix(s.code, ["34.1.9"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "34.3", label: "Estado — Imposto de rendimento de trabalho (IRT)", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["34.3"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["34.3"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "34.5", label: "Estado — IVA liquidado / a entregar", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["34.5"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["34.5"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "34.9", label: "Estado — Retenções 6,5%, INSS e outros impostos", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["34"]) && !matchesPrefix(s.code, ["34.1", "34.3", "34.5"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["34"]) && !matchesPrefix(s.code, ["34.1", "34.3", "34.5"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "35", label: "Entidades participantes e participadas — saldos credores", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["35"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["35"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "36", label: "Pessoal — remunerações e encargos a pagar", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["36"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["36"]) && isCreditBal(s), "CREDIT_NET") },
    { code: "37", label: "Outros credores e valores a pagar (37.1, 37.2, 37.7, 37.9)", currentMinor: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["37"]) && !matchesPrefix(s.code, ["37.1.9", "37.5", "37.6"]) && isCreditBal(s), "CREDIT_NET"), priorMinor: sumNet(priSnaps, (s) => matchesPrefix(s.code, ["37"]) && !matchesPrefix(s.code, ["37.1.9", "37.5", "37.6"]) && isCreditBal(s), "CREDIT_NET") },
  ].filter((r) => r.currentMinor !== 0 || r.priorMinor !== 0);

  const n20Tables: NoteTable[] = [];
  if (n20NatureRows.length > 0) {
    n20Tables.push({
      title: "Composição das Contas a Pagar por Natureza (Balanço PC.1)",
      rows: [
        ...n20NatureRows,
        {
          code: "TOTAL",
          label: "Total — Contas a Pagar (Correntes)",
          currentMinor: n20NatureRows.reduce((s, r) => s + r.currentMinor, 0),
          priorMinor: n20NatureRows.reduce((s, r) => s + r.priorMinor, 0),
          isTotal: true,
        },
      ],
    });
  }
  n20Tables.push(
    ...buildSubaccountTable(
      "Decomposição Analítica por Subconta (Saldos Credores)",
      curSnaps,
      priSnaps,
      isPc1CredPred,
      "CREDIT_NET"
    )
  );

  // ========================================================================
  // NOTA 47 — Caixa e equivalentes de caixa (reconciliada com a DFC!)
  // ========================================================================
  const n47Tables: NoteTable[] = [];
  if (ctx.cashBreakdown.length > 0) {
    n47Tables.push({
      title: "Reconciliação de Caixa e Equivalentes de Caixa (DFC — Nota 47)",
      rows: [],
      columns: [
        { key: "code", label: "Conta", align: "left" },
        { key: "name", label: "Designação", align: "left" },
        { key: "opening", label: "Abertura", align: "right", isMoney: true },
        { key: "variation", label: "Variação", align: "right", isMoney: true },
        { key: "closing", label: "Fecho", align: "right", isMoney: true },
      ],
      matrixRows: [
        ...ctx.cashBreakdown.map((b) => ({
          code: b.code,
          name: b.name,
          opening: b.openingMinor,
          variation: b.variationMinor,
          closing: b.closingMinor,
        })),
        {
          code: "TOTAL",
          name: "Total Caixa e Equivalentes (42, 43, 44, 45, 48)",
          opening: ctx.cashFlowSummary.openingCashMinor,
          variation: ctx.cashFlowSummary.netCashVariationMinor,
          closing: ctx.cashFlowSummary.closingCashMinor,
          isTotal: true,
        },
      ],
    });
  }

  // Outros helpers para notas 12, 13, 14, 17, 18, 31–34, 40
  const n12Moves = buildMovementsTable("Movimentos de Capital e Prestações Suplementares", curSnaps, [
    { label: "Capital social (51)", pred: (s) => matchesPrefix(s.code, ["51"]), side: "CREDIT" },
    { label: "Acções/quotas próprias (52)", pred: (s) => matchesPrefix(s.code, ["52"]), side: "CREDIT" },
    { label: "Prémios de emissão (53)", pred: (s) => matchesPrefix(s.code, ["53"]), side: "CREDIT" },
    { label: "Prestações suplementares (54)", pred: (s) => matchesPrefix(s.code, ["54"]), side: "CREDIT" },
  ]);
  const n13Moves = buildMovementsTable("Movimentos das Reservas", curSnaps, [
    { label: "Reservas legais (55)", pred: (s) => matchesPrefix(s.code, ["55"]), side: "CREDIT" },
    { label: "Reservas de reavaliação (56)", pred: (s) => matchesPrefix(s.code, ["56"]), side: "CREDIT" },
    { label: "Reservas com fins especiais (57)", pred: (s) => matchesPrefix(s.code, ["57"]), side: "CREDIT" },
    { label: "Reservas livres (58/59)", pred: (s) => matchesPrefix(s.code, ["58", "59"]), side: "CREDIT" },
  ]);
  const n14Moves = buildMovementsTable("Movimentos de Resultados Transitados (81)", curSnaps, [
    { label: "Resultados transitados (81)", pred: (s) => matchesPrefix(s.code, ["81"]), side: "CREDIT" },
  ], false);
  const n17Moves = buildMovementsTable("Movimentos das Provisões para Pensões (39.1)", curSnaps, [
    { label: "Provisões para pensões (39.1)", pred: (s) => matchesPrefix(s.code, ["39.1"]) && isCreditBal(s), side: "CREDIT" },
  ], false);
  const n18Moves = buildMovementsTable("Movimentos das Provisões para Outros Riscos e Encargos (39.2–39.9)", curSnaps, [
    { label: "Processos judiciais em curso (39.2)", pred: (s) => matchesPrefix(s.code, ["39.2"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Acidentes de trabalho (39.3)", pred: (s) => matchesPrefix(s.code, ["39.3"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Garantias dadas a clientes (39.4)", pred: (s) => matchesPrefix(s.code, ["39.4"]) && isCreditBal(s), side: "CREDIT" },
    { label: "Outros riscos e encargos (39.9)", pred: (s) => matchesPrefix(s.code, ["39.9"]) && isCreditBal(s), side: "CREDIT" },
  ]);

  const sociosBal = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["35"]), "DEBIT_NET");
  const boardRemun = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["72.1"]), "PERIOD_DEBIT_NET");
  const finProv66 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["66"]), "PERIOD_CREDIT_NET");
  const finCust76 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["76"]), "PERIOD_DEBIT_NET");
  const filProv67 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["67"]), "PERIOD_CREDIT_NET");
  const filCust77 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["77"]), "PERIOD_DEBIT_NET");
  const nopProv68 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["68"]), "PERIOD_CREDIT_NET");
  const nopCust78 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["78"]), "PERIOD_DEBIT_NET");
  const extProv69 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["69"]), "PERIOD_CREDIT_NET");
  const extCust79 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["79"]), "PERIOD_DEBIT_NET");
  const subs348 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["34.8"]), "CREDIT_NET");
  const subs633 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["63.3", "63.4"]), "PERIOD_CREDIT_NET");
  const subs695 = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["69.5"]), "PERIOD_CREDIT_NET");
  const imobInvestAli = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["13.1", "13.2"]), "PERIOD_CREDIT_NET");
  const imobInvestAqu = sumNet(curSnaps, (s) => matchesPrefix(s.code, ["13.1", "13.2"]), "PERIOD_DEBIT_NET");

  const specs: PgcNoteSpec[] = [
    // ================= INTRODUÇÃO (1–3) =================
    {
      num: 1,
      title: "Actividade",
      pgcaRef: "PGCA Nota 1 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 1.138"],
      category: "INTRODUCAO",
      hasActivity: true,
      isMaterial: true,
      autoContent: `${co.name}, NIF ${co.nif}, com sede em ${[co.address, co.municipality || co.city, co.province].filter(Boolean).join(", ") || "Angola"}, CAE principal ${co.caePrincipal || "por preencher"}. Regime IVA: ${co.regimeIva}. Regime de Imposto Industrial: ${co.regimeImpostoIndustrial}${co.aipexZone && co.aipexZone !== "NONE" ? ` (Zona AIPEX: ${co.aipexZone})` : ""}${co.grandeContribuinte ? " · Grande Contribuinte AGT" : ""}. Contabilista responsável: ${co.accountantName || "a designar"}${co.ocpcaNumber ? ` (OCPCA n.º ${co.ocpcaNumber})` : ""}.`,
      tables: [],
    },
    {
      num: 2,
      title: "Políticas contabilísticas adoptadas na preparação das demonstrações financeiras",
      pgcaRef: "PGCA Nota 2 (2.1 / 2.2 / 2.2.1)",
      ifrsRefs: ["IAS 1", "IFRS para PMEs"],
      category: "INTRODUCAO",
      hasActivity: true,
      isMaterial: true,
      autoContent: `2.1 Bases de apresentação e derrogações: As demonstrações financeiras do período ${ctx.periodLabel} (${ctx.startDate} a ${ctx.endDate}) foram preparadas em conformidade com o Plano Geral de Contabilidade em vigor em Angola (Decreto n.º 82/01)${ctx.framework === "PGCA_IFRS" ? ", complementadas por divulgações de convergência para as normas internacionais (IAS/IFRS)" : ""}, respeitando as características de relevância e fiabilidade, os pressupostos da continuidade e do acréscimo, e os princípios da consistência, materialidade (10% Activo / 5% Proveitos), não compensação de saldos e comparabilidade. Não foram praticadas derrogações às disposições do PGCA.\n2.2 Bases de valorimetria: Adopta-se o custo histórico como base global. A moeda funcional e de apresentação é o ${co.defaultCurrency} (Kwanza Angolano). Saldos monetários em moeda estrangeira são convertidos às taxas de referência do BNA (${ctx.latestUsdRate ? `USD/AOA=${(ctx.latestUsdRate.rateToAoaMicro / 1_000_000).toFixed(2)}` : "USD s/ registo"}${ctx.latestEurRate ? ` · EUR/AOA=${(ctx.latestEurRate.rateToAoaMicro / 1_000_000).toFixed(2)}` : ""}).\n2.2.1 Critérios específicos: Imobilizações corpóreas/incorpóreas ao custo deduzido de amortizações (quotas constantes, DP n.º 207/15); existências ao menor entre custo e valor realizável líquido; contas a receber ao custo histórico ou valor de realização (líquido de provisões conta 38); contas a pagar ao custo histórico; rédito reconhecido na transferência de riscos/controlo e prestação de serviços na medida do acabamento; Imposto Industrial apurado em regime ${co.regimeImpostoIndustrial} à taxa nominal de ${nominalRate}% sobre o lucro tributável.`,
      tables: [],
    },
    {
      num: 3,
      title: "Alterações nas políticas contabilísticas",
      pgcaRef: "PGCA Nota 3 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 8"],
      category: "INTRODUCAO",
      hasActivity: true,
      isMaterial: true,
      autoContent: "Durante o exercício não se verificaram alterações materiais nas políticas contabilísticas face ao período precedente que afectem a comparabilidade das demonstrações financeiras. Eventuais revisões de estimativas (vidas úteis, provisões e imparidades) seguem aplicação prospectiva, e correcções de erros fundamentais são tratadas de acordo com o PGCA e a IAS 8.",
      tables: [],
    },

    // ================= NOTAS AO BALANÇO (4–21) =================
    {
      num: 4,
      title: "Imobilizado corpóreo",
      pgcaRef: "PGCA 11, 14.1, 14.7 e 18.1",
      ifrsRefs: ["IAS 16", "IAS 36"],
      category: "BALANCO",
      hasActivity: findBs("ANC.1") !== 0 || findBsPri("ANC.1") !== 0 || ctx.assetsCount > 0,
      isMaterial: isBsMaterial(findBs("ANC.1"), findBsPri("ANC.1")),
      autoContent: `Valor líquido contabilístico em ${ctx.endDate}: ${formatKz(findBs("ANC.1"))}${fmtVarSuffix(findBs("ANC.1"), findBsPri("ANC.1"))}. Ficheiro de imobilizado com ${ctx.assetsCount} bem(ns), custo bruto de ${formatKz(ctx.totalAcquisitionCost)} e amortizações acumuladas de ${formatKz(ctx.totalAccumDepr)}, segundo taxas máximas do Decreto Presidencial n.º 207/15.${ctx.totalExcessDepr > 0 ? ` Excesso de amortização não aceite fiscalmente acumulado: ${formatKz(ctx.totalExcessDepr)} (acrescer no Modelo 1 II).` : ""}`,
      tables: n4Tables,
    },
    {
      num: 5,
      title: "Imobilizado incorpóreo",
      pgcaRef: "PGCA 12, 14.2, 14.8 e 18.2",
      ifrsRefs: ["IAS 38"],
      category: "BALANCO",
      hasActivity: findBs("ANC.2") !== 0 || findBsPri("ANC.2") !== 0,
      isMaterial: isBsMaterial(findBs("ANC.2"), findBsPri("ANC.2")),
      autoContent: `Valor líquido das imobilizações incorpóreas (software, licenças, patentes, propriedade industrial e trespasses) em ${ctx.endDate}: ${formatKz(findBs("ANC.2"))}${fmtVarSuffix(findBs("ANC.2"), findBsPri("ANC.2"))}. Amortizadas pelo método das quotas constantes (DP n.º 207/15 / IAS 38).`,
      tables: n5Tables,
    },
    {
      num: 6,
      title: "Investimentos em filiais e associadas",
      pgcaRef: "PGCA 13.1, 13.2, 19.1 e 19.2",
      ifrsRefs: ["IAS 28", "IFRS 10"],
      category: "BALANCO",
      hasActivity: findBs("ANC.3") !== 0 || findBsPri("ANC.3") !== 0,
      isMaterial: isBsMaterial(findBs("ANC.3"), findBsPri("ANC.3")),
      autoContent: `Saldo líquido de investimentos em empresas subsidiárias e associadas em ${ctx.endDate}: ${formatKz(findBs("ANC.3"))}${fmtVarSuffix(findBs("ANC.3"), findBsPri("ANC.3"))}. Avaliados ao custo histórico deduzido de eventuais provisões para declínios não temporários de valor (19.1 / 19.2).`,
      tables: n6Tables,
    },
    {
      num: 7,
      title: "Outros activos financeiros",
      pgcaRef: "PGCA 13.3–13.9, 14.9, 18.3 e 19.3–19.9",
      ifrsRefs: ["IFRS 9", "IAS 40"],
      category: "BALANCO",
      hasActivity: findBs("ANC.4") !== 0 || findBsPri("ANC.4") !== 0,
      isMaterial: isBsMaterial(findBs("ANC.4"), findBsPri("ANC.4")),
      autoContent: `Outros investimentos financeiros (outras empresas, investimentos em imóveis e fundos) líquidos de amortizações/provisões em ${ctx.endDate}: ${formatKz(findBs("ANC.4"))}${fmtVarSuffix(findBs("ANC.4"), findBsPri("ANC.4"))}.`,
      tables: n7Tables,
    },
    {
      num: 8,
      title: "Existências",
      pgcaRef: "PGCA Classe 2 (21–29)",
      ifrsRefs: ["IAS 2"],
      category: "BALANCO",
      hasActivity: findBs("AC.1") !== 0 || findBsPri("AC.1") !== 0 || ctx.invItemsCount > 0,
      isMaterial: isBsMaterial(findBs("AC.1"), findBsPri("AC.1")),
      autoContent: `Saldo líquido de existências em ${ctx.endDate}: ${formatKz(findBs("AC.1"))}${fmtVarSuffix(findBs("AC.1"), findBsPri("AC.1"))}. Mapa de inventários (Circular 05/2026) com ${ctx.invItemsCount} artigo(s) valorizado(s) num total de ${formatKz(ctx.totalInvCatalogMinor)}. Valorimetria pelo menor entre o custo histórico e o valor realizável líquido.`,
      tables: n8Tables,
    },
    {
      num: 9,
      title: "Outros activos não correntes e contas a receber",
      pgcaRef: "PGCA 31, 32.9, 34, 35, 36, 37.1–37.3, 37.7–37.9 e 38",
      ifrsRefs: ["IFRS 9", "IAS 1"],
      category: "BALANCO",
      hasActivity:
        n9TotalGross !== 0 || n9TotalProv !== 0 || n9TotalNetPri !== 0 || findBs("ANC.5") !== 0 || findBs("AC.2") !== 0,
      isMaterial: isBsMaterial(n9TotalNet, n9TotalNetPri),
      autoContent: `Total combinado em ${ctx.endDate}: ${formatKz(n9TotalNet)}${fmtVarSuffix(n9TotalNet, n9TotalNetPri)} — composto por Outros activos não correntes (${formatKz(n9AncRow.net)}, Balanço ANC.5) e Contas a receber correntes (${formatKz(curNetSum)}, Balanço AC.2). Detalhe por natureza (líquido de provisões 38): Clientes ${formatKz(n9ClientesTotal)} (${ctx.customersCount} registado(s)); Fornecedores devedores/adiantamentos ${formatKz(n9FornDev)}; Estado a recuperar (IVA/crédito fiscal/outros) ${formatKz(n9EstadoDev)}; Participantes/participadas ${formatKz(n9PartDev)}; Pessoal ${formatKz(n9PessoalDev)}; Outros devedores ${formatKz(n9OutrosDev)}. Provisões acumuladas para cobranças duvidosas (conta 38): ${formatKz(Math.abs(n9TotalProv))}. Por respeito ao princípio da não compensação de saldos (Dec. n.º 82/01), saldos credores de clientes (${formatKz(n9ClientesCredores)}) não são deduzidos aqui e figuram na Nota 20 (Contas a pagar).${n9DuvidososAlert}`,
      tables: n9Tables,
    },
    {
      num: 10,
      title: "Disponibilidades",
      pgcaRef: "PGCA Classe 4 (41–45, 48 e 49)",
      ifrsRefs: ["IAS 7"],
      category: "BALANCO",
      hasActivity: findBs("AC.3") !== 0 || findBsPri("AC.3") !== 0,
      isMaterial: isBsMaterial(findBs("AC.3"), findBsPri("AC.3")),
      autoContent: `Saldo líquido de disponibilidades (caixa, depósitos bancários, títulos negociáveis e contas transitórias de tesouraria) em ${ctx.endDate}: ${formatKz(findBs("AC.3"))}${fmtVarSuffix(findBs("AC.3"), findBsPri("AC.3"))}. Os saldos em moeda estrangeira são convertidos à taxa de câmbio de referência do BNA. Os descobertos bancários constam no Passivo corrente (Nota 15) sem compensação.`,
      tables: n10Tables,
    },
    {
      num: 11,
      title: "Outros activos correntes",
      pgcaRef: "PGCA 37.4 (Encargos a repartir por períodos futuros)",
      ifrsRefs: ["IAS 1"],
      category: "BALANCO",
      hasActivity: findBs("AC.4") !== 0 || findBsPri("AC.4") !== 0,
      isMaterial: isBsMaterial(findBs("AC.4"), findBsPri("AC.4")),
      autoContent: `Encargos já pagos/facturados cuja imputação económica respeita a períodos futuros (conta 37.4): ${formatKz(findBs("AC.4"))}${fmtVarSuffix(findBs("AC.4"), findBsPri("AC.4"))}. Reconhecidos pelo princípio do acréscimo.`,
      tables: buildSubaccountTable(
        "Encargos a Repartir por Períodos Futuros (37.4)",
        curSnaps,
        priSnaps,
        (s) => matchesPrefix(s.code, ["37.4"]) && isDebitBal(s),
        "DEBIT_NET"
      ),
    },
    {
      num: 12,
      title: "Capital",
      pgcaRef: "PGCA 51–54",
      ifrsRefs: ["IAS 1.79"],
      category: "BALANCO",
      hasActivity: findBs("CP.1") !== 0 || findBsPri("CP.1") !== 0,
      isMaterial: isBsMaterial(findBs("CP.1"), findBsPri("CP.1")),
      autoContent: `Capital social realizado, acções/quotas próprias, prémios de emissão e prestações suplementares em ${ctx.endDate}: ${formatKz(findBs("CP.1"))}${fmtVarSuffix(findBs("CP.1"), findBsPri("CP.1"))}.`,
      tables: [
        ...(n12Moves ? [n12Moves] : []),
        ...buildSubaccountTable(
          "Subcontas de Capital (51–54)",
          curSnaps,
          priSnaps,
          (s) => matchesPrefix(s.code, ["51", "52", "53", "54"]),
          "CREDIT_NET"
        ),
      ],
    },
    {
      num: 13,
      title: "Reservas",
      pgcaRef: "PGCA 55–59",
      ifrsRefs: ["IAS 1.106"],
      category: "BALANCO",
      hasActivity: findBs("CP.2") !== 0 || findBsPri("CP.2") !== 0,
      isMaterial: isBsMaterial(findBs("CP.2"), findBsPri("CP.2")),
      autoContent: `Reservas legais, de reavaliação, com fins especiais e livres em ${ctx.endDate}: ${formatKz(findBs("CP.2"))}${fmtVarSuffix(findBs("CP.2"), findBsPri("CP.2"))}.`,
      tables: [
        ...(n13Moves ? [n13Moves] : []),
        ...buildSubaccountTable(
          "Subcontas de Reservas (55–59)",
          curSnaps,
          priSnaps,
          (s) => matchesPrefix(s.code, ["55", "56", "57", "58", "59"]),
          "CREDIT_NET"
        ),
      ],
    },
    {
      num: 14,
      title: "Resultados transitados",
      pgcaRef: "PGCA Conta 81",
      ifrsRefs: ["IAS 1.106"],
      category: "BALANCO",
      hasActivity: findBs("CP.3") !== 0 || findBsPri("CP.3") !== 0,
      isMaterial: isBsMaterial(findBs("CP.3"), findBsPri("CP.3")),
      autoContent: `Resultados acumulados de exercícios anteriores (conta 81) em ${ctx.endDate}: ${formatKz(findBs("CP.3"))}${fmtVarSuffix(findBs("CP.3"), findBsPri("CP.3"))}.`,
      tables: [
        ...(n14Moves ? [n14Moves] : []),
        ...buildSubaccountTable(
          "Resultados Transitados por Exercício (81)",
          curSnaps,
          priSnaps,
          (s) => matchesPrefix(s.code, ["81"]),
          "CREDIT_NET"
        ),
      ],
    },
    {
      num: 15,
      title: "Empréstimos de médio e longo prazos e respectiva parte corrente",
      pgcaRef: "PGCA 33 e descobertos 41–48",
      ifrsRefs: ["IFRS 9", "IFRS 7"],
      category: "BALANCO",
      hasActivity: findBs("PNC.1") !== 0 || findBs("PC.2") !== 0 || findBsPri("PNC.1") !== 0 || findBsPri("PC.2") !== 0,
      isMaterial: isBsMaterial(findBs("PNC.1") + findBs("PC.2"), findBsPri("PNC.1") + findBsPri("PC.2")),
      autoContent: `Empréstimos de médio e longo prazo (Balanço PNC.1): ${formatKz(findBs("PNC.1"))}${fmtVarSuffix(findBs("PNC.1"), findBsPri("PNC.1"))}. Empréstimos de curto prazo, parte corrente e descobertos bancários (Balanço PC.2): ${formatKz(findBs("PC.2"))}${fmtVarSuffix(findBs("PC.2"), findBsPri("PC.2"))}.`,
      tables: n15Tables,
    },
    {
      num: 16,
      title: "Impostos diferidos",
      pgcaRef: "PGCA 34.1.9 / Modelo 1 CII",
      ifrsRefs: ["IAS 12"],
      category: "BALANCO",
      hasActivity: findBs("PNC.2") !== 0 || ctx.totalExcessDepr > 0 || ctx.totalLossRemaining > 0,
      isMaterial: isBsMaterial(findBs("PNC.2") + deferredTaxAssetMinor, findBsPri("PNC.2")),
      autoContent: `Passivos por impostos diferidos registados no Balanço (34.1.9): ${formatKz(findBs("PNC.2"))}. Diferenças temporárias dedutíveis identificadas para efeitos de convergência IAS 12: excesso de amortizações acima das taxas do DP n.º 207/15 (${formatKz(ctx.totalExcessDepr)}) e prejuízos fiscais reportáveis activos (${formatKz(ctx.totalLossRemaining)}). Activo por Imposto Diferido estimado (25%): ${formatKz(deferredTaxAssetMinor)}, sujeito a teste de recuperabilidade em lucros tributáveis futuros (IAS 12.24).`,
      tables: [
        {
          title: "Conciliação de Impostos Diferidos (PGCA → IAS 12)",
          rows: [
            { code: "34.1.9", label: "Passivos por impostos diferidos no Balanço (PNC.2)", currentMinor: findBs("PNC.2"), priorMinor: findBsPri("PNC.2") },
            { code: "EXC_DEP", label: "Diferenças temporárias — Amortizações > DP 207/15", currentMinor: ctx.totalExcessDepr, priorMinor: 0 },
            { code: "PREJ", label: "Prejuízos fiscais reportáveis activos", currentMinor: ctx.totalLossRemaining, priorMinor: 0 },
            { code: "AID", label: "Activo por Imposto Diferido estimado (25%)", currentMinor: deferredTaxAssetMinor, priorMinor: 0, isTotal: true },
          ],
        },
      ],
    },
    {
      num: 17,
      title: "Provisões para pensões",
      pgcaRef: "PGCA Conta 39.1",
      ifrsRefs: ["IAS 19"],
      category: "BALANCO",
      hasActivity: findBs("PNC.3") !== 0 || findBsPri("PNC.3") !== 0,
      isMaterial: isBsMaterial(findBs("PNC.3"), findBsPri("PNC.3")),
      autoContent: `Provisões constituídas para benefícios pós-emprego / pensões (conta 39.1) em ${ctx.endDate}: ${formatKz(findBs("PNC.3"))}${fmtVarSuffix(findBs("PNC.3"), findBsPri("PNC.3"))}.`,
      tables: [
        ...(n17Moves ? [n17Moves] : []),
        ...buildSubaccountTable(
          "Subcontas de Provisões para Pensões (39.1)",
          curSnaps,
          priSnaps,
          (s) => matchesPrefix(s.code, ["39.1"]) && isCreditBal(s),
          "CREDIT_NET"
        ),
      ],
    },
    {
      num: 18,
      title: "Provisões para outros riscos e encargos",
      pgcaRef: "PGCA 39.2–39.9",
      ifrsRefs: ["IAS 37"],
      category: "BALANCO",
      hasActivity: findBs("PNC.4") !== 0 || findBsPri("PNC.4") !== 0,
      isMaterial: isBsMaterial(findBs("PNC.4"), findBsPri("PNC.4")),
      autoContent: `Provisões para processos judiciais, acidentes de trabalho, garantias dadas a clientes e outros riscos e encargos (contas 39.2–39.9) em ${ctx.endDate}: ${formatKz(findBs("PNC.4"))}${fmtVarSuffix(findBs("PNC.4"), findBsPri("PNC.4"))}. Reconhecidas apenas perante obrigação presente com saída provável de recursos (IAS 37).`,
      tables: [
        ...(n18Moves ? [n18Moves] : []),
        ...buildSubaccountTable(
          "Subcontas de Provisões para Outros Riscos (39.2–39.9)",
          curSnaps,
          priSnaps,
          (s) => matchesPrefix(s.code, ["39"]) && !matchesPrefix(s.code, ["39.1"]) && isCreditBal(s),
          "CREDIT_NET"
        ),
      ],
    },
    {
      num: 19,
      title: "Outros passivos não correntes",
      pgcaRef: "PGCA 37.1.9 (Médio e longo prazo)",
      ifrsRefs: ["IAS 1"],
      category: "BALANCO",
      hasActivity: findBs("PNC.5") !== 0 || findBsPri("PNC.5") !== 0,
      isMaterial: isBsMaterial(findBs("PNC.5"), findBsPri("PNC.5")),
      autoContent: `Outras obrigações não financeiras com vencimento superior a 12 meses em ${ctx.endDate}: ${formatKz(findBs("PNC.5"))}${fmtVarSuffix(findBs("PNC.5"), findBsPri("PNC.5"))}.`,
      tables: buildSubaccountTable(
        "Outros Passivos Não Correntes",
        curSnaps,
        priSnaps,
        (s) => matchesPrefix(s.code, ["37.1.9"]) && isCreditBal(s),
        "CREDIT_NET"
      ),
    },
    {
      num: 20,
      title: "Contas a pagar",
      pgcaRef: "PGCA 31.9, 32, 34, 35, 36 e 37 (saldos credores)",
      ifrsRefs: ["IFRS 9", "IAS 1"],
      category: "BALANCO",
      hasActivity: findBs("PC.1") !== 0 || findBsPri("PC.1") !== 0 || ctx.totalWithholdings > 0,
      isMaterial: isBsMaterial(findBs("PC.1"), findBsPri("PC.1")),
      autoContent: `Total de contas a pagar correntes (Balanço PC.1, sem compensação com saldos devedores da Nota 9): ${formatKz(findBs("PC.1"))}${fmtVarSuffix(findBs("PC.1"), findBsPri("PC.1"))}. Cadastro actual com ${ctx.suppliersCount} fornecedor(es).${ctx.totalWithholdings > 0 ? ` Retenções na fonte registadas no módulo fiscal: ${formatKz(ctx.totalWithholdings)}.` : ""} Inclui saldos credores/adiantamentos de clientes (${formatKz(n9ClientesCredores)}).`,
      tables: n20Tables,
    },
    {
      num: 21,
      title: "Outros passivos correntes",
      pgcaRef: "PGCA 37.5 (Encargos a pagar) e 37.6 (Proveitos a repartir)",
      ifrsRefs: ["IAS 1", "IFRS 15"],
      category: "BALANCO",
      hasActivity: findBs("PC.3") !== 0 || findBsPri("PC.3") !== 0,
      isMaterial: isBsMaterial(findBs("PC.3"), findBsPri("PC.3")),
      autoContent: `Encargos a pagar e proveitos a repartir por períodos futuros (contas 37.5 e 37.6) em ${ctx.endDate}: ${formatKz(findBs("PC.3"))}${fmtVarSuffix(findBs("PC.3"), findBsPri("PC.3"))}.`,
      tables: buildSubaccountTable(
        "Encargos a Pagar e Proveitos a Repartir (37.5 e 37.6)",
        curSnaps,
        priSnaps,
        (s) => matchesPrefix(s.code, ["37.5", "37.6"]) && isCreditBal(s),
        "CREDIT_NET"
      ),
    },

    // ================= NOTAS À DEMONSTRAÇÃO DE RESULTADOS (22–35) =================
    {
      num: 22,
      title: "Vendas",
      pgcaRef: "PGCA Conta 61",
      ifrsRefs: ["IFRS 15"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.61") !== 0 || findDrPri("DR.61") !== 0,
      isMaterial: isDrMaterial(findDr("DR.61"), findDrPri("DR.61")),
      autoContent: `Vendas líquidas de mercadorias, produtos acabados e sub-produtos (deduzidas de devoluções e descontos comerciais): ${formatKz(findDr("DR.61"))}${fmtVarSuffix(findDr("DR.61"), findDrPri("DR.61"))}. Rédito reconhecido no momento da transferência do controlo dos bens (IFRS 15).`,
      tables: buildSubaccountTable("Vendas (Conta 61)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["61"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 23,
      title: "Prestações de serviço",
      pgcaRef: "PGCA Conta 62",
      ifrsRefs: ["IFRS 15"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.62") !== 0 || findDrPri("DR.62") !== 0,
      isMaterial: isDrMaterial(findDr("DR.62"), findDrPri("DR.62")),
      autoContent: `Prestações de serviços principais e secundários (líquidas de descontos): ${formatKz(findDr("DR.62"))}${fmtVarSuffix(findDr("DR.62"), findDrPri("DR.62"))}. Volume de negócios agregado (Vendas + Serviços): ${formatKz(ctx.volumeNegociosMinor)}.`,
      tables: buildSubaccountTable("Prestações de Serviço (Conta 62)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["62"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 24,
      title: "Outros proveitos operacionais",
      pgcaRef: "PGCA Conta 63",
      ifrsRefs: ["IAS 20", "IFRS 15"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.63") !== 0 || findDrPri("DR.63") !== 0,
      isMaterial: isDrMaterial(findDr("DR.63"), findDrPri("DR.63")),
      autoContent: `Serviços suplementares, royalties, subsídios à exploração/investimento e outros proveitos operacionais (conta 63): ${formatKz(findDr("DR.63"))}${fmtVarSuffix(findDr("DR.63"), findDrPri("DR.63"))}.`,
      tables: buildSubaccountTable("Outros Proveitos Operacionais (63)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["63"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 25,
      title: "Variações nos produtos acabados e produtos em vias de fabrico",
      pgcaRef: "PGCA Conta 64",
      ifrsRefs: ["IAS 2"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.64") !== 0 || findDrPri("DR.64") !== 0,
      isMaterial: isDrMaterial(findDr("DR.64"), findDrPri("DR.64")),
      autoContent: `Variação nos inventários da produção própria (conta 64): ${formatKz(findDr("DR.64"))}${fmtVarSuffix(findDr("DR.64"), findDrPri("DR.64"))}.`,
      tables: buildSubaccountTable("Variações na Produção (64)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["64"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 26,
      title: "Trabalhos para a própria empresa",
      pgcaRef: "PGCA Conta 65",
      ifrsRefs: ["IAS 16", "IAS 38"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.65") !== 0 || findDrPri("DR.65") !== 0,
      isMaterial: isDrMaterial(findDr("DR.65"), findDrPri("DR.65")),
      autoContent: `Capitalização de trabalhos executados pela própria empresa para imobilizado ou encargos plurienais (conta 65): ${formatKz(findDr("DR.65"))}${fmtVarSuffix(findDr("DR.65"), findDrPri("DR.65"))}.`,
      tables: buildSubaccountTable("Trabalhos para a Própria Empresa (65)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["65"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 27,
      title: "Custo das mercadorias vendidas e das matérias consumidas",
      pgcaRef: "PGCA Conta 71",
      ifrsRefs: ["IAS 2"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.71") !== 0 || findDrPri("DR.71") !== 0,
      isMaterial: isDrMaterial(Math.abs(findDr("DR.71")), Math.abs(findDrPri("DR.71"))),
      autoContent: `Custo das mercadorias vendidas e das matérias-primas, subsidiárias e de consumo utilizadas (conta 71): ${formatKz(Math.abs(findDr("DR.71")))}${fmtVarSuffix(Math.abs(findDr("DR.71")), Math.abs(findDrPri("DR.71")))}.`,
      tables: buildSubaccountTable("CMVMC (Conta 71)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["71"]), "PERIOD_DEBIT_NET"),
    },
    {
      num: 28,
      title: "Custos com o pessoal",
      pgcaRef: "PGCA Conta 72",
      ifrsRefs: ["IAS 19"],
      category: "RESULTADOS",
      hasActivity: ctx.pessoalMinor !== 0 || ctx.activeEmployeesCount > 0,
      isMaterial: isDrMaterial(Math.abs(ctx.pessoalMinor), Math.abs(findDrPri("DR.72"))),
      autoContent: `Total de custos com o pessoal (conta 72): ${formatKz(ctx.pessoalMinor)}${fmtVarSuffix(Math.abs(ctx.pessoalMinor), Math.abs(findDrPri("DR.72")))}. Quadro activo com ${ctx.activeEmployeesCount} colaborador(es).${ctx.payrollGrossSum > 0 ? ` Folhas processadas no sistema: bruto ${formatKz(ctx.payrollGrossSum)}, IRT retido ${formatKz(ctx.payrollIrtSum)}, contribuições INSS (3% + 8%) ${formatKz(ctx.payrollInssSum)} (DP n.º 227/18).` : ""}`,
      tables: buildSubaccountTable("Custos com o Pessoal (72)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["72"]), "PERIOD_DEBIT_NET"),
    },
    {
      num: 29,
      title: "Amortizações",
      pgcaRef: "PGCA Conta 73",
      ifrsRefs: ["IAS 16", "IAS 38"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.73") !== 0 || findDrPri("DR.73") !== 0,
      isMaterial: isDrMaterial(Math.abs(findDr("DR.73")), Math.abs(findDrPri("DR.73"))),
      autoContent: `Dotações do exercício para amortizações de imobilizações corpóreas (73.1) e incorpóreas (73.2): ${formatKz(Math.abs(findDr("DR.73")))}${fmtVarSuffix(Math.abs(findDr("DR.73")), Math.abs(findDrPri("DR.73")))}.${ctx.totalExcessDepr > 0 ? ` Excesso de amortização acima das taxas fiscais máximas do DP n.º 207/15: ${formatKz(ctx.totalExcessDepr)}.` : ""}`,
      tables: buildSubaccountTable("Amortizações do Exercício (73)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["73"]), "PERIOD_DEBIT_NET"),
    },
    {
      num: 30,
      title: "Outros custos e perdas operacionais",
      pgcaRef: "PGCA Conta 75",
      ifrsRefs: ["IAS 1"],
      category: "RESULTADOS",
      hasActivity: findDr("DR.75") !== 0 || findDrPri("DR.75") !== 0,
      isMaterial: isDrMaterial(Math.abs(findDr("DR.75")), Math.abs(findDrPri("DR.75"))),
      autoContent: `Sub-contratos, fornecimentos e serviços de terceiros (FSE 75.2), impostos indirectos não dedutíveis (75.3), quotizações e outros custos operacionais (conta 75): ${formatKz(Math.abs(findDr("DR.75")))}${fmtVarSuffix(Math.abs(findDr("DR.75")), Math.abs(findDrPri("DR.75")))}.`,
      tables: buildSubaccountTable("Outros Custos Operacionais e FSE (75)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["75"]), "PERIOD_DEBIT_NET"),
    },
    {
      num: 31,
      title: "Resultados financeiros",
      pgcaRef: "PGCA Contas 66 e 76",
      ifrsRefs: ["IAS 21", "IFRS 7"],
      category: "RESULTADOS",
      hasActivity: finProv66 !== 0 || finCust76 !== 0,
      isMaterial: isDrMaterial(Math.abs(finProv66 - finCust76), Math.abs(findDrPri("DR.FIN"))),
      autoContent: `Proveitos e ganhos financeiros gerais (66): ${formatKz(finProv66)}. Custos e perdas financeiros gerais (76): ${formatKz(finCust76)}. Resultado financeiro líquido: ${formatKz(finProv66 - finCust76)}. Taxas de referência BNA: ${ctx.latestUsdRate ? `USD/AOA=${(ctx.latestUsdRate.rateToAoaMicro / 1_000_000).toFixed(2)} (${ctx.latestUsdRate.rateDate})` : "USD s/ registo"}${ctx.latestEurRate ? ` · EUR/AOA=${(ctx.latestEurRate.rateToAoaMicro / 1_000_000).toFixed(2)} (${ctx.latestEurRate.rateDate})` : ""}.`,
      tables: buildSubaccountTable("Resultados Financeiros (66 e 76)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["66", "76"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 32,
      title: "Resultados de filiais e associadas",
      pgcaRef: "PGCA Contas 67 e 77",
      ifrsRefs: ["IAS 28"],
      category: "RESULTADOS",
      hasActivity: filProv67 !== 0 || filCust77 !== 0,
      isMaterial: isDrMaterial(Math.abs(filProv67 - filCust77)),
      autoContent: `Proveitos de filiais e associadas (67): ${formatKz(filProv67)}. Custos e perdas (77): ${formatKz(filCust77)}. Resultado líquido: ${formatKz(filProv67 - filCust77)}.`,
      tables: buildSubaccountTable("Resultados de Filiais e Associadas (67 e 77)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["67", "77"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 33,
      title: "Resultados não operacionais",
      pgcaRef: "PGCA Contas 68 e 78",
      ifrsRefs: ["IAS 8", "IAS 1"],
      category: "RESULTADOS",
      hasActivity: nopProv68 !== 0 || nopCust78 !== 0,
      isMaterial: isDrMaterial(Math.abs(nopProv68 - nopCust78)),
      autoContent: `Outros proveitos e ganhos não operacionais (68): ${formatKz(nopProv68)}. Outros custos e perdas não operacionais (78): ${formatKz(nopCust78)}. Resultado não operacional líquido: ${formatKz(nopProv68 - nopCust78)}.`,
      tables: buildSubaccountTable("Resultados Não Operacionais (68 e 78)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["68", "78"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 34,
      title: "Resultados extraordinários",
      pgcaRef: "PGCA Contas 69, 79 e 87.2",
      ifrsRefs: ["IAS 1.87"],
      category: "RESULTADOS",
      hasActivity: extProv69 !== 0 || extCust79 !== 0,
      isMaterial: isDrMaterial(Math.abs(extProv69 - extCust79)),
      autoContent: `Proveitos extraordinários (69): ${formatKz(extProv69)}. Custos e perdas extraordinários (79): ${formatKz(extCust79)}. Resultado extraordinário antes de imposto: ${formatKz(extProv69 - extCust79)}. Nota: as normas IAS/IFRS (IAS 1.87) não admitem a classificação separada de rubricas extraordinárias na demonstração de resultados.`,
      tables: buildSubaccountTable("Resultados Extraordinários (69, 79 e 87.2)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["69", "79", "87.2"]), "PERIOD_CREDIT_NET"),
    },
    {
      num: 35,
      title: "Imposto sobre o rendimento",
      pgcaRef: "PGCA Contas 87 e 88 / Modelo 1 CII",
      ifrsRefs: ["IAS 12"],
      category: "RESULTADOS",
      hasActivity: ctx.raiMinor !== 0 || ctx.impostoLucroMinor !== 0 || ctx.resultadoLiquidoMinor !== 0,
      isMaterial: isDrMaterial(Math.abs(ctx.impostoLucroMinor)) || isBsMaterial(Math.abs(ctx.resultadoLiquidoMinor)),
      autoContent: `Resultado Antes de Impostos (RAI): ${formatKz(ctx.raiMinor)}. Imposto sobre o rendimento contabilizado (conta 87): ${formatKz(ctx.impostoLucroMinor)} (taxa efectiva ${effectiveTaxRatePct}% vs taxa nominal ${nominalRate}%). Resultado Líquido do Período: ${formatKz(ctx.resultadoLiquidoMinor)}.${ctx.indFilingCollectedMinor !== null ? ` Declaração Modelo 1 (${ctx.fiscalYear}) calculada com colecta de ${formatKz(ctx.indFilingCollectedMinor)}.` : " Recomenda-se o apuramento anual do Imposto Industrial (Modelo 1)."}`,
      tables: [
        {
          title: "Conciliação da Taxa Efectiva de Imposto Industrial",
          rows: [
            { code: "RAI", label: "Resultado Antes de Impostos", currentMinor: ctx.raiMinor, priorMinor: findDrPri("DR.RAI") },
            { code: "IMP_NOM", label: `Imposto esperado à taxa nominal (${nominalRate}%)`, currentMinor: Math.round((Math.max(0, ctx.raiMinor) * nominalRate) / 100), priorMinor: 0 },
            { code: "IMP_87", label: "Imposto corrente contabilizado (conta 87)", currentMinor: ctx.impostoLucroMinor, priorMinor: Math.abs(findDrPri("DR.87")) },
            { code: "EXC_DEP", label: "Acréscimo fiscal — Amortizações > DP 207/15", currentMinor: ctx.totalExcessDepr, priorMinor: 0 },
            { code: "PREJ", label: "Prejuízos fiscais reportáveis activos", currentMinor: ctx.totalLossRemaining, priorMinor: 0 },
            { code: "RL", label: "Resultado Líquido do Exercício", currentMinor: ctx.resultadoLiquidoMinor, priorMinor: findDrPri("DR.RL"), isTotal: true },
          ],
        },
        ...buildSubaccountTable("Contas de Imposto e Resultados (82–88)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["82", "83", "84", "85", "86", "87", "88"]), "PERIOD_CREDIT_NET"),
      ],
    },

    // ================= OUTRAS NOTAS (36–42) =================
    {
      num: 36,
      title: "Responsabilidades assumidas e não reflectidas no passivo",
      pgcaRef: "PGCA Nota 36 (Classe 0 / garantias)",
      ifrsRefs: ["IAS 37", "IFRS 16"],
      category: "OUTRAS",
      hasActivity: curSnaps.some((s) => s.classCode === "0" && s.closingNetMinor !== 0),
      isMaterial: false,
      autoContent: "Garantias prestadas, avales, fianças, compromissos contratuais de investimento e responsabilidades por locações operacionais ainda não reflectidos no passivo patrimonial deverão ser divulgados nesta nota pelo órgão de gestão.",
      tables: buildSubaccountTable("Contas de Ordem (Classe 0)", curSnaps, priSnaps, (s) => s.classCode === "0", "DEBIT_NET"),
    },
    {
      num: 37,
      title: "Contingências",
      pgcaRef: "PGCA Nota 37 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 37"],
      category: "OUTRAS",
      hasActivity: false,
      isMaterial: false,
      autoContent: "A administração declara não ter conhecimento de activos ou passivos contingentes fiscais, laborais ou judiciais materiais que não estejam já reflectidos ou provisionados na conta 39 (Provisões para outros riscos e encargos — Nota 18).",
      tables: [],
    },
    {
      num: 38,
      title: "Acontecimentos ocorridos após a data de Balanço",
      pgcaRef: "PGCA Nota 38 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 10"],
      category: "OUTRAS",
      hasActivity: false,
      isMaterial: false,
      autoContent: `Entre a data de referência do Balanço (${ctx.endDate}) e a data de aprovação das presentes demonstrações financeiras não ocorreram acontecimentos materiais que exijam ajustamento aos valores divulgados ou divulgação complementar relevante.`,
      tables: [],
    },
    {
      num: 39,
      title: "Auxílios de Governo e outras entidades",
      pgcaRef: "PGCA 34.8, 63.3, 63.4 e 69.5",
      ifrsRefs: ["IAS 20"],
      category: "OUTRAS",
      hasActivity: subs348 !== 0 || subs633 !== 0 || subs695 !== 0 || Boolean(co.aipexZone && co.aipexZone !== "NONE"),
      isMaterial: isDrMaterial(Math.abs(subs633 + subs695)) || isBsMaterial(Math.abs(subs348)),
      autoContent: `Subsídios a preços a receber (34.8): ${formatKz(subs348)}. Subsídios à exploração e a investimento reconhecidos em proveitos (63.3 / 63.4): ${formatKz(subs633)}. Subsídios extraordinários (69.5): ${formatKz(subs695)}.${co.aipexZone && co.aipexZone !== "NONE" ? ` Benefícios fiscais/incentivos de investimento aplicáveis à Zona AIPEX ${co.aipexZone}.` : ""}`,
      tables: buildSubaccountTable("Subsídios e Auxílios (34.8, 63.3, 63.4, 69.5)", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["34.8", "63.3", "63.4", "69.5"]), "CREDIT_NET"),
    },
    {
      num: 40,
      title: "Transacções com empresas do grupo",
      pgcaRef: "PGCA 35, 13.1/13.2, 67/77 e 72.1",
      ifrsRefs: ["IAS 24"],
      category: "OUTRAS",
      hasActivity: sociosBal !== 0 || boardRemun !== 0 || filProv67 !== 0 || filCust77 !== 0,
      isMaterial: isBsMaterial(Math.abs(sociosBal)) || isDrMaterial(Math.abs(boardRemun)),
      autoContent: `Saldo líquido com sócios, accionistas e empresas participadas (conta 35): ${formatKz(sociosBal)}. Remunerações dos órgãos sociais no período (conta 72.1): ${formatKz(boardRemun)}. Proveitos/custos com filiais e associadas (67/77): ${formatKz(filProv67 - filCust77)}.`,
      tables: buildSubaccountTable("Saldos e Remunerações — Partes Relacionadas", curSnaps, priSnaps, (s) => matchesPrefix(s.code, ["35", "72.1"]), "DEBIT_NET"),
    },
    {
      num: 41,
      title: "Informações exigidas por diplomas legais",
      pgcaRef: "PGCA Nota 41 (AGT / INSS / OCPCA)",
      ifrsRefs: ["IAS 1"],
      category: "OUTRAS",
      hasActivity: true,
      isMaterial: false,
      autoContent: `Cumprimento legal e fiscal em Angola (${ctx.fiscalYear}): ficheiro SAF-T (AO) validado segundo XSD 1.01_01; mapa de inventários conforme Circular n.º 05/2026 (${ctx.invItemsCount} artigo(s)); tabela de amortizações conforme DP n.º 207/15 (${ctx.assetsCount} bem(ns)); retenções na fonte acumuladas no módulo fiscal: ${formatKz(ctx.totalWithholdings)}; contribuições INSS (3%+8%) processadas: ${formatKz(ctx.payrollInssSum)}. Contabilista responsável: ${co.accountantName || "a designar"}${co.ocpcaNumber ? ` (OCPCA n.º ${co.ocpcaNumber})` : ""}.`,
      tables: [],
    },
    {
      num: 42,
      title: "Outras informações consideradas relevantes",
      pgcaRef: "PGCA Nota 42 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 1.112"],
      category: "OUTRAS",
      hasActivity: false,
      isMaterial: false,
      autoContent: "Quaisquer outras divulgações julgadas relevantes pela Administração ou pelo Contabilista Certificado para uma compreensão verdadeira e apropriada da posição financeira e dos resultados da entidade podem ser inseridas nesta nota.",
      tables: [],
    },

    // ================= NOTAS SOBRE FLUXOS DE CAIXA (43–49) =================
    {
      num: 43,
      title: "Políticas adoptadas (Fluxos de Caixa)",
      pgcaRef: "PGCA Nota 43 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 7"],
      category: "FLUXOS_CAIXA",
      hasActivity: true,
      isMaterial: true,
      autoContent: "A Demonstração de Fluxos de Caixa é preparada em conformidade com o Decreto n.º 82/01 (e IAS 7), podendo ser apresentada pelo Método Directo ou Indirecto. Consideram-se Caixa e Equivalentes de Caixa os saldos em Caixa (45), Depósitos à Ordem (43), Depósitos a Prazo de curto prazo (42), Outros Depósitos (44) e Contas Transitórias de Tesouraria (48), líquidos de eventuais descobertos bancários exigíveis à vista.",
      tables: [],
    },
    {
      num: 44,
      title: "Alterações nas políticas (Fluxos de Caixa)",
      pgcaRef: "PGCA Nota 44 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 7", "IAS 8"],
      category: "FLUXOS_CAIXA",
      hasActivity: false,
      isMaterial: false,
      autoContent: "Não ocorreram alterações nos critérios de classificação ou na definição de caixa e equivalentes de caixa face ao exercício anterior.",
      tables: [],
    },
    {
      num: 45,
      title: "Alienações de filiais e associadas",
      pgcaRef: "PGCA Nota 45 (DFC Investimento)",
      ifrsRefs: ["IAS 7.39"],
      category: "FLUXOS_CAIXA",
      hasActivity: imobInvestAli !== 0,
      isMaterial: isBsMaterial(imobInvestAli),
      autoContent: imobInvestAli !== 0
        ? `Reduções / alienações contabilizadas em empresas subsidiárias e associadas (13.1/13.2) no período: ${formatKz(imobInvestAli)}.`
        : "Não ocorreram alienações de filiais ou associadas durante o período.",
      tables: [],
    },
    {
      num: 46,
      title: "Aquisições de filiais e associadas",
      pgcaRef: "PGCA Nota 46 (DFC Investimento)",
      ifrsRefs: ["IAS 7.39"],
      category: "FLUXOS_CAIXA",
      hasActivity: imobInvestAqu !== 0,
      isMaterial: isBsMaterial(imobInvestAqu),
      autoContent: imobInvestAqu !== 0
        ? `Aumentos / aquisições contabilizadas em empresas subsidiárias e associadas (13.1/13.2) no período: ${formatKz(imobInvestAqu)}.`
        : "Não ocorreram aquisições de filiais ou associadas durante o período.",
      tables: [],
    },
    {
      num: 47,
      title: "Caixa e equivalentes de caixa",
      pgcaRef: "PGCA 42, 43, 44, 45 e 48 (DFC)",
      ifrsRefs: ["IAS 7.45"],
      category: "FLUXOS_CAIXA",
      hasActivity:
        ctx.cashFlowSummary.openingCashMinor !== 0 ||
        ctx.cashFlowSummary.closingCashMinor !== 0 ||
        ctx.cashBreakdown.length > 0,
      isMaterial: true,
      autoContent: `Saldo no início do período: ${formatKz(ctx.cashFlowSummary.openingCashMinor)}. Variação líquida do período: ${formatKz(ctx.cashFlowSummary.netCashVariationMinor, { signed: true })} (Operacional: ${formatKz(ctx.cashFlowSummary.fluxoOperacionalMinor, { signed: true })} · Investimento: ${formatKz(ctx.cashFlowSummary.fluxoInvestimentoMinor, { signed: true })} · Financiamento: ${formatKz(ctx.cashFlowSummary.fluxoFinanciamentoMinor, { signed: true })}). Saldo de fecho: ${formatKz(ctx.cashFlowSummary.closingCashMinor)}.`,
      tables: n47Tables,
    },
    {
      num: 48,
      title: "Operações não efectuadas por caixa e seus equivalentes",
      pgcaRef: "PGCA Nota 48 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 7.43"],
      category: "FLUXOS_CAIXA",
      hasActivity: false,
      isMaterial: false,
      autoContent: "Transacções de investimento ou financiamento que não tenham envolvido movimentação imediata de caixa (por exemplo, aumentos de capital em espécie, compensações de créditos/dívidas ou aquisição de bens por locação financeira) são excluídas da DFC e divulgadas nesta nota.",
      tables: [],
    },
    {
      num: 49,
      title: "Outras informações necessárias à compreensão da demonstração de fluxos de caixa",
      pgcaRef: "PGCA Nota 49 (Dec. n.º 82/01)",
      ifrsRefs: ["IAS 7.50"],
      category: "FLUXOS_CAIXA",
      hasActivity: true,
      isMaterial: false,
      autoContent: ctx.cashFlowSummary.isReconciled
        ? `A Demonstração de Fluxos de Caixa encontra-se integralmente reconciliada com a variação de Caixa e Equivalentes (diferença: 0,00 Kz).`
        : `Existe uma diferença residual de ${formatKz(ctx.cashFlowSummary.reconciliationDiffMinor, { signed: true })} entre os fluxos classificados e a variação líquida de caixa. Recomenda-se rever lançamentos manuais ou mistos no período.`,
      tables: [],
    },
  ];

  if (ctx.framework === "PGCA_IFRS") {
    specs.push(
      {
        num: 50,
        title: "Convergência PGCA → IAS/IFRS e hiperinflação (IAS 29)",
        pgcaRef: "PGCA (Dec. n.º 82/01) ↔ IAS/IFRS",
        ifrsRefs: ["IFRS 1", "IAS 29"],
        category: "IFRS",
        hasActivity: true,
        isMaterial: true,
        autoContent: "Para efeitos de reporte internacional, grupo económico ou auditoria externa, as presentes demonstrações financeiras PGCA devem ser analisadas conjuntamente com o mapa de reconciliação PGCA → IAS/IFRS disponível no separador \"Normas IAS/IFRS\". Em contexto de inflação acumulada elevada em Angola, a aplicabilidade da IAS 29 (Reexpressão Monetária de Economias Hiperinflacionárias) deve ser avaliada face à orientação anual da OCPCA e da CMC.",
        tables: [],
      },
      {
        num: 51,
        title: "Instrumentos financeiros, perdas de crédito esperadas e gestão de risco",
        pgcaRef: "PGCA Classes 3 e 4 / Provisões 38",
        ifrsRefs: ["IFRS 9", "IFRS 7"],
        category: "IFRS",
        hasActivity: n9TotalGross !== 0 || findBs("AC.3") !== 0,
        isMaterial: isBsMaterial(n9TotalNet + findBs("AC.3")),
        autoContent: `Exposição bruta de contas a receber: ${formatKz(n9TotalGross)} (provisões PGCA conta 38: ${formatKz(Math.abs(n9TotalProv))}). Disponibilidades em caixa e bancos: ${formatKz(findBs("AC.3"))}. Na transição para a IFRS 9, a entidade deve aplicar o modelo simplificado de perdas de crédito esperadas (ECL) ao longo da vida dos activos comerciais e gerir riscos de crédito, liquidez e taxa de câmbio (KZ/USD/EUR).`,
        tables: [],
      },
      {
        num: 52,
        title: "Locações (IFRS 16) e divulgações complementares internacionais",
        pgcaRef: "PGCA 75.2 (Rendas e alugueres)",
        ifrsRefs: ["IFRS 16", "IAS 36"],
        category: "IFRS",
        hasActivity: sumNet(curSnaps, (s) => matchesPrefix(s.code, ["75.2"]), "PERIOD_DEBIT_NET") !== 0,
        isMaterial: false,
        autoContent: "Sob o PGCA, os encargos com rendas e locações operacionais são reconhecidos linearmente em custos do período (conta 75.2). Em reporte completo IAS/IFRS (IFRS 16), contratos de locação com prazo superior a 12 meses exigem o reconhecimento de um Activo de Direito de Uso (ROU) e correspondente Passivo de Locação no Balanço.",
        tables: [],
      }
    );
  }

  return specs;
}
