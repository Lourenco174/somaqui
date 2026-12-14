import crypto from "crypto";
import fs from "fs";
import path from "path";

export type PgcAccountType =
  | "ASSET"
  | "LIABILITY"
  | "EQUITY"
  | "REVENUE"
  | "EXPENSE"
  | "RESULT"
  | "MIXED";

export type PgcNormalBalance = "DEBIT" | "CREDIT" | "MIXED";

export interface ExtractedPgcAccount {
  code: string;
  rawCode: string;
  name: string;
  rawName: string;
  classCode: string; // "1" .. "8"
  level: number; // 1 = Classe, 2 = Conta principal (2 dígitos), 3+ = Subcontas
  parentCode: string | null;
  type: PgcAccountType;
  normalBalance: PgcNormalBalance;
  isGroupCandidate: boolean;
  isOfficial: true;
  isIvaExtension: boolean;
  isPlaceholderTemplate: boolean;
  sourceDiploma: string;
  sourceSection: string;
  sourceLine: number;
  hasSourceException: boolean;
  sourceExceptionNote: string | null;
  notes: string;
}

export interface SourceExceptionRecord {
  kind:
    | "DUPLICATE_CODE_IN_SOURCE"
    | "MALFORMED_CODE_SPACING"
    | "WRONG_PREFIX_TYPO"
    | "OCR_OR_SPELLING_VARIANT"
    | "OUT_OF_ORDER_CODE"
    | "NUMBERING_GAP"
    | "RESERVED_BLANK_CODE"
    | "IDENTICAL_SIBLING_TITLE"
    | "MISSING_PARENT"
    | "SUMMARY_DETAIL_TITLE_DIFF";
  rawLine: number;
  rawCode: string;
  normalizedCode: string;
  rawText: string;
  resolution: string;
  requiresAccountantReview: boolean;
}

export interface PgcCatalogDataset {
  versionCode: string;
  name: string;
  countryCode: "AO";
  scope: "COMMERCIAL_AND_PUBLIC_ENTERPRISES";
  excludedSectors: string[];
  excludedDiplomas: string[];
  sourceDiploma: string;
  sourceUrl: string;
  sourceHtmlSha256: string;
  sourceTextSha256: string;
  secondarySourceUrl: string;
  secondarySourceStatus: string;
  consultedAt: string;
  effectiveDate: string;
  validationStatus: "PENDING_PROFESSIONAL_REVIEW";
  includesClass0: false;
  includesClass9: false;
  totalAccounts: number;
  classCounts: Record<string, number>;
  levelCounts: Record<string, number>;
  exceptionCount: number;
  exceptions: SourceExceptionRecord[];
  accounts: ExtractedPgcAccount[];
}

const SOURCE_HTML_SHA256 =
  "4559DAFF46A793CF2214482267CB8F6D28E6A6D3F6993A37A6364F6B3145B0CF";
const SOURCE_URL =
  "https://angolex.com/paginas/decreto-presidencial/plano-geral-de-contabilidade-angolano-82a-01a.html";
const SECONDARY_SOURCE_URL =
  "https://cooperativas.gov.ao/wp-content/uploads/2021/01/Plano-Geral-Contabilidade_IVA_actualizado-com-o-IVA.pdf";
const CONSULTED_AT = "2026-12-15";

const CLASS_NAMES_EXPECTED: Record<string, string> = {
  "1": "Meios fixos e investimentos",
  "2": "Existências",
  "3": "Terceiros",
  "4": "Meios monetários",
  "5": "Capital e reservas",
  "6": "Proveitos e ganhos por natureza",
  "7": "Custos e perdas por natureza",
  "8": "Resultados",
};

/**
 * Classificação contabilística conservadora derivada apenas da classe/rubrica do Decreto n.º 82/01.
 * Onde a natureza de saldo depende de subconta ou saldo devedor/credor (ex.: Classe 3 Terceiros,
 * Classe 8 Resultados, contas transitórias ou de regularização), marca-se explicitamente como
 * MIXED / RESULT para revisão pelo contabilista em vez de inventar regra fixa.
 */
