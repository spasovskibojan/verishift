import type { PublicChange } from "@verishift/db";
import { shownPlaces } from "../lib/timeline.ts";

export function ChangeEntry({ change: { company, url, details } }: { change: PublicChange }) {
  const { places, longTexts, hidden } = shownPlaces(details);

  return (
    <li className="card px-5 pt-5 pb-6 sm:px-7 sm:pt-6 sm:pb-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-xl leading-tight font-semibold tracking-tight">{company}</h4>
        <a href={url} rel="noopener nofollow" className="link -my-2 py-2 text-sm">
          Pricing page<span className="sr-only"> of {company}</span>
        </a>
      </div>
      <div className="mt-5 grid gap-5">
        {places.map(({ heading, removed, added }, index) => (
          <section key={index} className="border-t border-line pt-5">
            {heading && <h5 className="mb-3 font-medium wrap-anywhere">{heading}</h5>}
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {removed.length > 0 && <Lines label={added.length > 0 ? "Before" : "Removed"} lines={removed} isOld />}
              {added.length > 0 && <Lines label={removed.length > 0 ? "After" : "Added"} lines={added} />}
            </dl>
          </section>
        ))}
        {longTexts && <p className="border-t border-line pt-5 wrap-anywhere text-quiet">{longTexts}</p>}
        {hidden > 0 && (
          <p className="text-sm text-quiet">
            And {hidden} more {hidden === 1 ? "place" : "places"} on the page.
          </p>
        )}
      </div>
    </li>
  );
}

function Lines({ label, lines, isOld = false }: { label: string; lines: string[]; isOld?: boolean }) {
  return (
    <div>
      <dt className={`text-sm font-medium ${isOld ? "text-old" : "text-new"}`}>{label}</dt>
      {lines.map((line, index) => (
        <dd key={index} className={`mt-1 leading-snug wrap-anywhere ${isOld ? "text-quiet" : ""}`}>
          {line}
        </dd>
      ))}
    </div>
  );
}
