export interface HtmlHandler {
  text(text: string): void;
  open(tag: string, attributes: string): void;
  close(tag: string): void;
}

// Elements whose content is never page text.
const SKIPPED = new Set([
  "script", "style", "noscript", "template", "svg", "iframe", "textarea", "title", "object", "canvas", "video", "audio",
]);
// The parser never looks for tags inside these, so they can't be nested.
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);

const SLASH = 47;
const GREATER_THAN = 62;
const EQUALS = 61;
const SPACE = 32;

// One pass over the HTML, without building a tree. Tolerates broken markup and never throws.
export function scanHtml(html: string, handler: HtmlHandler): void {
  const neverClosed = new Set<string>();
  let position = 0;

  while (position < html.length) {
    const start = html.indexOf("<", position);
    if (start === -1) {
      handler.text(html.slice(position));
      return;
    }
    if (start > position) handler.text(html.slice(position, start));

    if (html.startsWith("<!--", start)) {
      position = endOf(html, "-->", start + 4);
      continue;
    }
    const next = html.charCodeAt(start + 1);
    if (next === 33 || next === 63) {
      position = endOf(html, ">", start);
      continue;
    }

    const isClosing = next === SLASH;
    const nameStart = start + (isClosing ? 2 : 1);
    if (!isLetter(html.charCodeAt(nameStart))) {
      handler.text("<");
      position = start + 1;
      continue;
    }

    const nameEnd = endOfName(html, nameStart);
    const tag = html.slice(nameStart, nameEnd).toLowerCase();
    const tagEnd = endOfTag(html, nameEnd);
    position = tagEnd + 1;

    if (isClosing) {
      handler.close(tag);
      continue;
    }

    const attributes = html.slice(nameEnd, tagEnd);
    const isSelfClosedSvg = tag === "svg" && attributes.endsWith("/");
    // A template with a shadow root is rendered, unlike a normal one.
    if (SKIPPED.has(tag) && !isSelfClosedSvg && !attributes.includes("shadowrootmode")) {
      if (neverClosed.has(tag)) continue;
      const end = endOfElement(html, tag, position);
      if (end !== -1) position = end;
      else if (tag === "script" || tag === "style") return;
      else neverClosed.add(tag);
      continue;
    }

    handler.open(tag, attributes);
    if (VOID.has(tag)) handler.close(tag);
  }
}

function isLetter(charCode: number): boolean {
  const lower = charCode | 32;
  return lower >= 97 && lower <= 122;
}

function endOf(html: string, marker: string, from: number): number {
  const index = html.indexOf(marker, from);
  return index === -1 ? html.length : index + marker.length;
}

function endOfName(html: string, from: number): number {
  let index = from;
  while (index < html.length) {
    const charCode = html.charCodeAt(index);
    if (charCode === GREATER_THAN || charCode === SLASH || charCode <= SPACE) break;
    index++;
  }
  return index;
}

// A quote only opens a value after "=", so a stray quote can't hide the rest of the page.
function endOfTag(html: string, from: number): number {
  let previous = 0;
  for (let index = from; index < html.length; index++) {
    const charCode = html.charCodeAt(index);
    if (charCode === GREATER_THAN) return index;
    if (previous === EQUALS && (charCode === 34 || charCode === 39)) {
      const quoteEnd = html.indexOf(html.charAt(index), index + 1);
      if (quoteEnd === -1) break;
      index = quoteEnd;
      previous = 0;
      continue;
    }
    if (charCode > SPACE) previous = charCode;
  }
  const fallback = html.indexOf(">", from);
  return fallback === -1 ? html.length : fallback;
}

// Returns the position after the closing tag, or -1 when there is none.
function endOfElement(html: string, tag: string, from: number): number {
  const pattern = new RegExp(`<(/?)${tag}(?=[\\s/>])`, "gi");
  pattern.lastIndex = from;
  let depth = 1;
  for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
    if (match[1]) depth--;
    else if (!RAW_TEXT.has(tag)) depth++;
    if (depth === 0) return endOf(html, ">", pattern.lastIndex);
  }
  return -1;
}