function inferConservativeClassification(code: string): {
  type: PgcAccountType;
  normalBalance: PgcNormalBalance;
  classificationNote: string;
} {
  const cls = code[0];
  const root2 = code.slice(0, 2);

  if (cls === "1") {
    // 18 Amortizações acumuladas e 19 Provisões para investimentos financeiros são rectificativas do activo (natureza credora)
    if (root2 === "18" || root2 === "19") {
      return {
        type: "ASSET",
        normalBalance: "CREDIT",
        classificationNote:
          "Conta rectificativa de activo (Classe 1 — amortizações acumuladas / provisões); validar política de movimentação.",
      };
    }
    return {
      type: "ASSET",
      normalBalance: "DEBIT",
      classificationNote: "Classe 1 — Meios fixos e investimentos (PGC Decreto n.º 82/01).",
    };
  }

  if (cls === "2") {
    if (root2 === "29") {
      return {
        type: "ASSET",
        normalBalance: "CREDIT",
        classificationNote: "Conta rectificativa de existências (provisão para depreciação).",
      };
    }
    if (code.startsWith("21.7") || code.startsWith("21.8")) {
      return {
        type: "ASSET",
        normalBalance: "CREDIT",
        classificationNote: "Conta rectificativa de compras (devoluções/descontos).",
      };
    }
    return {
      type: "ASSET",
      normalBalance: "DEBIT",
      classificationNote: "Classe 2 — Existências (PGC Decreto n.º 82/01).",
    };
  }

  if (cls === "3") {
    if (code.startsWith("31.9")) {
      return {
        type: "LIABILITY",
        normalBalance: "CREDIT",
        classificationNote: "Clientes — saldos credores (adiantamentos/embalagens/consignação).",
      };
    }
    if (root2 === "31") {
      return {
        type: "ASSET",
        normalBalance: "DEBIT",
        classificationNote: "Classe 3 — Clientes (terceiros devedores).",
      };
    }
    if (code.startsWith("32.9")) {
      return {
        type: "ASSET",
        normalBalance: "DEBIT",
        classificationNote: "Fornecedores — saldos devedores (adiantamentos/embalagens/consignação).",
      };
    }
    if (root2 === "32" || root2 === "33") {
      return {
        type: "LIABILITY",
        normalBalance: "CREDIT",
        classificationNote: "Classe 3 — Fornecedores / Empréstimos obtidos (passivo).",
      };
    }
    if (root2 === "38" || root2 === "39") {
      return {
        type: "LIABILITY",
        normalBalance: "CREDIT",
        classificationNote: "Provisões (Classe 3 — natureza credora; validar apresentação no balanço).",
      };
    }
    // 34 Estado (incl. IVA 34.5), 35 Participantes/Participadas, 36 Pessoal, 37 Outros valores: podem ser activos ou passivos conforme subconta
    if (
      code.startsWith("34.5.1") ||
      code.startsWith("34.5.2") ||
      code.startsWith("34.5.7") ||
      code.startsWith("34.5.8") ||
      code === "34.6"
    ) {
      return {
        type: "ASSET",
        normalBalance: "DEBIT",
        classificationNote: "Conta de Estado/IVA de natureza devedora (Dec. Pres. n.º 180/19); confirmar regras fiscais AGT.",
      };
    }
    if (code.startsWith("34.5.3") || code.startsWith("34.5.6")) {
      return {
        type: "LIABILITY",
        normalBalance: "CREDIT",
        classificationNote: "Conta de Estado/IVA de natureza credora (Dec. Pres. n.º 180/19); confirmar regras fiscais AGT.",
      };
    }
    return {
      type: "MIXED",
      normalBalance: "MIXED",
      classificationNote:
        "Conta mista de Terceiros (Classe 3 — pode apresentar saldo devedor ou credor consoante a subconta/operação; validar com contabilista).",
    };
  }

  if (cls === "4") {
    if (root2 === "49") {
      return {
        type: "ASSET",
        normalBalance: "CREDIT",
        classificationNote: "Provisões para aplicações de tesouraria (rectificativa de Classe 4).",
      };
    }
    if (root2 === "48") {
      return {
        type: "MIXED",
        normalBalance: "MIXED",
        classificationNote: "Conta transitória de meios monetários (saldar no fecho).",
      };
    }
    return {
      type: "ASSET",
      normalBalance: "DEBIT",
      classificationNote: "Classe 4 — Meios monetários (PGC Decreto n.º 82/01).",
    };
  }

  if (cls === "5") {
    if (root2 === "52") {
      return {
        type: "EQUITY",
        normalBalance: "DEBIT",
        classificationNote: "Acções/quotas próprias (rectificativa de capital próprio — validar subcontas).",
      };
    }
    return {
      type: "EQUITY",
      normalBalance: "CREDIT",
      classificationNote: "Classe 5 — Capital e reservas (PGC Decreto n.º 82/01).",
    };
  }

  if (cls === "6") {
    if (
      code.startsWith("61.7") ||
      code.startsWith("61.8") ||
      code.startsWith("62.8") ||
      code.endsWith(".9") ||
      code.endsWith(".19")
    ) {
      return {
        type: "REVENUE",
        normalBalance: "MIXED",
        classificationNote:
          "Conta rectificativa ou de transferência de proveitos (Classe 6); validar regras de fecho.",
      };
    }
    return {
      type: "REVENUE",
      normalBalance: "CREDIT",
      classificationNote: "Classe 6 — Proveitos e ganhos por natureza (PGC Decreto n.º 82/01).",
    };
  }

  if (cls === "7") {
    if (code.endsWith(".9") || code.endsWith(".19")) {
      return {
        type: "EXPENSE",
        normalBalance: "MIXED",
        classificationNote: "Conta de transferência de custos para resultados (Classe 7).",
      };
    }
    return {
      type: "EXPENSE",
      normalBalance: "DEBIT",
      classificationNote: "Classe 7 — Custos e perdas por natureza (PGC Decreto n.º 82/01).",
    };
  }

  // Classe 8 — Resultados (podem ser devedores ou credores)
  return {
    type: "RESULT",
    normalBalance: "MIXED",
    classificationNote:
      "Classe 8 — Resultados (natureza devedora ou credora conforme apuramento do exercício; validar com contabilista).",
  };
}

function computeParentCode(code: string): string | null {
  if (code.length === 1) return null; // Classe 1..8
  if (/^\d{2}$/.test(code)) return code[0]; // 11 -> 1
  const parts = code.split(".");
  if (parts.length > 1) {
    return parts.slice(0, -1).join(".");
  }
  return null;
}

