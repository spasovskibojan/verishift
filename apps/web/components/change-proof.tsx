import type { PublicChange } from "@verishift/db";
import { allPlaces, dayOf, formatTime } from "../lib/timeline.ts";
import { ChangedPlaces } from "./change-entry.tsx";
import { ChangeSummary } from "./change-summary.tsx";

// Everything we know about one change: when we saw both versions, where, and every line that is different.
export function ChangeProof({ change }: { change: PublicChange }) {
  const { company, slug, url, details, sentence, highlights } = change;

  return (
    <article className="pt-14 sm:pt-20">
      <h1 className="display wrap-anywhere">{company} changed its pricing page</h1>
      {sentence && <ChangeSummary sentence={sentence} highlights={highlights} />}
      <dl className="mt-8 grid gap-x-10 gap-y-4 sm:grid-cols-3">
        {datesOf(change).map(({ label, value }) => (
          <div key={label}>
            <dt className="text-sm text-quiet">{label}</dt>
            <dd className="mt-1 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 flex flex-wrap gap-x-6 text-sm">
        <a href={url} rel="noopener nofollow" className="link py-2">
          Pricing page of {company}
        </a>
        <a href={`/companies/${slug}`} className="link py-2">
          All changes at {company}
        </a>
      </p>
      <section className="card mt-8 px-5 pb-6 sm:px-7 sm:pb-7" aria-label="What changed">
        <ChangedPlaces {...allPlaces(details)} />
      </section>
    </article>
  );
}

function datesOf(change: PublicChange): { label: string; value: string }[] {
  if (change.isHistorical) {
    return [
      { label: "When it changed", value: dayOf(change) },
      { label: "Source", value: "Two copies in the Common Crawl archive" },
    ];
  }
  const { previousSeenAt, firstSeenAt, date } = change;
  return [
    ...(previousSeenAt ? [{ label: "Old version last seen", value: formatTime(previousSeenAt) }] : []),
    { label: "New version first seen", value: formatTime(firstSeenAt) },
    { label: "Confirmed by a second check", value: formatTime(date) },
  ];
}
