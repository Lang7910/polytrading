import { probabilityBelow } from "./storm.ts";
import type { Asset } from "./types";

/**
 * Whether options look dear next to the volatility that the storm model expects.
 *
 * Measured on real trades of BTC and ETH options on Deribit from 24 November 2024 to 24 December
 * 2026, each day from 08:00 to 09:00 UTC, with the forecast made from the candles closed by then and
 * weights that knew only the past. Over those two years the market's own volatility was the better
 * forecast at every distance, so a gap says more about what the model misses than about a bargain.
 */
interface Tenor {
  /** Days to expiry that this row covers, up to and not including. */
  until: number;
  /** log(market / model) at evenly spaced probabilities from 0 to 1. */
  gaps: number[];
  /** How often volatility then came in below the market's: cheapest fifth, middle, dearest fifth. */
  below: [Below, Below, Below];
}

interface Below {
  share: number;
  /** 99% margin of error. Contracts that ran at the same time count as one case. */
  low: number;
  high: number;
}

const TENORS: Tenor[] = [
  {
    until: 1.5,
    gaps: [
      -0.847, -0.559, -0.355, -0.205, -0.13, -0.087, -0.053, -0.029, -0.006, 0.017, 0.033, 0.053, 0.075, 0.096, 0.119,
      0.153, 0.181, 0.214, 0.26, 0.343, 0.504,
    ],
    below: [
      { share: 0.6, low: 0.5, high: 0.68 },
      { share: 0.54, low: 0.49, high: 0.6 },
      { share: 0.58, low: 0.49, high: 0.67 },
    ],
  },
  {
    until: 4,
    gaps: [
      -0.56, -0.369, -0.297, -0.23, -0.188, -0.151, -0.121, -0.093, -0.067, -0.043, -0.019, 0.001, 0.023, 0.048, 0.071,
      0.096, 0.125, 0.155, 0.192, 0.253, 0.39,
    ],
    below: [
      { share: 0.47, low: 0.36, high: 0.58 },
      { share: 0.54, low: 0.45, high: 0.63 },
      { share: 0.6, low: 0.48, high: 0.7 },
    ],
  },
  {
    until: 9.5,
    gaps: [
      -0.414, -0.281, -0.229, -0.192, -0.168, -0.143, -0.121, -0.103, -0.084, -0.066, -0.05, -0.031, -0.014, 0.004,
      0.026, 0.052, 0.08, 0.12, 0.158, 0.214, 0.338,
    ],
    below: [
      { share: 0.41, low: 0.27, high: 0.57 },
      { share: 0.55, low: 0.4, high: 0.68 },
      { share: 0.63, low: 0.47, high: 0.76 },
    ],
  },
  {
    until: 18,
    gaps: [
      -0.382, -0.27, -0.234, -0.204, -0.179, -0.161, -0.143, -0.127, -0.111, -0.094, -0.081, -0.066, -0.051, -0.036,
      -0.019, -0.001, 0.022, 0.048, 0.075, 0.115, 0.206,
    ],
    below: [
      { share: 0.5, low: 0.31, high: 0.69 },
      { share: 0.53, low: 0.35, high: 0.71 },
      { share: 0.63, low: 0.43, high: 0.8 },
    ],
  },
  {
    until: 46,
    gaps: [
      -0.388, -0.303, -0.259, -0.228, -0.206, -0.186, -0.17, -0.155, -0.138, -0.121, -0.107, -0.094, -0.08, -0.066,
      -0.052, -0.034, -0.015, 0.008, 0.038, 0.073, 0.146,
    ],
    below: [
      { share: 0.5, low: 0.23, high: 0.77 },
      { share: 0.52, low: 0.25, high: 0.78 },
      { share: 0.54, low: 0.27, high: 0.8 },
    ],
  },
];

/** Contracts closer or further than these were not part of the measurement. */
export const MIN_DAYS = 0.9;
export const MAX_DAYS = TENORS[TENORS.length - 1].until;

/** The coins whose options trade enough to have been measured. */
export const isMeasured = (asset: Asset) => asset === "BTC" || asset === "ETH";

export interface Dearness {
  /** 0 is the cheapest that options at this distance have been next to the model, 1 the dearest. */
  rank: number;
  level: "cheap" | "usual" | "dear";
  below: Below;
}

export function dearness(market: number, model: number, days: number): Dearness | null {
  if (days < MIN_DAYS) return null;
  const tenor = TENORS.find(({ until }) => days < until);
  if (!tenor) return null;
  const rank = probabilityBelow(tenor.gaps, Math.log(market / model));
  const index = rank < 0.2 ? 0 : rank <= 0.8 ? 1 : 2;
  return { rank, level: (["cheap", "usual", "dear"] as const)[index], below: tenor.below[index] };
}