function computeLevel(code: string): number {
  if (code.length === 1) return 1;
  if (/^\d{2}$/.test(code)) return 2;
  return 2 + code.split(".").length - 1;
}

function isIvaAccountCode(code: string): boolean {
  return (
    code === "34.5" ||
    code.startsWith("34.5.") ||
    code === "34.6" ||
    code === "63.5" ||
    code === "75.3.1.2"
  );
}

function cleanAccountTitle(raw: string): string {
  return raw
    .replace(/[:;]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPgcCatalog(sourceFilePath: string): PgcCatalogDataset {
  const rawBuffer = fs.readFileSync(sourceFilePath);
  const sourceTextSha256 = crypto
    .createHash("sha256")
    .update(rawBuffer)
    .digest("hex")
    .toUpperCase();

  const lines = rawBuffer.toString("utf-8").split(/\r?\n/);

  // Localizar início e fim exactos da secção "QUADRO E LISTA DE CONTAS" (Classes 1 a 8)
  const startIdx = lines.findIndex(
    (l, i) => i > 1000 && /^1\s*-\s*Meios fixos e investimentos:?$/i.test(l.trim())
  );
  const endIdx = lines.findIndex(
    (l, i) => i > startIdx && /^89\.9\s+Transferência para resultados transitados/i.test(l.trim())
  );

  if (startIdx < 0 || endIdx < 0) {
    throw new Error(
      `Não foi possível localizar os limites exactos do Quadro e Lista de Contas (start=${startIdx}, end=${endIdx}).`
    );
  }

  const exceptions: SourceExceptionRecord[] = [];
  const accountMap = new Map<string, ExtractedPgcAccount>();
  const summaryNames = new Map<string, { name: string; line: number }>();

  let currentClass = "1";
  let currentRoot2 = "";
  let inSummaryBlock = true;

  // Pré-processar linhas do intervalo, juntando quebras de linha conhecidas (ex.: linha 2956 + 2957 "consumidas")
  const normalizedEntries: { lineNo: number; text: string }[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const t = lines[i].trim();
    if (!t || /^[.\u2026_\s]+$/.test(t)) continue;
    if (!/^\d/.test(t) && normalizedEntries.length > 0) {
      // Continuação da linha anterior (ex.: "71. Custo das mercadorias vendidas e das matérias" + "consumidas")
      normalizedEntries[normalizedEntries.length - 1].text += ` ${t}`;
      continue;
    }
    normalizedEntries.push({ lineNo: i + 1, text: t });
  }

  for (const entry of normalizedEntries) {
    const { lineNo, text } = entry;

    // 1) Cabeçalho de Classe: "1 - Meios fixos e investimentos:" .. "8 - Resultados"
    const classMatch = /^([1-8])\s*[-–]\s*(.+)$/.exec(text);
    if (classMatch) {
      const clsCode = classMatch[1];
      const clsTitle = cleanAccountTitle(classMatch[2]);
      currentClass = clsCode;
      currentRoot2 = "";
      inSummaryBlock = true;

      const clsInfo = inferConservativeClassification(clsCode);
      accountMap.set(clsCode, {
        code: clsCode,
        rawCode: clsCode,
        name: clsTitle,
        rawName: classMatch[2].trim(),
        classCode: clsCode,
        level: 1,
        parentCode: null,
        type: clsInfo.type,
        normalBalance: clsInfo.normalBalance,
        isGroupCandidate: true,
        isOfficial: true,
        isIvaExtension: false,
        isPlaceholderTemplate: false,
        sourceDiploma: "Decreto n.º 82/01, de 16 de Novembro",
        sourceSection: `Quadro e Lista de Contas · Classe ${clsCode}`,
        sourceLine: lineNo,
        hasSourceException: false,
        sourceExceptionNote: null,
        notes: clsInfo.classificationNote,
      });
      continue;
    }

    // 2) Normalizar espaços erróneos dentro do código (ex.: "4 1.1.3 Outras empresas", "34.5.4. 3 Anual...")
    let workingText = text;
    let malformedSpacingNote: string | null = null;

    if (/^4\s+1\.1\.3\b/.test(workingText)) {
      malformedSpacingNote =
        'Espaço indevido no código da fonte ("4 1.1.3") normalizado para "41.1.3".';
      exceptions.push({
        kind: "MALFORMED_CODE_SPACING",
        rawLine: lineNo,
        rawCode: "4 1.1.3",
        normalizedCode: "41.1.3",
        rawText: text,
        resolution: 'Normalizado para "41.1.3" (filho de 41.1 Acções).',
        requiresAccountantReview: false,
      });
      workingText = workingText.replace(/^4\s+1\.1\.3/, "41.1.3");
    } else if (/^34\.5\.4\.\s+3\b/.test(workingText)) {
      malformedSpacingNote =
        'Espaço indevido no código da fonte ("34.5.4. 3") normalizado para "34.5.4.3".';
      exceptions.push({
        kind: "MALFORMED_CODE_SPACING",
        rawLine: lineNo,
        rawCode: "34.5.4. 3",
        normalizedCode: "34.5.4.3",
        rawText: text,
        resolution: 'Normalizado para "34.5.4.3" (filho de 34.5.4 IVA regularizações).',
        requiresAccountantReview: false,
      });
      workingText = workingText.replace(/^34\.5\.4\.\s+3/, "34.5.4.3");
    }

    // Extrair código e designação
    const codeMatch = /^(\d{2}(?:\.\d+)*)\.?\s*(.*)$/.exec(workingText);
    if (!codeMatch) {
      continue;
    }

    const rawCode = codeMatch[1];
    const rawRest = codeMatch[2].trim();

    // Ignorar linhas de reserva totalmente em branco / pontilhado (ex.: "15. ....", "11.4.1", "21.1.1 ...")
    const isBlankOrDots =
      rawRest.length === 0 ||
      /^[.\u2026_\s]+$/.test(rawRest);

    if (isBlankOrDots) {
      // Detectar gralha conhecida na fonte: "31.8.1 ......" dentro de 32.8
      if (rawCode === "31.8.1" && currentRoot2 === "32") {
        exceptions.push({
          kind: "WRONG_PREFIX_TYPO",
          rawLine: lineNo,
          rawCode,
          normalizedCode: "32.8.1",
          rawText: text,
          resolution:
            'Linha em branco de desenvolvimento com gralha "31.8.1" sob "32.8 Fornecedores - facturas em recepção e conferência" ignorada como linha em branco reservada (não sobrescreve 31.8.1 Clientes - correntes).',
          requiresAccountantReview: true,
        });
      } else if (/^\d{2}$/.test(rawCode)) {
        exceptions.push({
          kind: "RESERVED_BLANK_CODE",
          rawLine: lineNo,
          rawCode,
          normalizedCode: rawCode,
          rawText: text,
          resolution: `Código principal ${rawCode} reservado/em branco na fonte oficial (disponível para futura regulamentação ou desenvolvimento conforme ponto 2.2).`,
          requiresAccountantReview: false,
        });
      }
      continue;
    }

    let code = rawCode;
    let name = cleanAccountTitle(rawRest);
    const exceptionNotes: string[] = [];
    if (malformedSpacingNote) exceptionNotes.push(malformedSpacingNote);

    // Corrigir variantes de OCR/gralhas tipográficas evidentes preservando registo no relatório de diferenças
    if (code === "75.2" && /^Fomecimentos\b/i.test(name)) {
      exceptions.push({
        kind: "OCR_OR_SPELLING_VARIANT",
        rawLine: lineNo,
        rawCode,
        normalizedCode: code,
        rawText: text,
        resolution:
          'Variante OCR na fonte ("Fomecimentos e serviços de terceiros") corrigida para "Fornecimentos e serviços de terceiros".',
        requiresAccountantReview: false,
      });
      name = name.replace(/^Fomecimentos\b/i, "Fornecimentos");
      exceptionNotes.push('OCR na fonte ("Fomecimentos") corrigido para "Fornecimentos".');
    }

    if (code === "75.4" && /confidênciais/i.test(name)) {
      exceptions.push({
        kind: "OCR_OR_SPELLING_VARIANT",
        rawLine: lineNo,
        rawCode,
        normalizedCode: code,
        rawText: text,
        resolution: 'Variante ortográfica na fonte ("Despesas confidênciais") mantida normalizada como "Despesas confidenciais".',
        requiresAccountantReview: false,
      });
      name = name.replace(/confidênciais/i, "confidenciais");
    }

    if (code === "43" && /ordém/i.test(name)) {
      name = name.replace(/ordém/i, "ordem");
    }

    // Tratar códigos de 2 dígitos que aparecem primeiro no quadro-resumo e depois no detalhe da lista
    if (/^\d{2}$/.test(code)) {
      if (summaryNames.has(code)) {
        // Entrámos na secção detalhada desta conta de 2 dígitos
        inSummaryBlock = false;
        currentRoot2 = code;
        const prev = summaryNames.get(code)!;
        if (prev.name.toLowerCase() !== name.toLowerCase()) {
          exceptions.push({
            kind: "SUMMARY_DETAIL_TITLE_DIFF",
            rawLine: lineNo,
            rawCode,
            normalizedCode: code,
            rawText: text,
            resolution: `Título no quadro-resumo (L${prev.line}: "${prev.name}") difere ligeiramente da lista detalhada (L${lineNo}: "${name}"). Mantido o título do quadro-resumo oficial "${prev.name}" com nota da variante.`,
            requiresAccountantReview: true,
          });
          const existingAcc = accountMap.get(code);
          if (existingAcc) {
            existingAcc.hasSourceException = true;
            existingAcc.sourceExceptionNote = `Quadro-resumo: "${prev.name}" vs Lista detalhada: "${name}".`;
          }
        }
        continue;
      }

      // Primeira ocorrência no quadro-resumo (ou conta de 2 dígitos sem bloco resumo separado)
      summaryNames.set(code, { name, line: lineNo });
      if (!inSummaryBlock) {
        currentRoot2 = code;
      }
    } else {
      inSummaryBlock = false;
      currentRoot2 = code.slice(0, 2);
    }

    // Tratar duplicações tipográficas oficiais no texto do Decreto n.º 82/01
    if (accountMap.has(code)) {
      const existing = accountMap.get(code)!;
      if (code === "56.2.1" && name.toLowerCase() === "realização") {
        // Texto oficial imprime duas vezes 56.2.1 (Avaliação e Realização); o segundo é 56.2.2
        const fixedCode = "56.2.2";
        exceptions.push({
          kind: "DUPLICATE_CODE_IN_SOURCE",
          rawLine: lineNo,
          rawCode: "56.2.1",
          normalizedCode: fixedCode,
          rawText: text,
          resolution:
            'Código "56.2.1" duplicado na fonte (L2727 "Avaliação" e L2728 "Realização"). Normalizado para "56.2.2 — Realização" com revisão contabilística obrigatória.',
          requiresAccountantReview: true,
        });
        code = fixedCode;
        exceptionNotes.push(
          'Código original na fonte era "56.2.1" duplicado; atribuído "56.2.2" sujeito a confirmação de contabilista.'
        );
      } else if (code === "76.6.1.2" && name.toLowerCase() === "fundos") {
        // Texto oficial imprime 76.6.1.1 Subsidiárias, 76.6.1.2 Associadas, 76.6.1.3 Outras empresas, 76.6.1.2 Fundos (gralha por 76.6.1.4, cf. 76.5.1.4 Fundos)
        const fixedCode = "76.6.1.4";
        exceptions.push({
          kind: "DUPLICATE_CODE_IN_SOURCE",
          rawLine: lineNo,
          rawCode: "76.6.1.2",
          normalizedCode: fixedCode,
          rawText: text,
          resolution:
            'Código "76.6.1.2" duplicado na fonte (L3126 "Associadas" e L3128 "Fundos", cf. 76.5.1.4). Normalizado para "76.6.1.4 — Fundos" com revisão contabilística obrigatória.',
          requiresAccountantReview: true,
        });
        code = fixedCode;
        exceptionNotes.push(
          'Código original na fonte era "76.6.1.2" duplicado; atribuído "76.6.1.4" (paralelo a 76.5.1.4) sujeito a confirmação de contabilista.'
        );
      } else {
        exceptions.push({
          kind: "DUPLICATE_CODE_IN_SOURCE",
          rawLine: lineNo,
          rawCode,
          normalizedCode: code,
          rawText: text,
          resolution: `Código duplicado não resolvido (${code}: "${existing.name}" vs "${name}"). Mantida a primeira ocorrência.`,
          requiresAccountantReview: true,
        });
        continue;
      }
    }

    // Registar excepção conhecida de rótulos idênticos na fonte (14.1 e 14.2 ambos "Obra em curso")
    if (code === "14.2" && name.toLowerCase() === "obra em curso") {
      exceptions.push({
        kind: "IDENTICAL_SIBLING_TITLE",
        rawLine: lineNo,
        rawCode,
        normalizedCode: code,
        rawText: text,
        resolution:
          'Na fonte oficial, 14.1 e 14.2 aparecem ambos como "Obra em curso" (na prática contabilística: imobilizado corpóreo vs. incorpóreo em curso). Mantido texto literal da fonte com nota para revisão.',
        requiresAccountantReview: true,
      });
      exceptionNotes.push(
        'Texto literal da fonte idêntico a 14.1 ("Obra em curso"); validar distinção corpóreo vs. incorpóreo.'
      );
    }

    const isPlaceholderTemplate = /_{2,}/.test(name) || /^Ano_+$/i.test(name);
    const parentCode = computeParentCode(code);
    const level = computeLevel(code);
    const isIva = isIvaAccountCode(code);
    const clsInfo = inferConservativeClassification(code);

    const diploma = isIva
      ? "Decreto n.º 82/01 (actualizado pelo Decreto Presidencial n.º 180/19 — IVA)"
      : "Decreto n.º 82/01, de 16 de Novembro";

    accountMap.set(code, {
      code,
      rawCode,
      name,
      rawName: rawRest,
      classCode: currentClass,
      level,
      parentCode,
      type: clsInfo.type,
      normalBalance: clsInfo.normalBalance,
      isGroupCandidate: false, // calculado após construir árvore completa
      isOfficial: true,
      isIvaExtension: isIva,
      isPlaceholderTemplate,
      sourceDiploma: diploma,
      sourceSection: `Quadro e Lista de Contas · Classe ${currentClass}`,
      sourceLine: lineNo,
      hasSourceException: exceptionNotes.length > 0,
      sourceExceptionNote: exceptionNotes.length > 0 ? exceptionNotes.join(" ") : null,
      notes: isPlaceholderTemplate
        ? `${clsInfo.classificationNote} Modelo exemplificativo da fonte (personalizar por banco/caixa/exercício).`
        : clsInfo.classificationNote,
    });
  }

  // Ordenação numérica hierárquica (ex.: 68.9 antes de 68.10; 66.1.4 antes de 66.1.5)
  const compareCodes = (a: string, b: string): number => {
    const pa = a.split(".").map((n) => Number(n));
    const pb = b.split(".").map((n) => Number(n));
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = pa[i];
      const vb = pb[i];
      if (va === undefined) return -1;
      if (vb === undefined) return 1;
      if (va !== vb) return va - vb;
    }
    return 0;
  };

  // Detectar fora de ordem na fonte (ex.: 66.1.5 antes de 66.1.4)
  const insertionOrder = Array.from(accountMap.values());
  for (let i = 1; i < insertionOrder.length; i++) {
    const prev = insertionOrder[i - 1];
    const curr = insertionOrder[i];
    if (prev.parentCode === curr.parentCode && compareCodes(prev.code, curr.code) > 0) {
      exceptions.push({
        kind: "OUT_OF_ORDER_CODE",
        rawLine: curr.sourceLine,
        rawCode: curr.rawCode,
        normalizedCode: curr.code,
        rawText: `${curr.code} ${curr.name} (após ${prev.code} ${prev.name})`,
        resolution: `Ordenado numericamente (${curr.code} antes de ${prev.code}) no catálogo normalizado.`,
        requiresAccountantReview: false,
      });
    }
  }

  const accounts = insertionOrder.sort((a, b) => compareCodes(a.code, b.code));

  // Verificar integridade hierárquica (contas sem pai + marcação de contas candidatas a agregação)
  const childrenCount = new Map<string, number>();
  for (const acc of accounts) {
    if (acc.parentCode) {
      if (!accountMap.has(acc.parentCode)) {
        exceptions.push({
          kind: "MISSING_PARENT",
          rawLine: acc.sourceLine,
          rawCode: acc.rawCode,
          normalizedCode: acc.code,
          rawText: `${acc.code} ${acc.name}`,
          resolution: `Pai esperado "${acc.parentCode}" não existe na fonte oficial.`,
          requiresAccountantReview: true,
        });
      } else {
        childrenCount.set(acc.parentCode, (childrenCount.get(acc.parentCode) ?? 0) + 1);
      }
    }
  }

  for (const acc of accounts) {
    acc.isGroupCandidate = acc.level === 1 || (childrenCount.get(acc.code) ?? 0) > 0;
  }

  // Verificar lacunas notáveis de numeração entre irmãos (informativo)
  const siblingsByParent = new Map<string, ExtractedPgcAccount[]>();
  for (const acc of accounts) {
    if (!acc.parentCode) continue;
    const arr = siblingsByParent.get(acc.parentCode) ?? [];
    arr.push(acc);
    siblingsByParent.set(acc.parentCode, arr);
  }
  for (const [parent, sibs] of siblingsByParent.entries()) {
    const nums = sibs
      .map((s) => Number(s.code.split(".").pop()))
      .filter((n) => Number.isFinite(n));
    for (let i = 1; i < nums.length; i++) {
      const gap = nums[i] - nums[i - 1];
      if (gap === 2 && nums[i] < 8) {
        const missing = nums[i - 1] + 1;
        exceptions.push({
          kind: "NUMBERING_GAP",
          rawLine: sibs[i].sourceLine,
          rawCode: `${parent}.${missing}`,
          normalizedCode: `${parent}.${missing}`,
          rawText: `Lacuna entre ${sibs[i - 1].code} e ${sibs[i].code}`,
          resolution: `Código ${parent}.${missing} ausente na fonte oficial — não foi inventado.`,
          requiresAccountantReview: false,
        });
      }
    }
  }

  // Estatísticas por classe e nível
  const classCounts: Record<string, number> = {};
  const levelCounts: Record<string, number> = {};
  for (const cls of Object.keys(CLASS_NAMES_EXPECTED)) {
    classCounts[cls] = 0;
  }
  for (const acc of accounts) {
    classCounts[acc.classCode] = (classCounts[acc.classCode] ?? 0) + 1;
    levelCounts[String(acc.level)] = (levelCounts[String(acc.level)] ?? 0) + 1;
  }

  return {
    versionCode: "PGC-AO-82-01-IVA-2019",
    name: "PGC Angola — Decreto n.º 82/01 (actualizado com IVA — Dec. Pres. n.º 180/19)",
    countryCode: "AO",
    scope: "COMMERCIAL_AND_PUBLIC_ENTERPRISES",
    excludedSectors: [
      "Actividade bancária e instituições financeiras (plano próprio do BNA)",
      "Actividade seguradora e resseguradora (plano próprio da ARSEG)",
      "Órgãos da Administração do Estado (Sistema Contabilístico do Estado — Decreto Executivo n.º 179/23, de 23 de Agosto)",
    ],
    excludedDiplomas: [
      "Decreto Executivo n.º 179/23, de 23 de Agosto (Plano de Contas do Estado — NÃO aplicável a sociedades comerciais)",
    ],
    sourceDiploma:
      "Decreto n.º 82/01, de 16 de Novembro (Conselho de Ministros), com integração das contas de IVA previstas no Decreto Presidencial n.º 180/19, de 24 de Maio",
    sourceUrl: SOURCE_URL,
    sourceHtmlSha256: SOURCE_HTML_SHA256,
    sourceTextSha256,
    secondarySourceUrl: SECONDARY_SOURCE_URL,
    secondarySourceStatus:
      "Indisponível na data da consulta (2026-12-15: timeout TCP em cooperativas.gov.ao:443); recomenda-se conferência adicional com exemplar do Diário da República e contabilista inscrito na OCPCA.",
    consultedAt: CONSULTED_AT,
    effectiveDate: "2002-01-01 (alteração IVA: 2019-05-24)",
    validationStatus: "PENDING_PROFESSIONAL_REVIEW",
    includesClass0: false,
    includesClass9: false,
    totalAccounts: accounts.length,
    classCounts,
    levelCounts,
    exceptionCount: exceptions.length,
    exceptions,
    accounts,
  };
}

function generateValidationReportMarkdown(dataset: PgcCatalogDataset): string {
  const reviewItems = dataset.exceptions.filter((e) => e.requiresAccountantReview);
  const autoItems = dataset.exceptions.filter((e) => !e.requiresAccountantReview);

  const lines: string[] = [
    "# Relatório de Extracção, Verificação e Excepções — PGC Angola",
    "",
    `- **Versão do catálogo:** \`${dataset.versionCode}\``,
    `- **Designação:** ${dataset.name}`,
    `- **Âmbito legal:** Sociedades Comerciais e Empresas Públicas (Artigo 2.º do Decreto n.º 82/01)`,
    `- **Exclusões expressas (Artigo 3.º):** ${dataset.excludedSectors.join("; ")}`,
    `- **Diploma excluído explicitamente:** ${dataset.excludedDiplomas.join("; ")}`,
    `- **Fonte primária utilizada:** ${dataset.sourceUrl}`,
    `- **Checksum SHA-256 (HTML original):** \`${dataset.sourceHtmlSha256}\``,
    `- **Checksum SHA-256 (texto extraído):** \`${dataset.sourceTextSha256}\``,
    `- **Fonte secundária consultada:** ${dataset.secondarySourceUrl} — *${dataset.secondarySourceStatus}*`,
    `- **Data da consulta e geração:** ${dataset.consultedAt}`,
    `- **Estado de validação:** \`${dataset.validationStatus}\` (aguarda conferência final por contabilista inscrito na OCPCA frente ao Diário da República)`,
    `- **Classes incluídas:** Classes 1 a 8 (Contabilidade Geral obrigatória). Classe 0 (Ordem) e Classe 9 (Analítica) mantidas separadas/opcionais conforme pontos 2.1 e 2.3 das Disposições Gerais.`,
    "",
    "## Contagem verificada por Classe (Classes 1 a 8)",
    "",
    "| Classe | Designação oficial | Total de contas extraídas |",
    "| :--- | :--- | ---: |",
  ];

  for (let c = 1; c <= 8; c++) {
    const key = String(c);
    lines.push(`| Classe ${key} | ${CLASS_NAMES_EXPECTED[key]} | ${dataset.classCounts[key] ?? 0} |`);
  }
  lines.push(`| **Total** | **Classes 1 a 8 (incl. contas IVA 34.5, 34.6, 63.5, 75.3.1.2)** | **${dataset.totalAccounts}** |`);
  lines.push("");

  lines.push("## Distribuição por Nível Hierárquico");
  lines.push("");
  lines.push("| Nível | Descrição | Quantidade |");
  lines.push("| :---: | :--- | ---: |");
  for (const [lvl, count] of Object.entries(dataset.levelCounts).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const desc =
      lvl === "1"
        ? "Classe (1 dígito)"
        : lvl === "2"
          ? "Conta principal (2 dígitos)"
          : `Subconta nível ${lvl}`;
    lines.push(`| ${lvl} | ${desc} | ${count} |`);
  }
  lines.push("");

  lines.push("## Integridade Estrutural");
  lines.push("");
  const missingParents = dataset.exceptions.filter((e) => e.kind === "MISSING_PARENT");
  lines.push(`- **Códigos únicos após normalização:** ${dataset.totalAccounts} (0 duplicados no catálogo final)`);
  lines.push(`- **Contas sem pai na hierarquia:** ${missingParents.length}`);
  lines.push(`- **Contas IVA (Decreto Presidencial n.º 180/19) presentes na fonte:** ${dataset.accounts.filter((a) => a.isIvaExtension).length}`);
  lines.push(`- **Excepções que exigem revisão de contabilista:** ${reviewItems.length}`);
  lines.push(`- **Notas de normalização/lacunas informativas:** ${autoItems.length}`);
  lines.push("");

  lines.push("## Excepções na Fonte que Exigem Revisão Profissional (OCPCA)");
  lines.push("");
  if (reviewItems.length === 0) {
    lines.push("Nenhuma excepção pendente.");
  } else {
    lines.push("| Tipo | Linha | Código fonte | Código normalizado | Resolução aplicada / revisão necessária |");
    lines.push("| :--- | ---: | :--- | :--- | :--- |");
    for (const ex of reviewItems) {
      lines.push(
        `| \`${ex.kind}\` | ${ex.rawLine} | \`${ex.rawCode}\` | \`${ex.normalizedCode}\` | ${ex.resolution.replace(/\|/g, "\\|")} |`
      );
    }
  }
  lines.push("");

  lines.push("## Normalizações Automáticas e Lacunas Oficiais da Fonte");
  lines.push("");
  lines.push("| Tipo | Linha | Código fonte | Código normalizado | Detalhe |");
  lines.push("| :--- | ---: | :--- | :--- | :--- |");
  for (const ex of autoItems) {
    lines.push(
      `| \`${ex.kind}\` | ${ex.rawLine} | \`${ex.rawCode}\` | \`${ex.normalizedCode}\` | ${ex.resolution.replace(/\|/g, "\\|")} |`
    );
  }
  lines.push("");

  lines.push("## Mapa de Migração do Plano Provisório Anterior (14 contas) → PGC Oficial");
  lines.push("");
  lines.push("As 14 contas genéricas anteriores (incluindo o mapeamento incorrecto `4100 — Prestações de Serviços` na Classe 4 de Meios Monetários) são convertidas apenas mediante migração explícita, pré-visualização, confirmação e trilho de auditoria:");
  lines.push("");
  lines.push("| Código antigo (MVP) | Designação antiga | Código PGC alvo | Designação oficial PGC | Observação |");
  lines.push("| :--- | :--- | :--- | :--- | :--- |");
  lines.push("| `1100` | Caixa (AOA) | `45.1` | Fundo fixo (Caixa) | Classe 4 — Meios monetários |");
  lines.push("| `1200` | Depósitos à Ordem — Bancos (AOA) | `43.1` | Depósitos à ordem — Moeda nacional | Classe 4 — Meios monetários |");
  lines.push("| `1300` | Clientes — Conta Corrente | `31.1.2.1` | Clientes correntes — Não grupo — Nacionais | Classe 3 — Terceiros |");
  lines.push("| `1400` | Adiantamentos e Outros Devedores | `37.9` | Outros valores a receber e a pagar | Rever se 32.9.1 ou 36.3 |");
  lines.push("| `2100` | Fornecedores — Conta Corrente | `32.1.2.1` | Fornecedores correntes — Não grupo — Nacionais | Classe 3 — Terceiros |");
  lines.push("| `2200` | Obrigações e Retenções a Liquidar | `34.9` | Estado — Outros impostos | Rever subconta fiscal (34.1/34.3/34.5) |");
  lines.push("| `2300` | Outras Contas a Pagar | `37.9` | Outros valores a receber e a pagar | Rever subconta de encargos a pagar (37.5) |");
  lines.push("| `3100` | Capital Social | `51` | Capital | Classe 5 — Capital e reservas |");
  lines.push("| `3200` | Resultados Transitados | `81` | Resultados transitados | Classe 8 — Resultados |");
  lines.push("| `4100` | Prestações de Serviços *(INCORRECTO NA CLASSE 4)* | `62.1.1` | Prestações de serviço — Serviços principais — Mercado nacional | **Corrigido de Classe 4 para Classe 6** |");
  lines.push("| `4200` | Vendas de Mercadorias *(INCORRECTO NA CLASSE 4)* | `61.3.1` | Vendas — Mercadorias — Mercado nacional | **Corrigido de Classe 4 para Classe 6** |");
  lines.push("| `5100` | Fornecimentos e Serviços de Terceiros *(INCORRECTO NA CLASSE 5)* | `75.2` | Fornecimentos e serviços de terceiros | **Corrigido de Classe 5 para Classe 7** |");
  lines.push("| `5200` | Despesas Administrativas e de Escritório *(INCORRECTO NA CLASSE 5)* | `75.2.17` | Material de escritório / FSE | Rever subconta FSE 75.2.x |");
  lines.push("| `5300` | Encargos Bancários e Comissões *(INCORRECTO NA CLASSE 5)* | `76.7` | Serviços bancários | **Corrigido de Classe 5 para Classe 7** |");
  lines.push("");

  return lines.join("\n");
}

function main() {
  const root = process.cwd();
  const sourcePath = path.join(root, "data", "pgc-angola", "sources", "decreto-82-01-angolex.txt");
  const outJsonPath = path.join(root, "data", "pgc-angola", "pgc-ao-82-01-iva-v1.json");
  const outReportPath = path.join(root, "docs", "PGC_VALIDACAO_E_DIFERENCAS.md");

  const dataset = extractPgcCatalog(sourcePath);

  // Asserts obrigatórios antes de gravar o catálogo
  const uniqueCodes = new Set(dataset.accounts.map((a) => a.code));
  if (uniqueCodes.size !== dataset.accounts.length) {
    throw new Error("Falha de verificação: códigos duplicados no catálogo gerado.");
  }
  const missingParents = dataset.exceptions.filter((e) => e.kind === "MISSING_PARENT");
  if (missingParents.length > 0) {
    throw new Error(
      `Falha de verificação: ${missingParents.length} conta(s) sem pai na hierarquia: ${missingParents.map((m) => m.normalizedCode).join(", ")}`
    );
  }
  for (let c = 1; c <= 8; c++) {
    if ((dataset.classCounts[String(c)] ?? 0) === 0) {
      throw new Error(`Falha de verificação: Classe ${c} sem contas extraídas.`);
    }
  }

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.mkdirSync(path.dirname(outReportPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(dataset, null, 2), "utf-8");
  fs.writeFileSync(outReportPath, generateValidationReportMarkdown(dataset), "utf-8");

  console.log(
    JSON.stringify(
      {
        versionCode: dataset.versionCode,
        totalAccounts: dataset.totalAccounts,
        classCounts: dataset.classCounts,
        levelCounts: dataset.levelCounts,
        ivaAccounts: dataset.accounts.filter((a) => a.isIvaExtension).length,
        exceptionsTotal: dataset.exceptionCount,
        exceptionsRequiringReview: dataset.exceptions.filter((e) => e.requiresAccountantReview).length,
        sourceTextSha256: dataset.sourceTextSha256,
        outJsonPath,
        outReportPath,
      },
      null,
      2
    )
  );
}

main();
