import { ChangeTimeline } from "../components/change-timeline.tsx";
import { readSiteData } from "../lib/site-data.ts";
import { formatTime } from "../lib/timeline.ts";

const LATEST = 50;

export default async function HomePage() {
  const { changes, companies, stats } = await readSiteData();
  const hasHistory = changes.some(({ isHistorical }) => isHistorical);

  return (
    <>
      <section className="pt-14 pb-16 sm:pt-24 sm:pb-24">
        <h1 className="display max-w-[16ch]">What AI companies change, with proof</h1>
        <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-quiet">
          Verishift reads {companies.length} pricing pages every six hours and lists what is different: prices, plans, limits, features
          and AI models. A new change is listed only when a second check, about 30 minutes later, sees it too, and after its
          summary is checked against both versions of the page.
          {hasHistory &&
            " Older changes come from copies in the Common Crawl archive. Two separate AI reviews judged each one, and where they disagreed, both copies were read again."}
        </p>
        <p className="mt-6 text-sm text-quiet tabular-nums">
          {stats.lastRunAt && <>Last check {formatTime(stats.lastRunAt)}. </>}
          {stats.noise} {stats.noise === 1 ? "difference" : "differences"} left out as noise.{" "}
          <a href="/status" className="link">
            Numbers for each day
          </a>
        </p>
      </section>

      <section aria-labelledby="latest">
        <h2 id="latest" className="text-2xl font-semibold tracking-tight">
          Latest changes
        </h2>
        <ChangeTimeline changes={changes.slice(0, LATEST)} />
      </section>

      <section aria-labelledby="companies" className="mt-20">
        <h2 id="companies" className="text-2xl font-semibold tracking-tight">
          Companies
        </h2>
        <ul className="mt-6 grid grid-cols-2 gap-x-6 sm:grid-cols-3 md:grid-cols-4">
          {companies.map(({ name, slug }) => (
            <li key={slug}>
              <a href={`/companies/${slug}`} className="link inline-block py-2 wrap-anywhere">
                {name}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
