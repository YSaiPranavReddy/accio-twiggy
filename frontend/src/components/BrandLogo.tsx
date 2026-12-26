import React from "react";

interface Props {
  compact?: boolean;
  subtitle?: string;
  tone?: "dark" | "light";
}

export const BrandLogo: React.FC<Props> = ({
  compact = false,
  subtitle = "AI Dining Concierge",
  tone = "dark",
}) => {
  const isLight = tone === "light";

  return (
    <div className="flex items-center gap-3 select-none">
      <div
        className={`relative rounded-xl p-[1px] shrink-0 ${
          isLight
            ? "bg-gradient-to-br from-gold-500 via-gold-400 to-forest-700/60 shadow-soft"
            : "bg-gradient-to-br from-gold-300 via-gold-500/70 to-gold-300/30 shadow-[0_0_24px_-6px_rgba(193,155,83,0.45)]"
        } ${compact ? "w-9 h-9" : "w-11 h-11"}`}
      >
        <div
          className={`w-full h-full rounded-[11px] flex items-center justify-center ${
            isLight
              ? "bg-gradient-to-br from-forest-900 to-forest-800"
              : "bg-gradient-to-br from-forest-900 to-forest-950"
          }`}
        >
          <svg
            viewBox="0 0 32 32"
            fill="none"
            className={compact ? "w-5 h-5" : "w-6 h-6"}
            aria-hidden="true"
          >
            <path
              d="M7 22h18M9 19a7 7 0 0 1 14 0"
              stroke="#e0c896"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <circle cx="16" cy="10" r="1.4" fill="#d2b372" />
            <path
              d="M16 4.5v2M11 7.2l1.2 1.2M21 7.2l-1.2 1.2"
              stroke="#e0c896"
              strokeWidth="1.2"
              strokeLinecap="round"
              opacity="0.75"
            />
          </svg>
        </div>
      </div>

      <div className="flex flex-col">
        <div className="flex items-baseline gap-1 leading-none">
          <span
            className={`font-serif font-semibold tracking-[-0.01em] ${
              isLight ? "text-forest-950" : "text-[#f6f5f0]"
            } ${compact ? "text-[18px]" : "text-[22px]"}`}
          >
            Twiggy
          </span>
          <span
            className={`font-serif italic font-semibold ${
              isLight ? "text-gold-600" : "text-gold-300"
            } ${compact ? "text-[18px]" : "text-[22px]"}`}
          >
            Genie
          </span>
        </div>
        {subtitle && (
          <div className="flex items-center gap-1.5 mt-1">
            <span className={`w-3 h-[1px] ${isLight ? "bg-gold-500/70" : "bg-gold-400/60"}`} />
            <span
              className={`text-[8.5px] font-semibold tracking-[0.2em] uppercase truncate max-w-[180px] ${
                isLight ? "text-silver-500" : "text-silver-300/85"
              }`}
            >
              {subtitle}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
