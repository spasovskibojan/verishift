import { describe, expect, it } from "vitest";
import { fingerprint } from "./blocks.ts";
import type { Block } from "./canonicalize.ts";
import { summarizeChange } from "./summarize-change.ts";

// Cases of an independent reviewer, written without looking at the rules.
const block = (heading: string, ...lines: string[]): Block => ({ heading, text: lines.join("\n") });
const starter = block("Starter", "$19", "per month", "5 projects", "Email support");
const growth = block("Growth", "$79", "per month", "50 projects", "Slack support");
const story = [block("Our mission", "We build tools for people who write."), block("Our people", "We work from Berlin and Lisbon.")];
const far = (...blocks: Block[]) => [starter, growth, ...story, ...blocks];

type Case = [name: string, before: Block[], after: Block[]];

describe("summarizeChange: a reviewer's important changes", () => {
  it.each<Case>([
    ["annual price", [block("Starter", "$19 monthly", "$190 yearly"), growth], [block("Starter", "$19 monthly", "$209 yearly"), growth]],
    ["price per review one decimal", [block("Review AI", "$1.5 per review", "SSO"), growth], [block("Review AI", "$2.5 per review", "SSO"), growth]],
    ["price for 100 reviews", [block("Pay as you go", "€3.5 for 100 reviews"), growth], [block("Pay as you go", "€4.5 for 100 reviews"), growth]],
    ["credits cost of a code review", [starter, block("Growth", "$79", "1.5 hours of expert code reviews")], [starter, block("Growth", "$79", "2.5 hours of expert code reviews")]],
    ["AI-generated images limit", [block("Starter", "$19", "100+ AI-generated images"), growth], [block("Starter", "$19", "50+ AI-generated images"), growth]],
    ["automated workflows limit", [block("Starter", "$19", "200+ automated workflows"), growth], [block("Starter", "$19", "100+ automated workflows"), growth]],
    ["saved replies limit", [block("Starter", "$19", "50+ saved replies"), growth], [block("Starter", "$19", "20+ saved replies"), growth]],
    ["link expiry", [block("Starter", "$19", "Shared links expire in 30 days"), growth], [block("Starter", "$19", "Shared links expire in 7 days"), growth]],
    ["unused minutes expiry", [block("Starter", "$19", "Unused minutes expire in 90 days"), growth], [block("Starter", "$19", "Unused minutes expire in 30 days"), growth]],
    ["session length", [block("Starter", "$19", "Recording ends in 40 minutes"), growth], [block("Starter", "$19", "Recording ends in 20 minutes"), growth]],
    ["feature paragraph moved to dearer plan", [starter, block("SSO", "Log in with Okta or Entra."), growth, block("Audit log", "See who did what.")], [starter, growth, block("SSO", "Log in with Okta or Entra."), block("Audit log", "See who did what.")]],
    ["price headings swapped", [block("Solo", ""), block("$19", ""), block("Studio", ""), block("$49", "")], [block("Solo", ""), block("$49", ""), block("Studio", ""), block("$19", "")]],
    ["price headings swapped, same text", [block("Solo", ""), block("$19", "Billed monthly"), block("Studio", ""), block("$49", "Billed monthly")], [block("Solo", ""), block("$49", "Billed monthly"), block("Studio", ""), block("$19", "Billed monthly")]],
    ["second feature group of last plan", [starter, growth, block("Collaboration", "Comments", "Roles"), block("Security", "SAML", "SCIM"), ...story], [starter, growth, block("Collaboration", "Comments", "Roles"), block("Security", "SAML"), ...story]],
    ["five groups between two prices", [starter, block("Editor", "Themes", "Fonts"), block("AI", "Summaries", "Agents"), block("Data", "Export"), block("Help", "Chat"), block("Sharing", "Links"), growth], [starter, block("Editor", "Themes", "Fonts"), block("AI", "Summaries"), block("Data", "Export"), block("Help", "Chat"), block("Sharing", "Links"), growth]],
    ["comparison table with icon ticks (no text cells)", far(block("Compare all features", ""), block("Security", "SAML", "SCIM", "Audit log"), block("Data", "Export", "Webhooks")), far(block("Compare all features", ""), block("Security", "SAML", "Audit log"), block("Data", "Export", "Webhooks"))],
    ["FAQ: feature moves to another plan", far(block("Who can use SSO?", "SSO is available on Growth.")), far(block("Who can use SSO?", "SSO is available on Scale."))],
    ["FAQ: cancel any time removed", far(block("Can I cancel?", "Cancel whenever you want.")), far(block("Can I cancel?", "A yearly contract is required."))],
    ["FAQ: setup fee", far(block("Is there a setup fee?", "No, there is none.")), far(block("Is there a setup fee?", "Yes, there is a setup fee."))],
    ["FAQ: non-refundable", far(block("Can I get my money back?", "We return the payment.")), far(block("Can I get my money back?", "Payments are non-refundable."))],
    ["FAQ: limit in words", far(block("How many workspaces?", "Growth includes five workspaces.")), far(block("How many workspaces?", "Growth includes three workspaces."))],
    ["FAQ: nonprofits lose offer", far(block("Nonprofits", "Nonprofits pay half.")), far(block("Nonprofits", "Write to our team."))],
    ["FAQ: trial length words", far(block("Can I try it?", "Yes, the trial lasts two weeks.")), far(block("Can I try it?", "Yes, the trial lasts one week."))],
    ["unpriced third plan", [starter, block("Enterprise", "Custom", "SAML"), block("Government", "Let's talk", "FedRAMP", "On-premise"), ...story], [starter, block("Enterprise", "Custom", "SAML"), block("Government", "Let's talk", "On-premise"), ...story]],
    ["limits swapped with units", far(block("Quotas", "Storage", "10 GB", "Bandwidth", "50 GB")), far(block("Quotas", "Storage", "50 GB", "Bandwidth", "10 GB"))],
    ["feature groups swapped between plans", [starter, block("What you get", "API"), growth, block("What you get", "SAML", "SCIM")], [starter, block("What you get", "SAML", "SCIM"), growth, block("What you get", "API")]],
    ["seat minimum", [starter, block("Growth", "$79", "Minimum 3 seats")], [starter, block("Growth", "$79", "Minimum 5 seats")]],
    ["per seat to flat", [starter, block("Growth", "$79", "per seat")], [starter, block("Growth", "$79", "flat fee")]],
    ["model access", [block("Starter", "$19", "Access to Claude Sonnet"), growth], [block("Starter", "$19", "Access to Claude Haiku"), growth]],
    ["support downgrade", [block("Starter", "$19", "Phone support"), growth], [block("Starter", "$19", "Community support"), growth]],
    ["trial removed from CTA", [block("Starter", "$19", "Start 14-day free trial"), growth], [block("Starter", "$19", "Get started"), growth]],
    ["strikethrough price added", [block("Starter", "$19"), growth], [block("Starter", "$29", "$19"), growth]],
    ["yearly discount", far(block("", "Save 20% with yearly billing")).reverse(), far(block("", "Save 10% with yearly billing")).reverse()],
    ["free plan dropped", [block("Free", "$0", "1 project"), starter], [starter]],
    ["free plan becomes trial", [block("Free", "$0", "Forever free"), starter], [block("Free", "$0", "Free for 14 days"), starter]],
    ["price hidden", [starter, growth], [starter, block("Growth", "Get in touch", "50 projects")]],
    ["overage price", far(block("Overages", "$0.02 per extra call")), far(block("Overages", "$0.03 per extra call"))],
    ["rate limit in FAQ", far(block("Rate limits", "60 requests a minute")), far(block("Rate limits", "30 requests a minute"))],
    ["retention", far(block("Data retention", "Logs are kept for 90 days")), far(block("Data retention", "Logs are kept for 30 days"))],
    ["check to dash", far(block("Compare", "SAML", "✓", "✓", "SCIM", "—", "✓")), far(block("Compare", "SAML", "—", "✓", "SCIM", "—", "✓"))],
    ["emoji cells", far(block("Compare", "SAML", "✅", "❌")), far(block("Compare", "SAML", "✅", "✅"))],
    ["add-on added", [starter, growth], [starter, growth, block("AI add-on", "$10 per seat")]],
    ["student deal", far(block("Students", "Students pay nothing.")), far(block("Students", "Students get 50% off."))],
    ["GBP code", [block("Starter", "GBP 19"), growth], [block("Starter", "GBP 21"), growth]],
    ["price before currency", [block("Starter", "19 €"), growth], [block("Starter", "24 €"), growth]],
    ["feature marked coming soon", [starter, block("Growth", "$79", "Agents")], [starter, block("Growth", "$79", "Agents (coming soon)")]],
    ["plan sold out", [starter, growth], [block("Starter", "Closed to new customers", "5 projects", "Email support"), growth]],
    ["concurrent jobs heading feature", [starter, block("2 concurrent jobs", ""), growth], [starter, block("1 concurrent job", ""), growth]],
    ["price change next to total", [block("Agent", "$0.99 per resolution", "1m+ tickets resolved"), growth], [block("Agent", "$1.09 per resolution", "1.2m+ tickets resolved"), growth]],
    ["everything in X plus", [starter, block("Growth", "$79", "Everything in Starter, plus:", "SAML")], [starter, block("Growth", "$79", "SAML")]],
    ["fair use added", [starter, block("Growth", "$79", "Unlimited chats")], [starter, block("Growth", "$79", "Unlimited chats, fair use applies")]],
    ["attribute price", [starter, block("Prices in attributes", "Starter: 19 USD")], [starter, block("Prices in attributes", "Starter: 29 USD")]],
    ["swap hidden behind other feature", [block("Compare", "Solo", "Studio", "$19", "$49")], [block("Compare", "Solo", "Studio", "$49", "$19", "SCIM")]],
  ])("%s", async (_name, before, after) => {
    expect(summarizeChange(before, after).isImportant).toBe(true);
    expect(summarizeChange(after, before).isImportant).toBe(true);
    // Without another fingerprint nobody would ever compare the two.
    expect((await fingerprint(before)).contentHash).not.toBe((await fingerprint(after)).contentHash);
  });
});

