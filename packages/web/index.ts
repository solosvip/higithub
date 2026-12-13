import { pathToFileURL } from "node:url";

import { startWebServerFromEnvironment } from "./lib/start.ts";

export { createWebServer } from "./lib/server.ts";
export { startWebServerFromEnvironment } from "./lib/start.ts";
export type { WebServerOptions } from "./lib/services.ts";

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startWebServerFromEnvironment();
}
