import type { Share } from "@/lib/odds-history";
import { cn } from "@/lib/utils";

/** Colour only where the whole margin of error lies on one side of even odds. */
export function shareTone({ low, high }: Share) {
  return low > 0.5 ? "text-up" : high < 0.5 ? "text-down" : "text-bright";
}

/**
 * A share of rises on a scale from 0 to 100%: the dot is what happened, the band its margin of error,
 * and the hollow tick what the odds had said.
 */
export function ShareBar({ share, odds }: { share: Share; odds?: number }) {
  const fill = share.low > 0.5 ? "bg-up" : share.high < 0.5 ? "bg-down" : "bg-body";
  return (
    <span className="relative block h-4" aria-hidden>
      <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <span className="absolute inset-y-0.5 left-1/2 w-px bg-muted/60" />
      <span
        className={cn("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full opacity-35", fill)}
        style={{ left: `${share.low * 100}%`, width: `${(share.high - share.low) * 100}%` }}
      />
      {odds !== undefined && (
        <span
          className="absolute top-1/2 h-3 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-sm bg-forecast"
          style={{ left: `${odds * 100}%` }}
        />
      )}
      <span
        className={cn(
          "absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel",
          fill,
        )}
        style={{ left: `${share.value * 100}%` }}
      />
    </span>
  );
}
