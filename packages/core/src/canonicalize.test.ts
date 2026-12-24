import { describe, expect, it } from "vitest";
import { canonicalize } from "./canonicalize.ts";

const textOf = (html: string) =>
  canonicalize(html)
    .map(({ heading, text }) => (heading ? `# ${heading}\n${text}` : text))
    .join("\n");

const siteFooter = `<footer>${"<a href='/x'>Link</a>".repeat(6)}</footer>`;

describe("canonicalize: blocks", () => {
  it("starts a block at every heading, with one line per element", () => {
    expect(
      canonicalize(`
        <p>Simple pricing</p>
        <h2>Free</h2><p>$0</p>
        <h2>Pro <em>plan</em></h2><p><b>$20</b> / month</p><ul><li>10 seats</li><li>SSO</li></ul>
      `),
    ).toEqual([
      { heading: "", text: "Simple pricing" },
      { heading: "Free", text: "$0" },
      { heading: "Pro plan", text: "$20 / month\n10 seats\nSSO" },
    ]);
  });

  it("gives every table cell its own line", () => {
    expect(textOf("<table><tr><td>Seats<td>5<tr><td>Storage<td>10 GB</table>")).toBe("Seats\n5\nStorage\n10 GB");
  });

  it("decodes entities and collapses whitespace", () => {
    expect(textOf("<p>&euro;20&nbsp;&#47;&#x6d;onth\n\t&amp;  tax &unknown;</p>")).toBe("€20 /month & tax &unknown;");
  });

  it("decodes Windows-1252 numbers and ignores names from Object.prototype", () => {
    expect(textOf("<p>&#128;20 &#x99; &constructor; &toString;</p>")).toBe("€20 ™ &constructor; &toString;");
  });

  it("leaves out characters Postgres can't store", () => {
    expect(textOf("<p>Pro\0 $2\x000 &#xD83D;&#xDE00; &#55296;</p>")).toBe("Pro $20 \ufffd\ufffd \ufffd");
    expect(textOf("<p>&#x1F600;</p>")).toBe("😀");
  });

  it("returns nothing for an empty page", () => {
    expect(canonicalize("")).toEqual([]);
    expect(canonicalize("<html><head><title>Pricing</title></head><body><div id=root></div></body></html>")).toEqual([]);
  });
});

describe("canonicalize: noise", () => {
  it.each([
    ["script", `<script>const price = "<p>$99</p>";</script>`],
    ["style", "<style>.a::after{content:'$9'}</style>"],
    ["noscript", "<noscript>Enable JavaScript</noscript>"],
    ["template", "<template><template>x</template><p>$99</p></template>"],
    ["svg", "<svg><title>Logo</title><text>x</text></svg>"],
    ["iframe", "<iframe src=x>fallback</iframe>"],
    ["comment", "<!-- <p>$99</p> -->"],
    ["nav", "<nav><a href=/blog>Blog</a><nav><a href=/x>Inner</a> Menu</nav></nav>"],
    ["a nav with buttons", "<nav><button>Products</button><button>Solutions</button><a href=/x>Docs</a></nav>"],
    ["dialog", "<dialog>Subscribe to our newsletter</dialog>"],
    ["cookie banner by id", `<div id="cookie-banner"><h2>We value your privacy</h2><div><button>Accept</button></div></div>`],
    ["cookie banner by class", `<section class="fixed CookieConsent cookie_consent">We use cookies</section>`],
    ["nested consent elements", `<div class="consent"><div class="consent">Allow</div>Deny</div>`],
    ["site footer", siteFooter],
  ])("drops %s", (_name, noise) => {
    expect(textOf(`<h2>Pro</h2><p>$20</p>${noise}<p>10 seats</p>`)).toBe("# Pro\n$20\n10 seats");
  });

  it("keeps the header of a pricing card", () => {
    expect(textOf("<article><header><h3>Pro</h3>$20</header></article>")).toBe("# Pro\n$20");
  });

  it("keeps the footer of a pricing card", () => {
    expect(textOf("<h3>Team</h3><footer>SSO support <a href=/buy>Buy</a></footer>")).toBe("# Team\nSSO support Buy");
  });

  it("keeps plans inside a nav, but not a nav that mentions funding", () => {
    expect(textOf("<nav><h2>Pro</h2><p>$20</p></nav>")).toBe("# Pro\n$20");
    expect(textOf("<nav><a href=/news>Acme raises $115 Million</a></nav><p>$20</p>")).toBe("$20");
  });

  it("keeps a nav that is mostly text, because site builders put FAQs in one", () => {
    const faq = (days: number) =>
      `<nav class="w-dropdown-list"><p>Every plan starts with a ${days}-day free trial. <a href="/signup">Sign up</a></p></nav>`;
    expect(textOf(faq(30))).toBe("Every plan starts with a 30-day free trial. Sign up");
    expect(textOf(faq(7))).toContain("7-day free trial");
  });

  it("keeps the text of a nav when the menus inside it are dropped", () => {
    const menu = `<nav>${"<a href=/x>Another product page</a>".repeat(5)}</nav>`;
    expect(textOf(`<nav>${menu}<p>Every plan starts with a 30-day free trial.</p></nav>`)).toBe(
      "Every plan starts with a 30-day free trial.",
    );
  });

  it("counts the text of a button inside a link once", () => {
    expect(textOf("<nav><a href=/x><button>Start your trial</button></a><p>Free for 30 days.</p><p>No card.</p></nav>")).toBe(
      "Start your trial\nFree for 30 days.\nNo card.",
    );
  });

  it("keeps a page whose wrapper is named after its cookie banner", () => {
    expect(textOf(`<div class="page has cookie"><h2>Pro</h2><p>$20</p></div>`)).toBe("# Pro\n$20");
  });

  it("keeps price tiers in a dropdown and hidden yearly prices", () => {
    expect(textOf("<select><option>1K, $10<option>5K, $40</select><p hidden>$200 / year</p>")).toBe(
      "1K, $10\n5K, $40\n$200 / year",
    );
  });

  it("keeps text from a rendered shadow root", () => {
    expect(textOf(`<my-price><template shadowrootmode="open"><span>$20</span></template></my-price>`)).toBe("$20");
  });

  it("drops the star count of a GitHub link, but not its label", () => {
    expect(textOf(`<p>Open source <a href="https://github.com/n8n-io/n8n"><svg></svg> 214,985</a></p>`)).toBe("Open source");
    expect(textOf(`<p><a href="https://github.com/a/b">Star us on GitHub</a></p>`)).toBe("Star us on GitHub");
  });
});

