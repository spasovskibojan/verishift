import type { PublicChange } from "@verishift/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ChangeProof } from "../../../components/change-proof.tsx";
import { readSiteData } from "../../../lib/site-data.ts";
import { dayOf } from "../../../lib/timeline.ts";

interface Props {
  params: Promise<{ id: string }>;
}

export const dynamicParams = false;

export async function generateStaticParams() {
  const { changes } = await readSiteData();
  return changes.map(({ id }) => ({ id: String(id) }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const change = await changeOf(params);
  return {
    title: `What changed at ${change.company}`,
    description: `What changed on the pricing page of ${change.company}. ${dayOf(change)}.`,
  };
}

export default async function ChangePage({ params }: Props) {
  return <ChangeProof change={await changeOf(params)} />;
}

async function changeOf(params: Props["params"]): Promise<PublicChange> {
  const { id } = await params;
  const { changes } = await readSiteData();
  return changes.find((change) => String(change.id) === id) ?? notFound();
}
