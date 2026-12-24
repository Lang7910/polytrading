"use client";

import { ChevronsRight, Plus, Trash2 } from "lucide-react";
import { Fragment } from "react";
import { useI18n } from "@/components/i18n-provider";
import {
  clampPeriod,
  MA_COLORS,
  MA_TYPES,
  MAX_AVERAGES,
  MAX_PERIOD,
  MIN_PERIOD,
  type TerminalSettings,
} from "@/components/terminal/settings";
import { Button } from "@/components/ui/button";
import { Menu, MenuToggle } from "@/components/ui/menu";
import { useNow } from "@/hooks/use-now";
import { TIMEFRAMES } from "@/lib/constants";
import { formatClock } from "@/lib/format";
import { EXCHANGE_NAMES, EXCHANGES, parseSource, PRODUCTS } from "@/lib/market-data";
import { MARKET_SESSIONS, regularHours, SESSION_KEYS, type MarketSessionKey } from "@/lib/market-sessions";
import type { ChartIndicators, MAType, MovingAverageConfig } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ToolbarProps {
  settings: TerminalSettings;
  onChange: (update: (previous: TerminalSettings) => TerminalSettings) => void;
  onResetView: () => void;
}

const countTrue = (flags: boolean[]) => flags.filter(Boolean).length;

