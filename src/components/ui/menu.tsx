"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A toolbar button with a panel of controls that closes on Escape or a click elsewhere. */
export function Menu({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={rootRef} className="sm:relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className={cn(
          "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs text-body hover:bg-raised hover:text-bright",
          isOpen && "bg-raised text-bright",
        )}
      >
        {label}
        {count > 0 && <span className="tabular-nums text-muted">{count}</span>}
        <ChevronDown className={cn("h-3 w-3 text-muted transition-transform", isOpen && "rotate-180")} />
      </button>
      {isOpen && (
        <div className="absolute inset-x-3 z-40 mt-1 rounded-lg border bg-panel p-2 shadow-2xl shadow-black/60 sm:inset-x-auto sm:left-0 sm:w-72">
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuToggle({
  label,
  hint,
  color,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  color?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-xs text-bright hover:bg-raised">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 accent-forecast"
      />
      <span className="flex-1">
        {label}
        {hint && <span className="mt-0.5 block leading-4 text-muted">{hint}</span>}
      </span>
      {color && <span className="mt-1 h-2 w-2 rounded-full" style={{ backgroundColor: color }} />}
    </label>
  );
}