describe("summarizeChange: plans that are easy to miss", () => {
  const solo = block("Solo", "$12", "5 channels");
  const studio = block("Studio", "$39", "25 channels");
  const faq = [block("FAQ", ""), block("Can I cancel?", "Sure.")];

  it.each<Case>([
    ["a feature after a strip of reviews",
      [solo, studio, block("Loved by creators", "Ana"), block("Collaboration", "Approval workflows", "Client portal")],
      [solo, studio, block("Loved by creators", "Ana"), block("Collaboration", "Client portal")]],
    ["a feature that sounds like a topic",
      [block("Grow", ""), block("$49/mo", ""), block("Video testimonials", ""), block("API access", ""), block("White label", "")],
      [block("Grow", ""), block("$49/mo", ""), block("Video testimonials", ""), block("API access", "")]],
    ["a plan with a question as its name",
      [solo, studio, block("Need something bigger?", "Dedicated support engineer", "Contact sales")],
      [solo, studio, block("Need something bigger?", "Shared support inbox", "Contact sales")]],
    ["add-ons after the FAQ",
      [solo, studio, ...faq, block("Add-ons", "Dedicated IP address", "HIPAA compliance")],
      [solo, studio, ...faq, block("Add-ons", "Dedicated IP address")]],
    ["a limit after a quoted word",
      [solo, ...faq, block("Is it unlimited?", '"Unlimited" means up to 10,000 messages per month.')],
      [solo, ...faq, block("Is it unlimited?", '"Unlimited" means up to 5,000 messages per month.')]],
    ["a limit that reads like a total", [block("Team", "$39", "1,000+ images generated")], [block("Team", "$39", "500+ images generated")]],
    ["a limit after join", [block("Team", "$39", "Join 5 workspaces")], [block("Team", "$39", "Join 3 workspaces")]],
    ["a number in words", [solo, ...faq, block("Can I invite guests?", "You can invite two guests.")], [solo, ...faq, block("Can I invite guests?", "You can invite one guest.")]],
    ["a feature for another plan, in the FAQ",
      [solo, studio, ...faq, block("Who can use SSO?", "SSO works on Studio.")],
      [solo, studio, ...faq, block("Who can use SSO?", "SSO works on Solo.")]],
    ["a feature that a plan without a price lost, in the FAQ",
      [solo, block("Business", "Custom"), ...faq, block("Who can use SSO?", "SSO works on Business.")],
      [solo, block("Business", "Custom"), ...faq, block("Who can use SSO?", "SSO works.")]],
    ["a feature that stands before the price", [block("Solo", "MCP", "API"), block("$19", "per month")], [block("Solo", "API"), block("$19", "per month")]],
    ["a feature under a question about the plan", [solo, block("What is included?", "SSO", "Chat")], [solo, block("What is included?", "SSO")]],
    ["a feature of all plans after the FAQ", [solo, ...faq, block("All plans", "SSO", "Chat")], [solo, ...faq, block("All plans", "SSO")]],
    ["contact sales in a table after the FAQ",
      [solo, studio, ...faq, block("Support", "Solo", "Studio", "Contact sales")],
      [solo, studio, ...faq, block("Support", "Solo", "Studio")]],
    ["contact sales as a heading", [solo, block("Contact sales", "")], [solo]],
    ["other rights to the output",
      [solo, ...faq, block("Do I own it?", "You own everything you create.")],
      [solo, ...faq, block("Do I own it?", "Output is for personal use only.")]],
  ])("%s", async (_name, before, after) => {
    expect(summarizeChange(before, after).isImportant).toBe(true);
    expect(summarizeChange(after, before).isImportant).toBe(true);
    // Without another fingerprint nobody would ever compare the two.
    expect((await fingerprint(before)).contentHash).not.toBe((await fingerprint(after)).contentHash);
  });
});

