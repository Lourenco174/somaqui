import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import {
  exportComparativeTrialBalanceFile,
  exportFinancialNotesFile,
  exportFinancialStatementFile,
  exportFullAnnualReportPackage,
  generateResultClosingDraft,
  getBalanceSheetReport,
  getCashFlowReport,
  getComparativeTrialBalance,
  getEquityChangesReport,
  getIncomeStatementReport,
  getOrGenerateFinancialNotes,
  reopenResultClosingEntry,
  resetFinancialStatementNotes,
  saveFinancialStatementNote,
} from "@/services/financial-statements-service";
import {
  exportIfrsComplianceFile,
  getIfrsAngolaComplianceReport,
} from "@/services/ifrs-angola-service";

export async function GET(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();

    const companyId = req.nextUrl.searchParams.get("companyId");
    const periodId = req.nextUrl.searchParams.get("periodId") ?? undefined;
    const rawFiscalYear = req.nextUrl.searchParams.get("fiscalYear");
    const fiscalYear = rawFiscalYear ? Number(rawFiscalYear) : undefined;
    const statement = req.nextUrl.searchParams.get("statement") ?? "balance_sheet";
    const framework =
      req.nextUrl.searchParams.get("framework") === "PGCA_IFRS" ? "PGCA_IFRS" : "PGCA";
    const rawFilter = req.nextUrl.searchParams.get("filterMode");
    const filterMode: "ALL" | "ACTIVE" | "MATERIAL" =
      rawFilter === "ACTIVE" || rawFilter === "MATERIAL" ? rawFilter : "ALL";
    const rawFormat = (req.nextUrl.searchParams.get("format") ?? "json").toLowerCase();
    const inline = req.nextUrl.searchParams.get("inline") === "1";
    const format = (
      rawFormat === "pdf" || rawFormat === "xlsx" || rawFormat === "csv" || rawFormat === "docx"
        ? rawFormat
        : "json"
    ) as "json" | "pdf" | "xlsx" | "csv" | "docx";
    const unit = (req.nextUrl.searchParams.get("unit") ?? "AOA") === "THOUSANDS" ? "THOUSANDS" : "AOA";
    const stage =
      req.nextUrl.searchParams.get("stage") === "BEFORE_CLOSING"
        ? "BEFORE_CLOSING"
        : "AFTER_CLOSING";

    if (!companyId) throw new ValidationError("Indique o parâmetro companyId.");

    if (statement === "full_package") {
      const pkgFormat: "docx" | "pdf" | "xlsx" =
        format === "pdf" || format === "xlsx" ? format : "docx";
      const file = await exportFullAnnualReportPackage(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        framework,
        filterMode,
        unit,
        format: pkgFormat,
      });
      return new NextResponse(new Uint8Array(file.buffer), {
        status: 200,
        headers: {
          "Content-Type": file.contentType,
          "Content-Disposition": `${pkgFormat === "pdf" && inline ? "inline" : "attachment"}; filename="${file.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (statement === "notes") {
      const data = await getOrGenerateFinancialNotes(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        framework,
      });
      if (format === "pdf" || format === "xlsx" || format === "csv" || format === "docx") {
        const file = await exportFinancialNotesFile({
          company: data.company,
          periodLabel: data.periodLabel,
          framework: data.framework,
          notes: data.notes,
          filterMode,
          format,
        });
        return new NextResponse(new Uint8Array(file.buffer), {
          status: 200,
          headers: {
            "Content-Type": file.contentType,
            "Content-Disposition": `${inline && format === "pdf" ? "inline" : "attachment"}; filename="${file.filename}"`,
            "Cache-Control": "no-store",
          },
        });
      }
      return NextResponse.json(data);
    }

    if (statement === "ifrs_compliance") {
      const data = await getIfrsAngolaComplianceReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        unit,
      });
      if (format === "pdf" || format === "xlsx" || format === "csv" || format === "docx") {
        const file = await exportIfrsComplianceFile(data, format);
        return new NextResponse(new Uint8Array(file.buffer), {
          status: 200,
          headers: {
            "Content-Type": file.contentType,
            "Content-Disposition": `${inline && format === "pdf" ? "inline" : "attachment"}; filename="${file.filename}"`,
            "Cache-Control": "no-store",
          },
        });
      }
      return NextResponse.json(data);
    }

    if (statement === "comparative_tb") {
      const data = await getComparativeTrialBalance(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        stage,
      });
      if (format === "pdf" || format === "xlsx" || format === "csv" || format === "docx") {
        const file = await exportComparativeTrialBalanceFile({
          company: data.company,
          periodLabel: data.periodLabel,
          stage: data.stage,
          rows: data.rows,
          format,
        });
        return new NextResponse(new Uint8Array(file.buffer), {
          status: 200,
          headers: {
            "Content-Type": file.contentType,
            "Content-Disposition": `${inline && format === "pdf" ? "inline" : "attachment"}; filename="${file.filename}"`,
            "Cache-Control": "no-store",
          },
        });
      }
      return NextResponse.json(data);
    }

    let report:
      | Awaited<ReturnType<typeof getBalanceSheetReport>>
      | Awaited<ReturnType<typeof getIncomeStatementReport>>
      | Awaited<ReturnType<typeof getCashFlowReport>>
      | Awaited<ReturnType<typeof getEquityChangesReport>>;

    if (statement === "equity_changes") {
      report = await getEquityChangesReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        unit,
      });
    } else if (statement === "income_nature") {
      report = await getIncomeStatementReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        mode: "NATURE",
        unit,
      });
    } else if (statement === "income_function") {
      report = await getIncomeStatementReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        mode: "FUNCTION",
        unit,
      });
    } else if (statement === "cash_flow_direct") {
      report = await getCashFlowReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        method: "DIRECT",
        unit,
      });
    } else if (statement === "cash_flow_indirect") {
      report = await getCashFlowReport(db, ctx, {
        companyId,
        periodId,
        fiscalYear,
        method: "INDIRECT",
        unit,
      });
    } else {
      report = await getBalanceSheetReport(db, ctx, { companyId, periodId, fiscalYear, unit });
    }

    if (format === "pdf" || format === "xlsx" || format === "csv" || format === "docx") {
      const file = await exportFinancialStatementFile({
        title: report.title,
        company: report.company,
        periodLabel: report.periodLabel,
        unit,
        lines: report.lines,
        format,
      });
      return new NextResponse(new Uint8Array(file.buffer), {
        status: 200,
        headers: {
          "Content-Type": file.contentType,
          "Content-Disposition": `${inline && format === "pdf" ? "inline" : "attachment"}; filename="${file.filename}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json(report);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { db, ctx } = await requireSession();
    const body = await req.json();

    if (body.action === "save_note") {
      const note = await saveFinancialStatementNote(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        noteNumber: Number(body.noteNumber),
        title: typeof body.title === "string" ? body.title : undefined,
        editedContent: String(body.editedContent ?? ""),
      });
      return NextResponse.json({ note });
    }

    if (body.action === "reset_note") {
      const res = await resetFinancialStatementNotes(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        noteNumber: body.noteNumber !== undefined ? Number(body.noteNumber) : undefined,
      });
      return NextResponse.json(res);
    }

    if (body.action === "generate_result_closing") {
      const result = await generateResultClosingDraft(db, ctx, {
        companyId: String(body.companyId),
        periodId: String(body.periodId),
        transferToRetainedEarnings81: Boolean(body.transferToRetainedEarnings81),
      });
      return NextResponse.json(result, { status: 201 });
    }

    if (body.action === "reopen_result_closing") {
      const reversal = await reopenResultClosingEntry(db, ctx, {
        entryId: String(body.entryId),
        reason: String(body.reason ?? "Reabertura do apuramento de resultados para ajustamentos."),
      });
      return NextResponse.json({ reversal }, { status: 201 });
    }

    throw new ValidationError("Acção inválida.");
  } catch (err) {
    return handleApiError(err);
  }
}
