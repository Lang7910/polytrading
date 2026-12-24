import type {
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts";
import { createXScale, type TimeAnchor } from "@/components/chart/time-axis";

export interface SessionBand {
  open: number;
  close: number;
  color: string;
  label: string;
  /** Pre-market, after-hours and night trading: marked on the axis only. */
  isExtended?: boolean;
}

/** Shades exchange trading hours behind the candles. */
export class SessionBandsPrimitive implements ISeriesPrimitive<Time> {
  private host: SeriesAttachedParameter<Time> | null = null;
  private bands: SessionBand[] = [];
  private anchor: TimeAnchor | null = null;

  attached(host: SeriesAttachedParameter<Time>) {
    this.host = host;
  }

  detached() {
    this.host = null;
  }

  update(bands: SessionBand[], anchor: TimeAnchor | null) {
    this.bands = bands;
    this.anchor = anchor;
    this.host?.requestUpdate();
  }

  private readonly view: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: () => ({
      draw: (target) => {
        const x = this.host && this.anchor && createXScale(this.host.chart, this.anchor);
        if (!x) return;
        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          context.font = "10px system-ui, sans-serif";
          context.textBaseline = "bottom";
          for (const band of this.bands) {
            const left = x(band.open);
            const width = x(band.close) - left;
            if (left + width < 0 || left > mediaSize.width) continue;
            context.fillStyle = band.color;
            if (!band.isExtended) {
              context.globalAlpha = 0.055;
              context.fillRect(left, 0, width, mediaSize.height);
            }
            context.globalAlpha = band.isExtended ? 0.3 : 0.7;
            context.fillRect(left, mediaSize.height - 2, width - (band.isExtended ? 1 : 0), 2);
            if (context.measureText(band.label).width + 8 <= width) {
              context.globalAlpha = band.isExtended ? 0.55 : 0.7;
              context.fillText(band.label, left + 4, mediaSize.height - 4);
            }
          }
          context.globalAlpha = 1;
        });
      },
    }),
  };

  paneViews() {
    return [this.view];
  }
}
