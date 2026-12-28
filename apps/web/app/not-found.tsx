import type { Metadata } from "next";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <section className="py-24">
      <h1 className="display">This page doesn’t exist</h1>
      <p className="mt-6 text-lg text-quiet">
        The address may be mistyped.{" "}
        <a href="/" className="link">
          See the latest changes
        </a>
      </p>
    </section>
  );
}
