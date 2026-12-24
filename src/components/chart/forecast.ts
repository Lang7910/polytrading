import type {
  AutoscaleInfo,
  IPrimitivePaneView,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import { createXScale, timeToLogical, type TimeAnchor } from "@/components/chart/time-axis";
import { COLORS } from "@/lib/constants";
import type { ImpliedBands } from "@/lib/implied";

export type ForecastProfile =
  | {
      kind: "distribution";
      /** Unix seconds. */
      endTime: number;
      label: string;
      /** Probability of settling between two neighbouring strikes. */
      buckets: Array<{ low: number; high: number; probability: number }>;
    }
  | {
      kind: "touch";
      endTime: number;
      label: string;
      levels: Array<{ price: number; probability: number; text: string }>;
    }
  | {
      kind: "interest";
      endTime: number;
      label: string;
      maxPain: number | null;
      /** Open options per strike, in coins. */
      levels: Array<{ price: number; call: number; put: number }>;
    };

export interface ForecastState {
  anchor: TimeAnchor;
  spot: number;
  cone: ImpliedBands[];
  profile: ForecastProfile | null;
}

type Point = [x: number, y: number];
type Band = "p10" | "p25" | "p50" | "p75" | "p90";

const SEGMENT_STEPS = 12;
const PROFILE_WIDTH = 96;
const MIN_PROFILE_WIDTH = 32;
const LABEL_HEIGHT = 13;
/** Strikes closer together than this share one pair of open-interest bars. */
const INTEREST_ROW = 8;
const TEXT = "#e6eaf0";
const FONT = "11px system-ui, sans-serif";

function trace(context: CanvasRenderingContext2D, points: Point[]) {
  points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
}

/** Draws what the prediction market implies in the empty space to the right of the last candle. */
export class ForecastPrimitive implements ISeriesPrimitive<Time> {
  private host: SeriesAttachedParameter<Time> | null = null;
  private state: ForecastState | null = null;

  attached(host: SeriesAttachedParameter<Time>) {
    this.host = host;
  }

  detached() {
    this.host = null;
  }

  update(state: ForecastState | null) {
    this.state = state;
    this.host?.requestUpdate();
  }

  /** Keeps the visible part of the cone inside the automatic price range. */
  autoscaleInfo(start: Logical, end: Logical): AutoscaleInfo | null {
    if (!this.state) return null;
    const { anchor, cone } = this.state;
    const visible = cone.filter((bands) => {
      const logical = timeToLogical(anchor, bands.endTime / 1000);
      return logical >= start && logical <= end + 1;
    });
    if (visible.length === 0) return null;
    return {
      priceRange: {
        minValue: Math.min(...visible.map((bands) => bands.p10)),
        maxValue: Math.max(...visible.map((bands) => bands.p90)),
      },
    };
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "normal",
    renderer: () => ({
      draw: (target) => {
        const { host, state } = this;
        const x = host && state && createXScale(host.chart, state.anchor);
        if (!host || !state || !x) return;
        const y = (price: number) => host.series.priceToCoordinate(price) as number | null;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          context.save();
          context.font = FONT;
          this.drawCone(context, state, x, y);
          if (state.profile) this.drawProfile(context, state, state.profile, mediaSize, x, y);
          context.restore();
        });
      },
    }),
  };

  paneViews() {
    return [this.view];
  }

  private drawCone(
    context: CanvasRenderingContext2D,
    { anchor, cone, spot }: ForecastState,
    x: (time: number) => number,
    y: (price: number) => number | null,
  ) {
    if (cone.length === 0) return;
    const start = anchor.time + anchor.interval / 2;

    // Uncertainty accumulates as variance, so between two expiries the distance from the median is
    // interpolated by its square. Only the expiries themselves are market data.
    const nodes = [
      { time: start, p10: spot, p25: spot, p50: spot, p75: spot, p90: spot },
      ...cone.map((bands) => ({ ...bands, time: Math.max(bands.endTime / 1000, start) })),
    ];
    const line = (band: Band): Point[] => {
      const points: Point[] = [];
      nodes.slice(1).forEach((to, index) => {
        const from = nodes[index];
        const [fromOffset, toOffset] = [from[band] - from.p50, to[band] - to.p50];
        for (let step = index === 0 ? 0 : 1; step <= SEGMENT_STEPS; step += 1) {
          const t = step / SEGMENT_STEPS;
          const offset = Math.sqrt(fromOffset ** 2 + (toOffset ** 2 - fromOffset ** 2) * t);
          const price = from.p50 + (to.p50 - from.p50) * t + Math.sign(toOffset || fromOffset) * offset;
          const py = y(price);
          if (py !== null) points.push([x(from.time + (to.time - from.time) * t), py]);
        }
      });
      return points;
    };

    const fill = (upper: Band, lower: Band, alpha: number) => {
      context.beginPath();
      trace(context, [...line(upper), ...line(lower).reverse()]);
      context.closePath();
      context.globalAlpha = alpha;
      context.fill();
    };

    context.fillStyle = COLORS.forecast;
    context.strokeStyle = COLORS.forecast;
    fill("p90", "p10", 0.09);
    fill("p75", "p25", 0.14);

    context.beginPath();
    trace(context, line("p50"));
    context.globalAlpha = 0.9;
    context.lineWidth = 1.5;
    context.stroke();
    for (const bands of cone) {
      const py = y(bands.p50);
      if (py === null) continue;
      context.beginPath();
      context.arc(x(bands.endTime / 1000), py, 2.5, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  private drawProfile(
    context: CanvasRenderingContext2D,
    { anchor }: ForecastState,
    profile: ForecastProfile,
    pane: { width: number; height: number },
    x: (time: number) => number,
    y: (price: number) => number | null,
  ) {
    const expiry = x(profile.endTime);
    const lastCandle = x(anchor.time);
    // Scrolled back into history: the forecast has nothing to do with the candles on screen.
    if (expiry < 0 || lastCandle > pane.width) return;
    // An expiry beyond the right edge is still worth reading next to the last candle, so pin it there.
    const right = Math.min(expiry, pane.width - 4);

    context.strokeStyle = COLORS.forecast;
    context.globalAlpha = 0.45;
    context.lineWidth = 1;
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(right, 0);
    context.lineTo(right, pane.height - 34);
    context.stroke();
    context.setLineDash([]);
    context.globalAlpha = 1;
    context.fillStyle = COLORS.forecast;
    context.textBaseline = "bottom";
    context.textAlign = right > pane.width - 40 ? "right" : "center";
    context.fillText(expiry > right ? `${profile.label} →` : profile.label, right, pane.height - 18);

    // Bars open towards the roomier side, so that a near expiry does not cover the candles.
    const roomRight = pane.width - right - 8;
    const roomLeft = right - lastCandle - 8;
    if (Math.max(roomRight, roomLeft) < MIN_PROFILE_WIDTH) return;
    const opensRight = roomRight >= Math.min(roomLeft, PROFILE_WIDTH);
    const maxWidth = Math.min(PROFILE_WIDTH, opensRight ? roomRight : roomLeft);
    const textX = opensRight ? right + 6 : right - 6;
    context.textAlign = opensRight ? "left" : "right";
    context.textBaseline = "middle";

    if (profile.kind === "distribution") {
      const peak = Math.max(...profile.buckets.map((bucket) => bucket.probability));
      for (const bucket of profile.buckets) {
        const top = y(bucket.high);
        const bottom = y(bucket.low);
        if (top === null || bottom === null || bucket.probability < 0.005) continue;
        const width = Math.max(2, (bucket.probability / peak) * maxWidth);
        const height = Math.max(1, bottom - top - 1);
        context.globalAlpha = 0.3;
        context.fillStyle = COLORS.forecast;
        context.fillRect(opensRight ? right : right - width, top + 0.5, width, height);
        // A bucket can be taller than the pane, so centre the label on the part that shows.
        const labelTop = Math.max(top, 0);
        const labelBottom = Math.min(bottom, pane.height - 34);
        if (labelBottom - labelTop < LABEL_HEIGHT) continue;
        context.globalAlpha = 1;
        context.fillStyle = TEXT;
        context.fillText(`${Math.round(bucket.probability * 100)}%`, textX, (labelTop + labelBottom) / 2);
      }
      return;
    }

    if (profile.kind === "interest") {
      const direction = opensRight ? 1 : -1;
      const rows = new Map<number, { call: number; put: number }>();
      for (const level of profile.levels) {
        const py = y(level.price);
        if (py === null || py < 0 || py > pane.height - 34) continue;
        const key = Math.round(py / INTEREST_ROW);
        const row = rows.get(key) ?? { call: 0, put: 0 };
        rows.set(key, { call: row.call + level.call, put: row.put + level.put });
      }
      const peak = Math.max(...Array.from(rows.values(), (row) => Math.max(row.call, row.put)));
      if (!(peak > 0)) return;
      context.globalAlpha = 0.75;
      for (const [key, row] of rows) {
        const center = key * INTEREST_ROW;
        context.fillStyle = COLORS.up;
        context.fillRect(right, center - 3, direction * (row.call / peak) * maxWidth, 3);
        context.fillStyle = COLORS.down;
        context.fillRect(right, center + 1, direction * (row.put / peak) * maxWidth, 3);
      }
      const pain = profile.maxPain === null ? null : y(profile.maxPain);
      if (pain !== null) {
        context.strokeStyle = TEXT;
        context.globalAlpha = 0.6;
        context.setLineDash([2, 3]);
        context.beginPath();
        context.moveTo(Math.min(lastCandle, right), pain);
        context.lineTo(right + direction * maxWidth, pain);
        context.stroke();
        context.setLineDash([]);
      }
      context.globalAlpha = 1;
      return;
    }

    const start = Math.min(lastCandle, right);
    const taken: number[] = [];
    // Levels arrive nearest to spot first, so those keep their label when the scale gets crowded.
    for (const level of profile.levels) {
      const py = y(level.price);
      if (py === null) continue;
      context.strokeStyle = COLORS.forecast;
      context.globalAlpha = 0.2 + 0.8 * level.probability;
      context.beginPath();
      context.moveTo(start, py);
      context.lineTo(right, py);
      context.stroke();
      if (taken.some((other) => Math.abs(other - py) < LABEL_HEIGHT)) continue;
      taken.push(py);
      context.globalAlpha = 1;
      context.fillStyle = TEXT;
      context.textBaseline = "bottom";
      context.fillText(level.text, textX, opensRight ? py + LABEL_HEIGHT / 2 : py - 1);
    }
    context.globalAlpha = 1;
  }
}
