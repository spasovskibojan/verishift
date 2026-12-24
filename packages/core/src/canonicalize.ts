import { attributePrices } from "./attribute-prices.ts";
import { CURRENCY_CODE, CURRENCY_SYMBOL } from "./currency.ts";
import { decodeEntities } from "./entities.ts";
import { scanHtml } from "./html-scan.ts";
import { hasPrice } from "./quality.ts";

// Raise it whenever the same HTML would give different blocks or fingerprints.
export const CANON_VERSION = 2;

export interface Block {
  heading: string;
  // One line per paragraph, list item or table cell.
  text: string;
}

const HEADING = /^h[1-6]$/;
const INLINE = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "img", "ins", "kbd", "label",
  "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr",
]);
const CONSENT = /(?:^|[\s_-])(?:cookies?|consent|gdpr|onetrust|osano|cky|usercentrics|cybotcookiebot\w*|didomi|iubenda|klaro|termly)(?:$|[\s_-])/i;
const CONSENT_CONTAINERS = new Set(["div", "section", "aside", "form"]);
const FOOTNOTE_ID = /^(?:footnote|fn)(?:[-:_]|\d)/i;
// Matches "#fn2", "#footnote:veo", "#note-1" and "#user-content-fn-1", but not "#buy".
const FOOTNOTE_HREF = /#(?:[\w-]*-)?(?:fn|fnref|(?:foot)?notes?)(?:[-:_\d]|$)/i;
const FOOTNOTE_NUMBER = /^\d{1,2}(?:[.)](?!\d)\s*|\s*\n)/;
const FOOTNOTE_MARK = /^\[?(\d{1,2})\]?$/;
const FOOTNOTE_MARKS = /^\[?\d{1,2}\]?(?:\s?,\s?\[?\d{1,2}\]?)+$/;
const PRICE_BEFORE = new RegExp(
  String.raw`(?:${CURRENCY_SYMBOL}|(?<!\p{L})${CURRENCY_CODE})\s?\d[\d,]{0,20}(?:\.\d{2})?$|\d\s?(?:${CURRENCY_SYMBOL}|${CURRENCY_CODE})$`,
  "u",
);
const CENTS_BEFORE = /[.,]\d{2}$/;
// "16^99 €": only the currency behind it shows that the raised part is cents.
const RAISED_CENTS = new RegExp(String.raw`\^(\d{2})(?=\s?(?:${CURRENCY_SYMBOL}|${CURRENCY_CODE}(?!\p{L})))`, "gu");
const CURRENCY_BEFORE = new RegExp(String.raw`(?<!\p{L})${CURRENCY_CODE}$`, "u");
const STAR_COUNT = /^(?:stars?\s*)?\d[\d.,]*\s?[km]?\+?(?:\s*stars?)?$/i;
const GITHUB_LINK = /^(?:https?:)?\/\/(?:www\.)?github\.com\//i;
// Pricing cards use <footer> too. Only a site footer is mostly links.
const MIN_SITE_FOOTER_LINKS = 5;
// Real pages stay far below it. Keeps broken markup from making the scan quadratic.
const MAX_WATCHED = 64;
const ATTRIBUTE_PRICES_HEADING = "Prices in attributes";

type Kind = "nav" | "footer" | "dialog" | "consent" | "footnote" | "sup" | "footnoteLink" | "githubLink" | "link";

interface Position {
  blockCount: number;
  heading: string;
  lines: string[];
  lineCount: number;
  buffer: string;
  inHeading: boolean;
  isContinued: boolean;
  writtenCount: number;
}

interface Watched {
  tag: string;
  kind: Kind;
  depth: number;
  linkCount: number;
  linkTextLength: number;
  hasFootnoteLink: boolean;
  start: Position;
}