function AverageRow({
  average,
  onChange,
  onRemove,
}: {
  average: MovingAverageConfig;
  onChange: (patch: Partial<MovingAverageConfig>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-raised">
      <input
        type="checkbox"
        aria-label={t(average.enabled ? "terminal.hide" : "terminal.show")}
        checked={average.enabled}
        onChange={(event) => onChange({ enabled: event.target.checked })}
        className="h-3.5 w-3.5 accent-forecast"
      />
      <span className="h-0.5 w-4 rounded" style={{ backgroundColor: average.color }} />
      <select
        aria-label={t("terminal.movingAverages")}
        value={average.type}
        onChange={(event) => onChange({ type: event.target.value as MAType })}
        className="h-7 flex-1 rounded border bg-canvas px-1.5 text-bright"
      >
        {MA_TYPES.map((type) => (
          <option key={type} value={type}>
            {type.toUpperCase()}
          </option>
        ))}
      </select>
      {/* Uncontrolled and committed on blur: clamping while typing would turn "120" into "2120". */}
      <input
        key={average.period}
        type="number"
        aria-label={t("terminal.period")}
        min={MIN_PERIOD}
        max={MAX_PERIOD}
        defaultValue={average.period}
        onBlur={(event) => {
          const period = clampPeriod(event.target.value, average.period);
          event.target.value = String(period);
          if (period !== average.period) onChange({ period });
        }}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        className="h-7 w-16 rounded border bg-canvas px-1.5 text-right tabular-nums text-bright"
      />
      <button
        type="button"
        aria-label={t("terminal.delete")}
        onClick={onRemove}
        className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-down/15 hover:text-down"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function Toolbar({ settings, onChange, onResetView }: ToolbarProps) {
  const { t } = useI18n();
  const now = useNow(60_000);
  const { indicators, layers, sessionVisibility, source, timeframe } = settings;
  const [exchange, product] = parseSource(source);
  const { movingAverages } = indicators;

  const setIndicators = (patch: Partial<ChartIndicators>) =>
    onChange((previous) => ({ ...previous, indicators: { ...previous.indicators, ...patch } }));
  const setAverages = (update: (averages: MovingAverageConfig[]) => MovingAverageConfig[]) =>
    onChange((previous) => ({
      ...previous,
      indicators: { ...previous.indicators, movingAverages: update(previous.indicators.movingAverages) },
    }));

  const sessionHours = (key: MarketSessionKey) => {
    const { open, close } = regularHours(key, now);
    return t("session.localHours", { hours: `${formatClock(open)}–${formatClock(close)}` });
  };

  return (
    <div className="relative flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5">
      <div role="group" aria-label={t("terminal.timeframe")} className="mr-2 flex">
        {TIMEFRAMES.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={item === timeframe}
            onClick={() => onChange((previous) => ({ ...previous, timeframe: item }))}
            className={cn(
              "h-8 min-w-9 rounded-md px-2 text-xs tabular-nums",
              item === timeframe ? "bg-raised font-semibold text-bright" : "text-muted hover:text-bright",
            )}
          >
            {item}
          </button>
        ))}
      </div>

      <Menu label={`${EXCHANGE_NAMES[exchange]} ${t(`product.${product}`)}`} count={0}>
        <div role="group" aria-label={t("terminal.source")} className="grid grid-cols-[1fr_auto_auto] items-center gap-1 px-2 py-1 text-xs">
          {EXCHANGES.map((item) => (
            <Fragment key={item}>
              <span className="text-body">{EXCHANGE_NAMES[item]}</span>
              {PRODUCTS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={item === exchange && kind === product}
                  onClick={() => onChange((previous) => ({ ...previous, source: `${item}-${kind}` }))}
                  className={cn(
                    "h-7 rounded px-3",
                    item === exchange && kind === product ? "bg-forecast/15 font-medium text-forecast" : "text-muted hover:bg-raised hover:text-bright",
                  )}
                >
                  {t(`product.${kind}`)}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
        <p className="mt-1 border-t px-2 pt-2 text-[11px] leading-4 text-muted">{t("terminal.sourceHint")}</p>
      </Menu>

      <Menu label={t("terminal.movingAverages")} count={countTrue(movingAverages.map((average) => average.enabled))}>
        <div className="text-xs">
          {movingAverages.length === 0 && <p className="px-2 py-1.5 text-muted">{t("terminal.noMa")}</p>}
          {movingAverages.map((average) => (
            <AverageRow
              key={average.id}
              average={average}
              onChange={(patch) =>
                setAverages((all) => all.map((item) => (item.id === average.id ? { ...item, ...patch } : item)))
              }
              onRemove={() => setAverages((all) => all.filter((item) => item.id !== average.id))}
            />
          ))}
          <div className="mt-1 flex items-center justify-between border-t px-2 pt-2">
            <span className="text-muted">{t("terminal.maxMa")}</span>
            <Button
              size="sm"
              variant="green"
              className="gap-1"
              disabled={movingAverages.length >= MAX_AVERAGES}
              onClick={() =>
                setAverages((all) => [
                  ...all,
                  {
                    id: `ma-${Date.now()}`,
                    enabled: true,
                    type: "sma",
                    period: 20,
                    color: MA_COLORS.find((color) => all.every((item) => item.color !== color)) ?? MA_COLORS[all.length % MA_COLORS.length],
                  },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              {t("terminal.add")}
            </Button>
          </div>
        </div>
      </Menu>

      <Menu
        label={t("terminal.indicators")}
        count={countTrue((["volume", "boll", "rsi", "macd", "dfma"] as const).map((key) => indicators[key].enabled))}
      >
        {(
          [
            ["volume", t("terminal.volume")],
            ["boll", "BOLL"],
            ["rsi", "RSI"],
            ["macd", "MACD"],
            ["dfma", "DFMA"],
          ] as const
        ).map(([key, label]) => (
          <MenuToggle
            key={key}
            label={label}
            checked={indicators[key].enabled}
            onChange={(enabled) => setIndicators({ [key]: { ...indicators[key], enabled } })}
          />
        ))}
      </Menu>

      <Menu label={t("terminal.predictions")} count={countTrue([layers.cone, layers.profile, layers.odds])}>
        {(["cone", "profile", "odds"] as const).map((key) => (
          <MenuToggle
            key={key}
            label={t(`layer.${key}`)}
            hint={t(`layer.${key}Hint`)}
            checked={layers[key]}
            onChange={(checked) => onChange((previous) => ({ ...previous, layers: { ...previous.layers, [key]: checked } }))}
          />
        ))}
      </Menu>

      <Menu label={t("terminal.session")} count={countTrue(SESSION_KEYS.map((key) => sessionVisibility[key]))}>
        {SESSION_KEYS.map((key) => (
          <MenuToggle
            key={key}
            label={MARKET_SESSIONS[key].label}
            hint={sessionHours(key)}
            color={MARKET_SESSIONS[key].color}
            checked={sessionVisibility[key]}
            onChange={(checked) =>
              onChange((previous) => ({
                ...previous,
                sessionVisibility: { ...previous.sessionVisibility, [key]: checked },
              }))
            }
          />
        ))}
      </Menu>

      <Button size="sm" variant="ghost" className="ml-auto gap-1.5 px-2.5" aria-label={t("terminal.resetView")} onClick={onResetView}>
        <ChevronsRight className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">{t("terminal.resetView")}</span>
      </Button>
    </div>
  );
}
