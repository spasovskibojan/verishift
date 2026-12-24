import { databaseUrl } from "./scripts/env-file.ts";
import devConfig from "./drizzle.config.ts";

export default { ...devConfig, dbCredentials: { url: databaseUrl("prod") } };
