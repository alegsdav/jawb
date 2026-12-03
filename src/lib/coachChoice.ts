export type ChoiceMode = "examples" | "questions";

export const CHOICES: { mode: ChoiceMode; label: string; busyText: string }[] = [
  { mode: "examples", label: "Examples", busyText: "Finding examples for this bullet" },
  { mode: "questions", label: "Question me", busyText: "Writing questions about this bullet" },
];

export function choiceOfStage(kind: "choose" | "examples" | "resolve" | "questions"): ChoiceMode | null {
  if (kind === "choose") return null;
  return kind === "questions" ? "questions" : "examples";
}

export function choiceClass(mode: ChoiceMode, zoom: ChoiceMode | null): string {
  const base = "min-w-0 overflow-hidden rounded-md border text-left transition-[flex-grow,flex-basis,border-color,font-size,padding,opacity,visibility] duration-300 ease-out motion-reduce:transition-none";
  if (zoom === null) return `${base} grow basis-0 border-border px-3 py-2.5 text-[14px] text-fg hover:bg-surface-2`;
  if (zoom === mode) return `${base} grow basis-0 border-transparent px-0 py-2.5 text-[17px] font-medium text-fg cursor-default`;
  return `${base} grow-0 basis-0 border-transparent px-0 py-2.5 text-[14px] opacity-0 invisible`;
}

export const rowGapClass = (zoom: ChoiceMode | null) => `flex transition-[gap] duration-300 ease-out motion-reduce:transition-none ${zoom ? "gap-0" : "gap-2"}`;
