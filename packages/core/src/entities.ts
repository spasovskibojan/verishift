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

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (entity, hex?: string, decimal?: string, name?: string) => {
    if (name) return NAMED[name] ?? entity;
    const codePoint = hex ? parseInt(hex, 16) : Number(decimal);
    return codePoint > 0 && codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : entity;
  });
}