describe("canonicalize: raised numbers", () => {
  it.each([
    ["cents", "<p>$16<sup>.99</sup></p>", "$16.99"],
    ["cents without a dot", "<p>$16<sup>99</sup></p>", "$16.99"],
    ["cents inside a link", `<a href="#buy">$16<sup>99</sup></a>`, "$16.99"],
    ["cents inside a link, with the currency behind them", `<a href="#buy">16<sup>99</sup> €</a>`, "16.99 €"],
    ["cents inside a link inside the raised part", `<p>$16<sup><a href="#buy">99</a></sup></p>`, "$16.99"],
    ["cents inside a link inside the raised part, with the currency behind them", `<p>16<sup><a href="#buy">99</a></sup> €</p>`, "16.99 €"],
    ["a footnote linked the way GitHub does", `<p>$20<sup><a href="#user-content-fn-11">11</a></sup></p>`, "$20"],
    ["cents after a currency code", "<p>16 EUR<sup>99</sup></p>", "16 EUR99"],
    ["an amount raised after a currency code", "<p>CHF<sup>16</sup></p>", "CHF16"],
    ["an amount raised after a currency code, inside a link", `<a href="#buy">CHF<sup>16</sup></a>`, "CHF16"],
    ["a raised currency", "<p><sup>$</sup>16</p>", "$16"],
    ["an exponent", "<p>10<sup>6</sup> tokens</p>", "10^6 tokens"],
    ["a footnote after a price with cents", "<p>$19.99<sup>1</sup> / month</p>", "$19.99 / month"],
    ["a two-digit footnote after a price with cents", "<p>$19.99<sup>11</sup> / month</p>", "$19.99 / month"],
    ["several footnotes after a price", "<p>$20<sup>1,2</sup></p>", "$20"],
    ["a footnote after a limit", "<p>10,000<sup>1</sup> requests</p>", "10,000^1 requests"],
    ["a linked footnote after a limit", `<p>10,000<sup><a href="#note-1">1</a></sup> requests</p>`, "10,000 requests"],
    ["an ordinal", "<p>1<sup>st</sup> month free</p>", "1st month free"],
    ["a footnote after a word", "<p>Omni Flash<sup>11</sup></p>", "Omni Flash"],
    ["a footnote after a price", "<p>$20<sup>1</sup> per month</p>", "$20 per month"],
    ["a footnote after a price with the currency behind it", "<p>20 €<sup>1</sup> per month</p>", "20 € per month"],
    ["a footnote after a currency code", "<p>20 USD<sup>1</sup> per month</p>", "20 USD per month"],
    ["a linked two-digit footnote after a price", `<p>$20<a href="#fn11"><sup>11</sup></a></p>`, "$20"],
    ["the second link back from a footnote", `<p>Taxes apply. <a href="#fnref-1-2">↩<sup>2</sup></a></p>`, "Taxes apply. ↩"],
    ["a linked footnote after a number", `<p>Veo 3.1<a href="#footnote:veo"><sup>11</sup></a></p>`, "Veo 3.1"],
    ["a link inside the footnote mark", `<p>5 GB of 10<sup><a href="#fn2">[2]</a></sup></p>`, "5 GB of 10"],
  ])("%s", (_name, html, expected) => {
    expect(textOf(html)).toBe(expected);
  });

  it("keeps a heading that carries a footnote mark", () => {
    expect(textOf("<h2>Pro<sup>1</sup> plan</h2><p>$20</p>")).toBe("# Pro plan\n$20");
  });

  it("keeps a decimal at the start of a footnote", () => {
    expect(canonicalize(`<li id="fn1">2.5x more usage</li><li id="fn2">2.Taxes apply</li>`)).toEqual([
      { heading: "Footnote", text: "2.5x more usage" },
      { heading: "Footnote", text: "Taxes apply" },
    ]);
  });

  it("gives every footnote its own block, without its number", () => {
    expect(
      canonicalize(`
        <h2>Pro</h2><p>$20</p>
        <ol><li id="footnote:a"><span>1.</span> <p>20 countries.</p></li><li id="fn2">Taxes apply.</li></ol>
        <p>Contact us</p>
      `),
    ).toEqual([
      { heading: "Pro", text: "$20" },
      { heading: "Footnote", text: "20 countries." },
      { heading: "Footnote", text: "Taxes apply." },
      { heading: "Pro", text: "Contact us" },
    ]);
  });
});