// Keeps the visible text of a page and drops what isn't content. Hidden text stays, because yearly
// prices are often hidden behind a monthly/yearly switch.
export function canonicalize(html: string): Block[] {
  const writer = new BlockWriter();
  const watched: Watched[] = [];
  const pricesInAttributes = new Set<string>();

  const finish = (index: number) => {
    while (watched.length > index) {
      const element = watched.pop()!;
      if (element.kind === "footnote") writer.endFootnote(element.start.heading);
      else if (isNoise(element, writer)) {
        writer.rollback(element.start);
        continue;
      } else if (element.kind === "sup") writer.separateRaised(element.start);
      const outer = watched.at(-1);
      if (!outer) continue;
      const isLink = element.tag === "a" || element.tag === "button";
      outer.linkTextLength += isLink ? writer.textSince(element.start).length : element.linkTextLength;
    }
  };

  scanHtml(html, {
    text: (text) => writer.append(text),

    open(tag, attributes) {
      if (tag === "a") {
        const openLink = watched.findIndex((element) => element.tag === "a");
        if (openLink !== -1) finish(openLink);
        for (const element of watched) element.linkCount++;
      }
      if (HEADING.test(tag)) writer.startHeading();
      else if (!isInline(tag)) writer.endLine();

      const prices = attributePrices(attributes);
      if (prices) pricesInAttributes.add(writer.currentHeading ? `${writer.currentHeading}: ${prices}` : prices);

      const kind = kindOf(tag, attributes);
      if (!kind || watched.length === MAX_WATCHED) {
        const sameTag = innermost(watched, tag);
        if (sameTag) sameTag.depth++;
        return;
      }
      if (kind === "footnoteLink") {
        const sup = watched.at(-1);
        if (sup?.kind === "sup") sup.hasFootnoteLink = true;
      }
      if (kind === "footnote") {
        const previous = watched.findIndex((element) => element.kind === "footnote");
        if (previous !== -1) finish(previous);
      }
      watched.push({
        tag,
        kind,
        depth: 1,
        linkCount: 0,
        linkTextLength: 0,
        hasFootnoteLink: watched.some((element) => element.kind === "footnoteLink"),
        start: writer.position(),
      });
      if (kind === "footnote") writer.startFootnote();
    },

    close(tag) {
      if (HEADING.test(tag)) writer.endHeading();
      else if (!isInline(tag)) writer.endLine();

      const element = innermost(watched, tag);
      if (element && --element.depth === 0) finish(watched.indexOf(element));
    },
  });

  const blocks = writer.finish();
  if (pricesInAttributes.size > 0) {
    blocks.push({ heading: ATTRIBUTE_PRICES_HEADING, text: [...pricesInAttributes].join("\n") });
  }
  return blocks;
}

function innermost(watched: readonly Watched[], tag: string): Watched | undefined {
  for (let index = watched.length - 1; index >= 0; index--) {
    if (watched[index]?.tag === tag) return watched[index];
  }
  return undefined;
}

// Custom elements are inline unless their CSS says otherwise.
function isInline(tag: string): boolean {
  return INLINE.has(tag) || tag.includes("-");
}

function kindOf(tag: string, attributes: string): Kind | null {
  if (tag === "sup") return "sup";
  if (tag === "button") return "link";
  if (tag === "nav" || tag === "footer" || tag === "dialog") return tag;
  if (tag === "a") {
    const href = attribute(attributes, "href");
    if (GITHUB_LINK.test(href)) return "githubLink";
    return FOOTNOTE_HREF.test(href) ? "footnoteLink" : "link";
  }

  const id = attribute(attributes, "id");
  if (id && FOOTNOTE_ID.test(id)) return "footnote";
  if (!CONSENT_CONTAINERS.has(tag)) return null;
  return CONSENT.test(`${id} ${attribute(attributes, "class")}`) ? "consent" : null;
}

// Anything that contains a price stays, whatever element it sits in.
function isNoise(element: Watched, writer: BlockWriter): boolean {
  switch (element.kind) {
    case "footnote":
    case "footnoteLink":
    case "link":
      return false;
    case "githubLink":
      return STAR_COUNT.test(writer.textSince(element.start));
    case "sup":
      return isFootnoteMark(writer.textSince(element.start), element.start.buffer, element.hasFootnoteLink);
    case "nav": {
      const text = writer.textSince(element.start);
      return isMostlyLinks(element, text) && !hasPrice(text);
    }
    case "footer":
      return element.linkCount >= MIN_SITE_FOOTER_LINKS && !hasPrice(writer.textSince(element.start));
    default:
      return !hasPrice(writer.textSince(element.start));
  }
}

// Site builders also use <nav> for FAQs and feature lists.
function isMostlyLinks(element: Watched, text: string): boolean {
  return element.linkTextLength * 2 >= text.length;
}

