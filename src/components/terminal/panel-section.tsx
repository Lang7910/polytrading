import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

export function PanelSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="border-b px-4 py-3.5 last:border-b-0">
      <h2 className="text-[13px] font-semibold text-bright">{title}</h2>
      {hint && <p className="mt-0.5 text-[11px] leading-4 text-muted">{hint}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

export function MarketLink({ slug, label }: { slug: string; label: string }) {
  return (
    <a
      href={`https://polymarket.com/event/${encodeURIComponent(slug)}`}
      target="_blank"
      rel="noreferrer"
      title={label}
      aria-label={label}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted hover:bg-raised hover:text-bright"
    >
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}
