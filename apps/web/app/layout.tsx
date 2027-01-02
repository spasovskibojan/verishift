import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const BOT_PAGE = "https://github.com/spasovskibojan/verishift/blob/main/docs/bot.md";

export const metadata: Metadata = {
  title: { default: "Verishift: what AI companies change", template: "%s · Verishift" },
  description: "Changes in prices, plans, limits, features and AI models on the pricing pages of AI companies, each one with its proof.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">
        <header className="bar sticky top-0 z-10">
          <div className="mx-auto max-w-5xl px-5 py-2">
            <a href="/" className="press -mx-2 inline-block rounded-lg px-2 py-1.5 font-semibold tracking-tight">
              Verishift
            </a>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-5">{children}</main>
        <footer className="mx-auto mt-24 max-w-5xl px-5 pb-12 text-sm leading-relaxed text-quiet">
          <p className="max-w-[60ch]">Verishift is not affiliated with the companies it follows, and it keeps to robots.txt.</p>
          <p className="mt-2 flex flex-wrap gap-x-6">
            <a href={BOT_PAGE} className="link">
              What the bot does, and how to stop it on your site
            </a>
            <a href="/status" className="link">
              Status
            </a>
          </p>
        </footer>
      </body>
    </html>
  );
}