// "$16<sup>99</sup>" is a price, "$16.99<sup>11</sup>" and "Omni Flash<sup>11</sup>" have a footnote.
function isFootnoteMark(mark: string, before: string, isLink: boolean): boolean {
  const isList = FOOTNOTE_MARKS.test(mark);
  const digits = FOOTNOTE_MARK.exec(mark)?.[1];
  if (!digits && !isList) return false;
  if (isLink) return true;
  if (PRICE_BEFORE.test(before.trimEnd())) return isList || digits?.length === 1 || CENTS_BEFORE.test(before.trimEnd());
  if (CURRENCY_BEFORE.test(before.trimEnd())) return false;
  return /\p{L}$/u.test(before);
}

function attribute(attributes: string, name: "id" | "class" | "href"): string {
  if (!attributes.includes(name)) return "";
  const match = ATTRIBUTE[name].exec(attributes);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
}

const attributePattern = (name: string) =>
  new RegExp(String.raw`(?:^|[\s"'])${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))`, "i");
const ATTRIBUTE = { id: attributePattern("id"), class: attributePattern("class"), href: attributePattern("href") };

class BlockWriter {
  private blocks: Block[] = [];
  private heading = "";
  private lines: string[] = [];
  private buffer = "";
  private inHeading = false;
  // The block goes on after an interruption, so its heading was already written.
  private isContinued = false;
  private written: string[] = [];

  append(text: string): void {
    this.buffer += decodeEntities(text);
  }

  get currentHeading(): string {
    return this.heading;
  }

  // Keeps raised digits apart from the number before them: "$16.99" and "10^6", not "$1699" and "106".
  separateRaised(start: Position): void {
    if (this.written.length !== start.writtenCount) return;
    const before = start.buffer;
    const raised = this.buffer.slice(before.length);
    if (!isDigit(before.at(-1)) || !isDigit(raised[0])) return;
    const isCents = /^\d{2}$/.test(raised) && PRICE_BEFORE.test(before);
    this.buffer = `${before}${isCents ? "." : "^"}${raised}`;
  }

  endLine(): void {
    const line = collapse(this.buffer).replace(RAISED_CENTS, ".$1");
    this.buffer = "";
    if (!line) return;
    this.lines.push(line);
    this.written.push(line);
  }

  startHeading(): void {
    this.endBlock("");
    this.inHeading = true;
  }

  endHeading(): void {
    if (!this.inHeading) return;
    this.endLine();
    this.heading = this.lines.join(" ");
    this.lines = [];
    this.inHeading = false;
  }

  startFootnote(): void {
    this.endBlock("Footnote");
  }

  endFootnote(previousHeading: string): void {
    this.endLine();
    if (this.lines.length > 0) {
      this.lines = [this.lines.join("\n").replace(FOOTNOTE_NUMBER, "")];
    }
    this.endBlock(previousHeading);
    this.isContinued = true;
  }

  position(): Position {
    return {
      blockCount: this.blocks.length,
      heading: this.heading,
      lines: this.lines,
      lineCount: this.lines.length,
      buffer: this.buffer,
      inHeading: this.inHeading,
      isContinued: this.isContinued,
      writtenCount: this.written.length,
    };
  }

  textSince(start: Position): string {
    if (this.written.length === start.writtenCount) return collapse(this.buffer.slice(start.buffer.length));
    return collapse([...this.written.slice(start.writtenCount), this.buffer].join("\n"));
  }

  rollback(start: Position): void {
    this.blocks.length = start.blockCount;
    this.heading = start.heading;
    this.lines = start.lines;
    this.lines.length = start.lineCount;
    this.buffer = start.buffer;
    this.inHeading = start.inHeading;
    this.isContinued = start.isContinued;
    this.written.length = start.writtenCount;
  }

  finish(): Block[] {
    this.endBlock("");
    return this.blocks;
  }

  private endBlock(nextHeading: string): void {
    this.endLine();
    if (this.lines.length > 0 || (this.heading && !this.isContinued)) {
      this.blocks.push({ heading: this.heading, text: this.lines.join("\n") });
    }
    this.heading = nextHeading;
    this.lines = [];
    this.inHeading = false;
    this.isContinued = false;
  }
}

function isDigit(character: string | undefined): boolean {
  return character !== undefined && character >= "0" && character <= "9";
}

// Postgres can't store \u0000 in jsonb.
function collapse(text: string): string {
  return text.replace(/[\u0000\u200b-\u200d\u2060\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
}
