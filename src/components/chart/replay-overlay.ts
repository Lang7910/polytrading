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
import type { DatedGhost } from "@/lib/replay";

/** Past stretches of price, laid over the chart so that they carry on from the latest close. */
export interface ReplayOverlay {
  /** Moment and price of that close, unix seconds. */
  from: number;
  price: number;
  ghosts: DatedGhost[];
  /** `time` of the one that is being looked at. It is drawn over the candles it was compared with, too. */
  focused: number | null;
}

interface OverlayState extends ReplayOverlay {
  anchor: TimeAnchor;
}

const MEDIAN = "#e6eaf0";

function middleOf(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
}

export class ReplayPrimitive implements ISeriesPrimitive<Time> {
  private host: SeriesAttachedParameter<Time> | null = null;
  private state: OverlayState | null = null;

  attached(host: SeriesAttachedParameter<Time>) {
    this.host = host;
  }

  detached() {
    this.host = null;
  }

  update(state: OverlayState | null) {
    this.state = state;
    this.host?.requestUpdate();
  }

  /** Keeps the ghosts inside the automatic price range while they are on screen. */
  autoscaleInfo(start: Logical, end: Logical): AutoscaleInfo | null {
    if (!this.state || this.state.ghosts.length === 0) return null;
    const { anchor, from, price, ghosts } = this.state;
    const first = timeToLogical(anchor, from);
    const shown = Math.min(ghosts[0].after.length, Math.floor(end - first) + 1);
    if (shown <= 0 || first < start) return null;
    const moves = ghosts.flatMap(({ after }) => after.slice(0, shown));
    return {
      priceRange: { minValue: price * Math.exp(Math.min(...moves)), maxValue: price * Math.exp(Math.max(...moves)) },
    };
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "top",
    renderer: () => ({
      draw: (target) => {
        const { host, state } = this;
        const x = host && state && createXScale(host.chart, state.anchor);
        if (!host || !state || !x) return;
        const { anchor, from, price, ghosts, focused } = state;

        target.useMediaCoordinateSpace(({ context }) => {
          /** Draws log distances from the starting price; the first of them lies `offset` candles from it. */
          const line = (moves: number[], offset: number) => {
            context.beginPath();
            let isDrawing = false;
            moves.forEach((move, index) => {
              const y = host.series.priceToCoordinate(price * Math.exp(move));
              if (y === null) return;
              const at = x(from + (offset + index) * anchor.interval);
              if (isDrawing) context.lineTo(at, y);
              else context.moveTo(at, y);
              isDrawing = true;
            });
            context.stroke();
          };

          context.save();
          context.lineJoin = "round";
          context.lineWidth = 1;
          for (const { time, after } of ghosts) {
            if (time === focused) continue;
            context.strokeStyle = after[after.length - 1] >= 0 ? COLORS.up : COLORS.down;
            context.globalAlpha = focused === null ? 0.38 : 0.14;
            line([0, ...after], 0);
          }

          const ghost = ghosts.find(({ time }) => time === focused);
          context.globalAlpha = 1;
          context.strokeStyle = MEDIAN;
          if (ghost) {
            context.lineWidth = 1.5;
            line(ghost.before, 1 - ghost.before.length);
            context.strokeStyle = ghost.after[ghost.after.length - 1] >= 0 ? COLORS.up : COLORS.down;
            context.lineWidth = 2;
            line([0, ...ghost.after], 0);
          } else if (ghosts.length > 0) {
            context.lineWidth = 2;
            line([0, ...ghosts[0].after.map((_, index) => middleOf(ghosts.map(({ after }) => after[index])))], 0);
          }
          context.restore();
        });
      },
    }),
  };

  paneViews() {
    return [this.view];
  }
}
