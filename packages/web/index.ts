import { pathToFileURL } from "node:url";

import { startWebServerFromEnvironment } from "./lib/server.ts";

export {
  createWebServer,
  startWebServerFromEnvironment,
  type WebServerOptions,
} from "./lib/server.ts";

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startWebServerFromEnvironment();
}
