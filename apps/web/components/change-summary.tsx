import type { Highlight } from "@verishift/db";

const LABEL: Record<Highlight["type"], string> = {
  price: "Price",
  offer: "Offer",
  plan: "Plan",
  limit: "Limit",
  feature: "Feature",
  model: "Model",
  support: "Support",
  terms: "Terms",
  announcement: "Announcement",
  direction: "Direction",
};

// What changed in words: the main point, then the rest with a label for skimming.
export function ChangeSummary({ sentence, highlights }: { sentence: string; highlights: Highlight[] }) {
  return (
    <div className="mt-4 max-w-[64ch] wrap-anywhere">
      <p className="text-lg leading-snug">{sentence}</p>
      {highlights.length > 0 && (
        <ul className="mt-5 grid gap-3 border-t border-line pt-5">
          {highlights.map(({ type, text }, index) => (
            <li key={index} className="grid gap-x-4 sm:grid-cols-[7.5rem_1fr]">
              <span className="text-sm leading-6 font-medium text-quiet">{LABEL[type]}</span>
              <span className="leading-6">{text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
