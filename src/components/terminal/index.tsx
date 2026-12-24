"use client";

import dynamic from "next/dynamic";

/** Browser-only: the first render depends on saved settings, the local timezone and the current time. */
export const TradingTerminal = dynamic(() => import("@/components/terminal/terminal").then((module) => module.Terminal), {
  ssr: false,
  loading: () => <div className="min-h-dvh" />,
});
