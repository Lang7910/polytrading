import type { OptionVenue } from "@/lib/options";

/** Short tags for cramped cells, always explained by a legend next to them. */
export const VENUE_LABELS: Record<OptionVenue, { tag: string; name: string }> = {
  deribit: { tag: "D", name: "Deribit" },
  "deribit-usdc": { tag: "U", name: "Deribit USDC" },
  bybit: { tag: "B", name: "Bybit" },
  okx: { tag: "O", name: "OKX" },
};
