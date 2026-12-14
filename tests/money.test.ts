import { describe, expect, it } from "vitest";
import {
  checkDoubleEntryBalance,
  formatKz,
  minorToCsvDecimal,
  MoneyError,
  parseMoneyToMinor,
  sumMinor,
} from "@/lib/money";
import { buildCsv, formatDateAO } from "@/lib/format";

describe("Precisão monetária em AOA/Kz (cêntimos inteiros)", () => {
  it("converte formatos angolanos e decimais sem erro de ponto flutuante", () => {
    expect(parseMoneyToMinor("0,10") + parseMoneyToMinor("0,20")).toBe(
      parseMoneyToMinor("0,30")
    );
    expect(parseMoneyToMinor("125 000,50")).toBe(12_500_050);
    expect(parseMoneyToMinor("1.850.000,75 Kz")).toBe(185_000_075);
    expect(parseMoneyToMinor("425500.25")).toBe(42_550_025);
    expect(parseMoneyToMinor("950000")).toBe(95_000_000);
    expect(parseMoneyToMinor("")).toBe(0);
  });

  it("recusa valores negativos ou com mais de 2 casas decimais", () => {
    expect(() => parseMoneyToMinor("-100,00")).toThrow(MoneyError);
    expect(() => parseMoneyToMinor("10,123")).toThrow(MoneyError);
    expect(() => parseMoneyToMinor("abc")).toThrow(MoneyError);
  });

  it("formata valores em AOA/Kz e CSV exacto", () => {
    expect(formatKz(185_000_075)).toBe("1 850 000,75 Kz");
    expect(formatKz(-42_500)).toBe("-425,00 Kz");
    expect(minorToCsvDecimal(12_500_050)).toBe("125000.50");
    expect(sumMinor([10, 20, 30])).toBe(60);
  });

  it("verifica equilíbrio de partidas dobradas", () => {
    expect(
      checkDoubleEntryBalance([
        { debitMinor: 100_00, creditMinor: 0 },
        { debitMinor: 0, creditMinor: 100_00 },
      ])
    ).toEqual({
      totalDebitMinor: 100_00,
      totalCreditMinor: 100_00,
      differenceMinor: 0,
      isBalanced: true,
    });

    expect(
      checkDoubleEntryBalance([
        { debitMinor: 100_00, creditMinor: 0 },
        { debitMinor: 0, creditMinor: 99_99 },
      ]).isBalanced
    ).toBe(false);
  });

  it("formata datas locais de Angola e protege CSV contra formula injection", () => {
    expect(formatDateAO("2026-11-18")).toBe("18/11/2026");
    const csv = buildCsv(["Descrição", "Valor"], [["=SUM(A1:A2)", "100.00"]]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=SUM(A1:A2)");
  });
});