describe("canonicalize: prices only in attributes", () => {
  const block = (text: string) => ({ heading: "Prices in attributes", text });

  it("keeps both sides of a monthly/yearly switch, next to the plan's name", () => {
    expect(canonicalize(`<h2>Pro</h2><p><span data-odometer data-monthly="59" data-annually="590">$590</span></p>`)).toEqual([
      { heading: "Pro", text: "$590" },
      block("Pro: monthly 59, annually 590"),
    ]);
  });

  it.each([
    ["a price with its currency", `<b data-price-monthly="$1,299.00">x</b>`, "price-monthly $1,299.00"],
    ["single quotes and no quotes", `<b data-month='18' data-year=14>x</b>`, "month 18, year 14"],
    ["the same price on two elements", `<b data-month="18">$</b><b data-month="18">14</b>`, "month 18"],
  ])("reads %s", (_name, html, expected) => {
    expect(canonicalize(html).at(-1)).toEqual(block(expected));
  });

  it.each([
    ["ids", `<b data-price-id="123">x</b>`],
    ["text", `<b data-price="from">x</b>`],
    ["other numbers", `<b data-index="4" data-delay="300">x</b>`],
    ["an attribute that only looks like one", `<b title="see data-price=5">x</b>`],
  ])("ignores %s", (_name, html) => {
    expect(canonicalize(html)).toEqual([{ heading: "", text: "x" }]);
  });
});

describe("canonicalize: broken HTML", () => {
  it.each([
    ["a > inside an attribute", `<p title="a > b" data-x='>'>$20</p>`, "$20"],
    ["a stray quote", `<p class=a">$20</p><p>10 seats</p>`, "$20\n10 seats"],
    ["an attribute value that never ends", `<p title="oops>$20</p>`, "$20"],
    ["a quote inside an attribute name", `<p x"y>$20</p><p>10" screen</p>`, '$20\n10" screen'],
    ["a lone <", "<p>5 < 10 and $20</p>", "5 < 10 and $20"],
    ["a tag that never ends", "<p>$20</p><p", "$20"],
    ["a comment that never ends", "<p>$20</p><!-- x", "$20"],
    ["an unclosed nav", "<nav>Menu<p>$20</p>", "Menu\n$20"],
    ["an unclosed svg", "<svg><p>$20</p>", "$20"],
    ["an unclosed paragraph and list", "<p>Pro<p>$20<ul><li>SSO<li>API", "Pro\n$20\nSSO\nAPI"],
    ["closing tags without an opening", "</div></nav></h2><p>$20</p></footer>", "$20"],
    ["an unclosed heading", "<h2>Pro<h2>Team</h2><p>$20</p>", "Pro\n# Team\n$20"],
  ])("survives %s", (_name, html, expected) => {
    expect(textOf(html)).toBe(expected);
  });

  it("handles thousands of unclosed elements in linear time", () => {
    const start = performance.now();
    canonicalize("<svg><nav><div class=cookie><sup>".repeat(20_000));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
