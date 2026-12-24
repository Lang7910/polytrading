"use client";

import { CandlestickChart } from "lucide-react";
import { AuthControls } from "@/components/auth-controls";
import { useI18n } from "@/components/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { useTickers } from "@/hooks/use-tickers";
import { ASSETS } from "@/lib/constants";
import { changeTone, formatPrice, formatSignedPercent } from "@/lib/format";
import type { Asset, ConnectionStatus, PriceSource } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface FeedStatus {
  label: string;
  status: ConnectionStatus;
  detail: string;
}

const DOT: Record<ConnectionStatus, string> = {
  live: "bg-forecast",
  connecting: "bg-amber-400",
  offline: "bg-down",
};

interface HeaderProps {
  source: PriceSource;
  asset: Asset;
  feeds: FeedStatus[];
  onAssetChange: (asset: Asset) => void;
}

export function Header({ source, asset, feeds, onAssetChange }: HeaderProps) {
  const { t } = useI18n();
  const tickers = useTickers(source);
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-5 border-b bg-panel px-3 lg:flex-nowrap lg:px-4">
      <h1 className="flex h-14 items-center gap-2 text-[15px] font-semibold text-bright">
        <CandlestickChart className="h-[18px] w-[18px] text-forecast" />
        PolyTrading
      </h1>

      <nav
        aria-label={t("terminal.asset")}
        className="order-last -mx-3 flex w-[calc(100%+1.5rem)] overflow-x-auto border-t px-1 [scrollbar-width:none] lg:order-none lg:mx-0 lg:w-auto lg:flex-1 lg:border-t-0 lg:px-0"
      >
        {ASSETS.map((item) => {
          const ticker = tickers[item];
          const isActive = item === asset;
          return (
            <button
              key={item}
              type="button"
              aria-pressed={isActive}
              onClick={() => onAssetChange(item)}
              className={cn(
                "relative flex h-14 min-w-[104px] flex-col justify-center px-3 text-left tabular-nums hover:bg-raised/60",
                isActive && "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-forecast",
              )}
            >
              <span className="flex items-baseline gap-2 text-[11px]">
                <span className={isActive ? "font-semibold text-bright" : "text-body"}>{item}</span>
                {ticker && (
                  <span className={changeTone(ticker.changePct)}>
                    {formatSignedPercent(ticker.changePct)}
                  </span>
                )}
              </span>
              <span className={cn("text-[13px]", isActive ? "font-semibold text-bright" : "text-body")}>
                {ticker ? formatPrice(ticker.price, item) : "–"}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-3">
        {feeds.map(({ label, status, detail }) => (
          <span key={label} title={`${label}: ${detail}`} className="flex items-center gap-1.5 text-[11px] text-muted">
            <span className={cn("h-1.5 w-1.5 rounded-full", DOT[status])} />
            {label}
            <span className="sr-only">{detail}</span>
          </span>
        ))}
        <LanguageToggle />
        <AuthControls />
      </div>
    </header>
  );
}
