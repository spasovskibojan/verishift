import type { TextPart } from "@verishift/core";
import type { PublicChange } from "@verishift/db";
import { type Place, shownPlaces } from "../lib/timeline.ts";

export function ChangeEntry({ change: { company, url, details } }: { change: PublicChange }) {
  const { places, hidden } = shownPlaces(details);

  return (
    <li className="card px-5 pt-5 pb-6 sm:px-7 sm:pt-6 sm:pb-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-xl leading-tight font-semibold tracking-tight">{company}</h4>
        <a href={url} rel="noopener nofollow" className="link -my-2 py-2 text-sm">
          Pricing page<span className="sr-only"> of {company}</span>
        </a>
      </div>
      <div className="mt-5 grid gap-5">
        {places.map((place, index) => (
          <ChangedPlace key={index} place={place} />
        ))}
        {hidden > 0 && <More count={hidden} noun="place" />}
      </div>
    </li>
  );
}

function ChangedPlace({ place: { heading, replaced, removed, added, hidden } }: { place: Place }) {
  return (
    <section className="grid gap-4 border-t border-line pt-5">
      {heading && <h5 className="font-medium wrap-anywhere">{heading}</h5>}
      {replaced.map(({ before, after }, index) => (
        <dl key={index} className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <Lines label="Before" lines={[before]} isOld />
          <Lines label="After" lines={[after]} />
        </dl>
      ))}
      {removed.length + added.length > 0 && (
        <dl className="grid gap-4">
          {removed.length > 0 && <Lines label="Removed" lines={removed} isOld />}
          {added.length > 0 && <Lines label="Added" lines={added} />}
        </dl>
      )}
      {hidden > 0 && <More count={hidden} noun="line" />}
    </section>
  );
}

function Lines({ label, lines, isOld = false }: { label: string; lines: TextPart[][]; isOld?: boolean }) {
  return (
    <div>
      <dt className={`text-sm font-medium ${isOld ? "text-old" : "text-new"}`}>{label}</dt>
      {lines.map((parts, index) => (
        <dd key={index} className={`mt-1 leading-normal wrap-anywhere ${isOld ? "text-quiet" : ""}`}>
          {parts.map(({ text, isChanged }, position) =>
            isChanged ? (
              <mark key={position} className={`rounded-sm box-decoration-clone px-0.5 ${isOld ? "bg-old-wash text-old" : "bg-new-wash text-new"}`}>
                {text}
              </mark>
            ) : (
              text
            ),
          )}
        </dd>
      ))}
    </div>
  );
}

function More({ count, noun }: { count: number; noun: string }) {
  return (
    <p className="text-sm text-quiet">
      And {count} more {noun}
      {count === 1 ? "" : "s"}.
    </p>
  );
}
