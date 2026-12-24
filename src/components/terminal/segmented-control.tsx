import { cn } from "@/lib/utils";

interface SegmentedControlProps<T extends string> {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({ options, value, onChange, className }: SegmentedControlProps<T>) {
  return (
    <div className={cn("flex w-fit rounded-md bg-canvas p-0.5 text-[11px] text-muted", className)} role="group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn("rounded px-2 py-0.5", option.value === value ? "bg-raised text-bright" : "hover:text-bright")}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
