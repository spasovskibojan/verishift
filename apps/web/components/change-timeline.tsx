import type { PublicChange } from "@verishift/db";
import { groupByDay } from "../lib/timeline.ts";
import { ChangeEntry } from "./change-entry.tsx";

export function ChangeTimeline({ changes }: { changes: PublicChange[] }) {
  return groupByDay(changes).map(({ name, changes: ofDay }) => (
    <section key={name} className="mt-8 grid gap-x-10 gap-y-3 md:mt-10 md:grid-cols-[10rem_1fr]">
      <h3 className="text-sm text-quiet tabular-nums md:sticky md:top-20 md:self-start md:pt-7">{name}</h3>
      <ol className="grid gap-4">
        {[...ofDay.filter(({ isMinor }) => !isMinor), ...ofDay.filter(({ isMinor }) => isMinor)].map((change) => (
          <ChangeEntry key={change.id} change={change} />
        ))}
      </ol>
    </section>
  ));
}
