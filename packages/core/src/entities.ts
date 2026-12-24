// The entities that occur in ordinary page text. Unknown ones stay as written.
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  euro: "€", pound: "£", yen: "¥", cent: "¢", dollar: "$", num: "#", percnt: "%", plus: "+",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", times: "×", minus: "−",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»",
  copy: "©", reg: "®", trade: "™", deg: "°", check: "✓", rarr: "→", larr: "←",
  comma: ",", period: ".", colon: ":", sol: "/", lpar: "(", rpar: ")", shy: "", zwj: "", zwnj: "",
  frac12: "½", infin: "∞", le: "≤", ge: "≥", ne: "≠", sup1: "¹", sup2: "²", sup3: "³",
};
const ENTITY = /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));?/gi;
const MAX_CODE_POINT = 0x10ffff;
// Half of a character. Browsers show \ufffd, and Postgres rejects the whole page.
const FIRST_SURROGATE = 0xd800;
const LAST_SURROGATE = 0xdfff;
// Browsers read the numbers 128-159 as Windows-1252, so "&#128;" is €.
const WINDOWS_1252_START = 128;
const WINDOWS_1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (entity, hex?: string, decimal?: string, name?: string) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name]! : entity;
    const codePoint = hex ? parseInt(hex, 16) : Number(decimal);
    const legacy = WINDOWS_1252[codePoint - WINDOWS_1252_START];
    if (legacy) return legacy;
    if (codePoint >= FIRST_SURROGATE && codePoint <= LAST_SURROGATE) return "\ufffd";
    return codePoint > 0 && codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : entity;
  });
}
