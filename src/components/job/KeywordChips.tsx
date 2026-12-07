import type { KeywordItem } from "@/lib/keywordStatus";

export function KeywordChips({ items, tone = "light" }: { items: KeywordItem[]; tone?: "light" | "dark" }) {
  if (items.length === 0) return null;
  const dark = tone === "dark";
  return (
    <ul aria-label="Keywords from the posting" className="flex flex-wrap gap-1.5">
      {items.map(({ keyword, found }) => (
        <li key={keyword}>
          {found ? (
            <span
              title="On your resume"
              className={`inline-flex items-center rounded-[4px] px-2 py-0.5 text-[13px] ${dark ? "text-[#f4f4f5] bg-good/25" : "text-fg bg-good/[0.07]"}`}
            >
              <span className="sr-only">On your resume: </span>
              {keyword}
            </span>
          ) : (
            <span
              title="Missing from your resume"
              className={`inline-flex items-center rounded-[4px] px-2 py-0.5 text-[13px] ${dark ? "text-[#f4f4f5] bg-bad/25" : "text-fg bg-bad/[0.07]"}`}
            >
              <span className="sr-only">Missing from your resume: </span>
              {keyword}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