describe("summarizeChange: a reviewer's changes that don't matter", () => {
  it.each<Case>([
    ["button outside", far(block("Ready?", "Get started")), far(block("Ready?", "Sign up"))],
    ["button in plan", [block("Starter", "$19", "Get started"), growth], [block("Starter", "$19", "Start now"), growth]],
    ["button Choose plan", [block("Starter", "$19", "Choose plan"), growth], [block("Starter", "$19", "Get started"), growth]],
    ["button Choose Starter", [block("Starter", "$19", "Choose Starter"), growth], [block("Starter", "$19", "Get Starter"), growth]],
    ["button Create account", [block("Starter", "$19", "Create account"), growth], [block("Starter", "$19", "Sign up"), growth]],
    ["learn more with arrow", [block("Starter", "$19", "Learn more →"), growth], [block("Starter", "$19", "Learn more"), growth]],
    ["answered total", far(block("In numbers", "5.4M+ questions answered")), far(block("In numbers", "5.6M+ questions answered"))],
    ["hours saved total", far(block("In numbers", "120k+ hours saved")), far(block("In numbers", "130k+ hours saved"))],
    ["billion processed", far(block("In numbers", "1.2 billion+ events processed")), far(block("In numbers", "1.3 billion+ events processed"))],
    ["two-line customers total", far(block("In numbers", "40,000+", "happy customers")), far(block("In numbers", "41,000+", "happy customers"))],
    ["trusted by", [block("Starter", "$19", "Trusted by 12,000+ teams"), growth], [block("Starter", "$19", "Trusted by 13,000+ teams"), growth]],
    ["G2 rating", far(block("Reviews", "4.7 on G2")), far(block("Reviews", "4.6 on G2"))],
    ["rated out of 5", far(block("Reviews", "Rated 4.7 out of 5")), far(block("Reviews", "Rated 4.8 out of 5"))],
    ["review count", far(block("Reviews", "4.7 stars (1,240 reviews)")), far(block("Reviews", "4.7 stars (1,262 reviews)"))],
    ["countdown days", [block("Starter", "$19", "Sale ends in 5 days"), growth], [block("Starter", "$19", "Sale ends in 4 days"), growth]],
    ["countdown days+hours", [block("Starter", "$19", "Sale ends in 5 days 3 hours"), growth], [block("Starter", "$19", "Sale ends in 4 days 9 hours"), growth]],
    ["short countdown", [block("Starter", "$19", "Sale ends in 02d 14h 33m"), growth], [block("Starter", "$19", "Sale ends in 01d 09h 12m"), growth]],
    ["total without a plus", far(block("In numbers", "12,450,000 tasks completed")), far(block("In numbers", "12,610,000 tasks completed"))],
    ["what users say", [starter, growth, block("What our users say", "Marco, podcaster")], [starter, growth, block("What our users say", "Ines, teacher")]],
    ["seats left", [block("Lifetime", "$299", "Only 12 seats left"), growth], [block("Lifetime", "$299", "Only 9 seats left"), growth]],
    ["testimonial no quotes far", far(block("What people say", "This changed how our newsroom works.", "Ana Silva, Editor")), far(block("What people say", "I use it every morning.", "Tom Berg, Producer"))],
    ["testimonial quoted right after plans", [starter, growth, block("Loved by writers", "“It saves me hours.”", "Ana Silva"), ...story], [starter, growth, block("Loved by writers", "“My whole team uses it.”", "Tom Berg"), ...story]],
    ["logo added right after plans", [starter, growth, block("Our customers", "Acme", "Globex"), ...story], [starter, growth, block("Our customers", "Acme", "Globex", "Initech"), ...story]],
    ["logo order right after plans", [starter, growth, block("Our customers", "Acme", "Globex"), ...story], [starter, growth, block("Our customers", "Globex", "Acme"), ...story]],
    ["FAQ blocks reordered", far(block("Is it safe?", "Yes, very."), block("How much is it?", "From $19.")), far(block("How much is it?", "From $19."), block("Is it safe?", "Yes, very."))],
    ["FAQ one block with price reordered", far(block("FAQ", "Is it safe?", "Yes, very.", "What does it cost?", "From $19.")), far(block("FAQ", "What does it cost?", "From $19.", "Is it safe?", "Yes, very."))],
    ["news line", far(block("Blog", "How we design icons")), far(block("Blog", "Meet our new office dog"))],
    ["single guillemet quote", far(block("Stories", "«Super outil pour 20 personnes»")), far(block("Stories", "«Un outil excellent pour 30 personnes»"))],
    ["copyright/updated", far(block("Terms", "Last updated: Dec 1, 2026")), far(block("Terms", "Last updated: Dec 20, 2026"))],
  ])("%s", (_name, before, after) => {
    expect(summarizeChange(before, after).isImportant).toBe(false);
    expect(summarizeChange(after, before).isImportant).toBe(false);
  });
});
