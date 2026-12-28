import { ChangeEntry } from "../components/change-entry.tsx";
import { readHomePage } from "../lib/site-data.ts";
import { formatTime, groupByDay } from "../lib/timeline.ts";

export default async function HomePage() {
  const { changes, stats } = await readHomePage();

  return (
    <>
      <section className="pt-14 pb-16 sm:pt-24 sm:pb-24">
        <h1 className="display max-w-[16ch]">Pricing changes at AI companies, checked twice</h1>
        <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-quiet">
          Verishift reads {stats.companies} pricing pages every six hours. A change is listed only when a second check, about 30
          minutes later, sees it too.
        </p>
        <p className="mt-6 text-sm text-quiet tabular-nums">
          {stats.lastRunAt && <>Last check {formatTime(stats.lastRunAt)}. </>}
          {stats.noise} {stats.noise === 1 ? "difference" : "differences"} left out as noise.
        </p>
      </section>

      <section aria-labelledby="latest">
        <h2 id="latest" className="text-2xl font-semibold tracking-tight">
          Latest changes
        </h2>
        {groupByDay(changes).map(({ name, changes: ofDay }) => (
          <section key={name} className="mt-8 grid gap-x-10 gap-y-3 md:mt-10 md:grid-cols-[10rem_1fr]">
            <h3 className="text-sm text-quiet tabular-nums md:sticky md:top-20 md:self-start md:pt-7">{name}</h3>
            <ol className="grid gap-4">
              {ofDay.map((change) => (
                <ChangeEntry key={change.id} change={change} />
              ))}
            </ol>
          </section>
        ))}
      </section>
    </>
  );
}
