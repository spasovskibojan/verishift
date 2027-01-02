import type { Metadata } from "next";
import { MAX_STATUS_DAYS, readSiteData } from "../../lib/site-data.ts";
import { formatDay, formatTime } from "../../lib/timeline.ts";

const COLUMNS = ["Runs", "Failed runs", "Page checks", "Failed checks", "Left out"];

export const metadata: Metadata = {
  title: "Status",
  description: "How many pages Verishift checked each day, how many checks failed and how many differences were left out as noise.",
};

export default async function StatusPage() {
  const { days, stats } = await readSiteData();

  return (
    <>
      <section className="pt-14 pb-10 sm:pt-20">
        <h1 className="display">Status</h1>
        <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-quiet">
          A run starts every 30 minutes and checks the pages that are due. “Left out” counts the differences we did not publish: A/B
          tests, unimportant changes and false alarms.
        </p>
        <p className="mt-4 max-w-[64ch] text-sm text-quiet tabular-nums">
          The last {MAX_STATUS_DAYS} days at most, in UTC and up to yesterday. The checks include our own test page and pages that are not listed here. This page was built on {formatTime(new Date())}
          {stats.lastRunAt && <>, after the checks of {formatTime(stats.lastRunAt)}</>}.
        </p>
      </section>
      <div className="card overflow-x-auto px-5 py-3 sm:px-7">
        <table className="w-full text-right tabular-nums">
          <thead className="text-sm text-quiet">
            <tr>
              <th scope="col" className="py-3 pr-4 text-left font-medium">
                Day
              </th>
              {COLUMNS.map((name) => (
                <th key={name} scope="col" className="py-3 pl-4 font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map(({ day, runs, failedRuns, checks, failedChecks, noise }) => (
              <tr key={day} className="border-t border-line">
                <th scope="row" className="py-3 pr-4 text-left font-normal whitespace-nowrap">
                  {formatDay(new Date(day))}
                </th>
                {[runs, failedRuns, checks, failedChecks, noise].map((value, index) => (
                  <td key={index} className="py-3 pl-4">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
