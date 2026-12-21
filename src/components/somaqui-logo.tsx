import React, { useId } from "react";

/**
 * Wordmark oficial SOMAQUI — Proposta A "Orbital Q" (ADN SpaceX).
 * Tipografia aeroespacial estendida em caixa alta com arco orbital ascendente saindo do Q.
 * SVG vectorial puro para nitidez perfeita em ecrãs Retina, modo claro/escuro e impressão A4.
 */
export function SomaquiWordmark({
  className = "h-6 w-auto",
  variant = "color",
}: {
  className?: string;
  variant?: "color" | "inverse" | "mono";
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `sq-orbit-${uid}`;
  const aClipId = `sq-a-clip-${uid}`;

  const strokeColor = variant === "inverse" ? "#FFFFFF" : "#090D14";
  const inkClass = variant === "color" ? "somaqui-wordmark-ink" : undefined;
  const arcStart = variant === "mono" ? "#090D14" : variant === "inverse" ? "#1D9BF0" : "#005288";
  const arcEnd = variant === "mono" ? "#090D14" : variant === "inverse" ? "#BAE6FD" : "#1D9BF0";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 436 74"
      className={className}
      role="img"
      aria-label="SOMAQUI"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={arcStart} className={variant === "color" ? "somaqui-orbit-start" : undefined} />
          <stop offset="100%" stopColor={arcEnd} className={variant === "color" ? "somaqui-orbit-end" : undefined} />
        </linearGradient>
        <clipPath id={aClipId}>
          <rect x="196" y="21.8" width="74" height="38.4" />
        </clipPath>
      </defs>

      <g
        fill="none"
        stroke={strokeColor}
        strokeWidth="6.4"
        strokeLinecap="square"
        strokeLinejoin="miter"
        className={inkClass}
      >
        {/* S — caixa alta aeroespacial estendida */}
        <path
          d="M 55 29 C 55 26.2 52.8 25 49 25 H 19 C 14.5 25 12 27.4 12 31.5 V 34.5 C 12 38.6 14.5 41 19 41 H 49 C 53.5 41 56 43.4 56 47.5 V 50.5 C 56 54.6 53.5 57 49 57 H 18 C 14.2 57 12 55.6 12 53"
          strokeLinecap="butt"
        />

        {/* O — rectângulo largo de cantos precisos */}
        <rect x="74" y="25" width="46" height="32" rx="6.5" />

        {/* M — geometria larga de engenharia */}
        <path d="M 139 60.2 V 25 H 141.5 L 165 50.5 L 188.5 25 H 191 V 60.2" strokeLinecap="butt" />

        {/* A — apex limpo e espaçado */}
        <path
          d="M 207.8 62 L 231 25 H 235 L 258.2 62"
          strokeLinecap="butt"
          clipPath={`url(#${aClipId})`}
        />
        <path d="M 218.5 48.5 H 247.5" strokeLinecap="butt" />

        {/* Q — corpo largo com perna diagonal precisa */}
        <rect x="275" y="25" width="46" height="32" rx="6.5" />
        <path d="M 302 57 L 311.5 67" strokeLinecap="butt" />

        {/* U — caixa alta estendida */}
        <path
          d="M 340 21.8 V 50.5 C 340 54.6 342.5 57 347 57 H 379 C 383.5 57 386 54.6 386 50.5 V 21.8"
          strokeLinecap="butt"
        />

        {/* I — vertical precisa */}
        <path d="M 405 21.8 V 60.2" strokeLinecap="butt" />
      </g>

      {/* Arco Orbital SpaceX — nasce no interior inferior do Q e rasga em curva ascendente sobre UI */}
      <path
        d="M 281 55.2 C 306 34.5 344 17.8 424 7.5 C 351 22.8 314 39.2 293.5 55.2 Z"
        fill={`url(#${gradId})`}
        className={variant === "color" ? "somaqui-wordmark-tail" : undefined}
      />
    </svg>
  );
}

/**
 * Emblema compacto "Q Orbital" para barra lateral recolhida e espaços quadrados.
 */
export function SomaquiOrbitalMark({
  className = "h-8 w-8",
}: {
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `sq-mark-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="SOMAQUI"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#1D9BF0" />
          <stop offset="100%" stopColor="#BAE6FD" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="12" fill="#05070B" />
      <rect
        x="14"
        y="19"
        width="32"
        height="24"
        rx="5.5"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="4.6"
      />
      <path d="M 34 43 L 41 51" fill="none" stroke="#FFFFFF" strokeWidth="4.6" strokeLinecap="butt" />
      <path d="M 19 41.5 C 29 29 41 19 57 12 C 43 22 33 32 25.5 41.5 Z" fill={`url(#${gradId})`} />
    </svg>
  );
}
