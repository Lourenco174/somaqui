"use client";

import React, { useId, useRef } from "react";
import { FileSpreadsheet, Upload, X } from "lucide-react";

interface FilePickerProps {
  accept?: string;
  file: File | null;
  onChange: (file: File | null) => void;
  buttonLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  ariaLabel?: string;
}

/**
 * Selector de ficheiro estilizado 100% em português de Angola (substitui o botão nativo "Choose File").
 */
export function FilePicker({
  accept = ".csv,.xlsx,.txt",
  file,
  onChange,
  buttonLabel = "Seleccionar ficheiro",
  placeholder = "Nenhum ficheiro seleccionado",
  disabled = false,
  required = false,
  ariaLabel = "Seleccionar ficheiro",
}: FilePickerProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#D8D3C8] bg-white px-2.5 py-1.5 text-xs min-w-[230px]">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        disabled={disabled}
        required={required && !file}
        aria-label={ariaLabel}
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null;
          onChange(picked);
        }}
        className="sr-only"
      />
      <label
        htmlFor={inputId}
        className={`inline-flex items-center gap-1.5 rounded-md bg-[#FAF8F2] border border-[#D8D3C8] px-2.5 py-1 font-semibold text-[#17243A] hover:bg-[#EFECE3] transition-colors shrink-0 ${
          disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
        }`}
      >
        <Upload className="h-3.5 w-3.5 text-[#0E8A73]" aria-hidden="true" />
        <span>{buttonLabel}</span>
      </label>
      <span className="truncate text-[#4A576B] flex-1 min-w-0 inline-flex items-center gap-1">
        {file ? (
          <>
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#0E8A73] shrink-0" aria-hidden="true" />
            <span className="truncate font-medium text-[#17243A]">{file.name}</span>
          </>
        ) : (
          <span className="truncate text-[#8A94A6]">{placeholder}</span>
        )}
      </span>
      {file && !disabled ? (
        <button
          type="button"
          aria-label="Limpar ficheiro seleccionado"
          onClick={() => {
            if (inputRef.current) inputRef.current.value = "";
            onChange(null);
          }}
          className="text-[#8A94A6] hover:text-rose-700 p-0.5 cursor-pointer shrink-0"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
