"use client";

import React, { useState } from "react";
import { Check, Eye, EyeOff, X } from "lucide-react";

interface PasswordInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  autoComplete?: string;
  showRequirements?: boolean;
  disabled?: boolean;
  className?: string;
}

export function checkPasswordStrength(value: string) {
  return {
    minLen: value.length >= 12,
    lower: /[a-z]/.test(value),
    upper: /[A-Z]/.test(value),
    digit: /\d/.test(value),
    symbol: /[^A-Za-z0-9]/.test(value),
  };
}

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  required = false,
  minLength,
  autoComplete,
  showRequirements = false,
  disabled = false,
  className = "",
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const checks = checkPasswordStrength(value);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          required={required}
          minLength={minLength}
          autoComplete={autoComplete}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full rounded-lg border border-[#D8D3C8] px-3 py-2 pr-10 text-sm focus:border-[#16B89A] focus:outline-none disabled:bg-[#FAF8F2] ${className}`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={visible ? "Ocultar palavra-passe" : "Mostrar palavra-passe"}
          onClick={() => setVisible((v) => !v)}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6D7A8E] hover:text-[#17243A] p-1 cursor-pointer"
        >
          {visible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {showRequirements && value.length > 0 ? (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] pt-0.5">
          {(
            [
              [checks.minLen, "Mínimo 12 caracteres"],
              [checks.upper, "1 letra maiúscula (A–Z)"],
              [checks.lower, "1 letra minúscula (a–z)"],
              [checks.digit, "1 dígito numérico (0–9)"],
              [checks.symbol, "1 símbolo especial (!@#$%)"],
            ] as [boolean, string][]
          ).map(([ok, label]) => (
            <li
              key={label}
              className={`inline-flex items-center gap-1 ${
                ok ? "text-emerald-800" : "text-[#6D7A8E]"
              }`}
            >
              {ok ? (
                <Check className="h-3 w-3 text-[#0E8A73] shrink-0" aria-hidden="true" />
              ) : (
                <X className="h-3 w-3 text-[#9AA5B4] shrink-0" aria-hidden="true" />
              )}
              <span>{label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
