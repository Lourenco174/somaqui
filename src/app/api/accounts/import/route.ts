import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth";
import { handleApiError, ValidationError } from "@/lib/errors";
import { parseChartImportBuffer, previewOrApplyAccountImport } from "@/services/pgc-service";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // 5 MB

const modeSchema = z.enum(["preview", "apply"]);
const conflictSchema = z.enum(["skip", "update_non_official", "fail"]);

export async function POST(request: Request) {
  try {
    const { db, ctx } = await requireSession();
    const contentType = request.headers.get("content-type") ?? "";

    let companyId = "";
    let fileName = "plano-importacao.csv";
    let mode: "preview" | "apply" = "preview";
    let conflictMode: "skip" | "update_non_official" | "fail" = "skip";
    let buffer: Buffer;

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      companyId = String(form.get("companyId") ?? "").trim();
      mode = modeSchema.parse(String(form.get("mode") ?? "preview"));
      conflictMode = conflictSchema.parse(String(form.get("conflictMode") ?? "skip"));

      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new ValidationError("Envie um ficheiro CSV ou XLSX no campo 'file'.");
      }
      if (file.size === 0) {
        throw new ValidationError("O ficheiro enviado está vazio.");
      }
      if (file.size > MAX_IMPORT_BYTES) {
        throw new ValidationError("O ficheiro excede o limite máximo permitido de 5 MB.");
      }
      fileName = file.name || fileName;
      const lower = fileName.toLowerCase();
      if (!lower.endsWith(".csv") && !lower.endsWith(".xlsx") && !lower.endsWith(".txt")) {
        throw new ValidationError(
          "Formato não suportado. Envie um ficheiro .csv ou .xlsx."
        );
      }
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const jsonSchema = z.object({
        companyId: z.string().uuid("Empresa inválida."),
        fileName: z.string().trim().min(1).max(160).default("plano-importacao.csv"),
        csvText: z.string().min(1, "Conteúdo CSV vazio."),
        mode: modeSchema.default("preview"),
        conflictMode: conflictSchema.default("skip"),
      });
      const body = jsonSchema.parse(await request.json());
      companyId = body.companyId;
      fileName = body.fileName;
      mode = body.mode;
      conflictMode = body.conflictMode;
      buffer = Buffer.from(body.csvText, "utf-8");
      if (buffer.byteLength > MAX_IMPORT_BYTES) {
        throw new ValidationError("O conteúdo excede o limite máximo de 5 MB.");
      }
    }

    if (!z.string().uuid().safeParse(companyId).success) {
      throw new ValidationError("Informe um companyId válido.");
    }

    const { rows, parseErrors } = await parseChartImportBuffer(buffer, fileName);
    const result = await previewOrApplyAccountImport(db, ctx, companyId, {
      fileName,
      rows,
      parseErrors,
      mode,
      conflictMode,
    });

    return NextResponse.json(result, { status: result.applied ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
