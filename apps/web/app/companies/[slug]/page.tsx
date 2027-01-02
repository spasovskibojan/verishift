import type { PublicCompany } from "@verishift/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChangeTimeline } from "../../../components/change-timeline.tsx";
import { readSiteData } from "../../../lib/site-data.ts";
import { formatDay, formatTime } from "../../../lib/timeline.ts";

interface Props {
  params: Promise<{ slug: string }>;
}

const STATUS: Record<PublicCompany["status"], string> = {
  active: "We read this pricing page every six hours.",
  unstable: "This page is different on every visit, so we read it once a week.",
  blocked: "This site refuses our checks at the moment. We try again every day.",
  dead: "We no longer check this page.",
};

export const dynamicParams = false;

export async function generateStaticParams() {
  const { companies } = await readSiteData();
  return companies.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await companyOf(params);
  return { title: `What changed at ${name}`, description: `Prices, plans, limits, features and AI models that changed on the pricing page of ${name}, and when.` };
}

export default async function CompanyPage({ params }: Props) {
  const { name, slug, url, status, followedSince } = await companyOf(params);
  const { changes, stats } = await readSiteData();
  const own = changes.filter((change) => change.slug === slug);
  const hasHistory = own.some(({ isHistorical }) => isHistorical);

  return (
    <>
      <section className="pt-14 pb-10 sm:pt-20">
        <h1 className="display wrap-anywhere">{name}</h1>
        <p className="mt-6 max-w-[56ch] text-lg leading-relaxed text-quiet">
          {STATUS[status]} Followed since {formatDay(followedSince)}.
        </p>
        <p className="mt-4 text-sm text-quiet tabular-nums">
          <a href={url} rel="noopener nofollow" className="link">
            Pricing page of {name}
          </a>
          {stats.lastRunAt && <> · This page was updated after the checks of {formatTime(stats.lastRunAt)}</>}
        </p>
      </section>
      <section aria-labelledby="changes">
        <h2 id="changes" className="text-2xl font-semibold tracking-tight">
          Changes
        </h2>
        {own.length > 0 ? (
          <ChangeTimeline changes={own} />
        ) : (
          <p className="mt-6 text-quiet">No change published since {formatDay(followedSince)}.</p>
        )}
        <p className="mt-6 max-w-[56ch] text-sm text-quiet">
          {hasHistory
            ? `Changes from before ${formatDay(followedSince)} come from archive copies taken weeks or months apart. Changes between two copies, or between the last copy and our first check, can be missing.`
            : "No checked older changes yet."}
        </p>
      </section>
    </>
  );
}

async function companyOf(params: Props["params"]): Promise<PublicCompany> {
  const { slug } = await params;
  const { companies } = await readSiteData();
  return companies.find((company) => company.slug === slug) ?? notFound();
}
