"use client";

export function InlineInput({
  value, placeholder, onChange, className = "text-[15px]",
}: { value: string; placeholder: string; onChange: (v: string) => void; className?: string }) {
  return (
    <span className="relative inline-grid max-w-full shrink-0 -mx-[5px]">
      <span aria-hidden className={`invisible max-w-full overflow-hidden whitespace-pre border border-transparent px-1 py-0.5 ${className} max-sm:!text-[16px]`}>
        {value || placeholder}
      </span>
      <input
        className={`ghost-input absolute inset-0 w-full min-w-0 ${className}`}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}
