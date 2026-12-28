import type { NextConfig } from "next";

const config: NextConfig = {
  // Plain files, so the site runs on any host and visitors never wake the database.
  output: "export",
  transpilePackages: ["@verishift/core", "@verishift/db"],
  poweredByHeader: false,
};

export default config;
