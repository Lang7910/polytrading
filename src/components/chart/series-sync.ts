import type { ISeriesApi, SeriesType, Time, UTCTimestamp } from "lightweight-charts";

interface Synced {
  version: string;
  first: number;
  last: number;
}

export interface TimedPoint {
  time: number;
}

/**
 * Feeds a series the smallest change that brings it up to date. A tick touches only the last bar,
 * so replacing thousands of points every second would be wasted work.
 *
 * `version` must change whenever the same timestamps can carry different values, such as another
 * symbol or another moving-average period.
 */
export function createSeriesSync() {
  const synced = new WeakMap<object, Synced>();

  return function sync<T extends SeriesType>(
    series: ISeriesApi<T>,
    data: readonly TimedPoint[],
    version: string,
    timeOffset: number,
  ) {
    // The chart renders timestamps as UTC. Shifting them is the documented way to show local time.
    const shift = (point: TimedPoint) =>
      ({ ...point, time: (point.time + timeOffset) as UTCTimestamp }) as unknown as Parameters<typeof series.update>[0];

    const previous = synced.get(series);
    if (data.length === 0) {
      if (previous) series.setData([]);
      synced.delete(series);
      return;
    }

    const first = data[0].time;
    const last = data[data.length - 1].time;
    if (previous && previous.version === version && previous.first === first && last >= previous.last) {
      let index = data.length - 1;
      while (index > 0 && data[index - 1].time >= previous.last) index -= 1;
      for (; index < data.length; index += 1) series.update(shift(data[index]));
    } else {
      series.setData(data.map(shift) as Parameters<typeof series.setData>[0]);
    }
    synced.set(series, { version, first, last });
  };
}

export type AnySeries = ISeriesApi<SeriesType, Time>;
