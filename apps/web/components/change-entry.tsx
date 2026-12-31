import type { TextPart } from "@verishift/core";
import type { PublicChange } from "@verishift/db";
import { ChangeSummary } from "./change-summary.tsx";
import { type Place, type ShownPlaces, shownPlaces } from "../lib/timeline.ts";

export function ChangeEntry({ change }: { change: PublicChange }) {
  const { id, company, slug, details, sentence, highlights, isMinor } = change;
  if (isMinor) return <MinorEntry change={change} />;
  return (
    <li className="card px-5 pt-5 pb-6 sm:px-7 sm:pt-6 sm:pb-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-xl leading-tight font-semibold tracking-tight">
          <a href={`/companies/${slug}`} className="press">
            {company}
          </a>
        </h4>
        <a href={`/changes/${id}`} className="link -my-2 py-2 text-sm">
          Full change<span className="sr-only"> at {company}</span>
        </a>
      </div>
      {/* The single lines can mislead without the sentence, and they are all on the page of the change. */}
      {sentence ? <ChangeSummary sentence={sentence} highlights={highlights} /> : <ChangedPlaces {...shownPlaces(details)} />}
    </li>
  );
}

// Without a card and in small text, so the eye goes to the important changes first.
function MinorEntry({ change: { id, company, slug, details, sentence } }: { change: PublicChange }) {
  return (
    <li className="px-5 py-2 text-sm text-quiet sm:px-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="font-medium">
          <a href={`/companies/${slug}`} className="press">
            {company}
          </a>
          <span className="font-normal"> · Small change</span>
        </h4>
        <a href={`/changes/${id}`} className="link -my-2 py-2">
          Full change<span className="sr-only"> at {company}</span>
        </a>
      </div>
      {sentence ? <p className="mt-1 max-w-[60ch] wrap-anywhere">{sentence}</p> : <ChangedPlaces {...shownPlaces(details)} />}
    </li>
  );
}

export function ChangedPlaces({ places, moved, hidden }: ShownPlaces) {
  return (
    <div className="mt-5 grid gap-5">
      {places.map((place, index) => (
        <ChangedPlace key={index} place={place} />
      ))}
      {moved.length > 0 && <p className="border-t border-line pt-5 wrap-anywhere">Same text in a new order or place: {moved.join(", ")}</p>}
      {hidden > 0 && <More count={hidden} noun="place" />}
    </div>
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
