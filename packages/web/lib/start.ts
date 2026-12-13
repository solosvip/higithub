// 照环境变量里的配置启动网站
import type { Server } from "node:http";

import { createGitHubOAuthClient } from "../../auth/index.ts";
import { createGitHubRepositoryReader } from "../../github/index.ts";
import { createWebServer } from "./server.ts";

export function startWebServerFromEnvironment(): Server {
  const required = (name: string): string => {
    const value = process.env[name];
    if (!value) throw new Error(`缺少环境变量 ${name}`);
    return value;
  };
  const port = Number.parseInt(process.env.PORT ?? "3000", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const databasePath =
    process.env.DATABASE_PATH ??
    new URL("../../../data/hotgithub.sqlite", import.meta.url).pathname;
  const backupDirectory =
    process.env.BACKUP_DIRECTORY ??
    new URL("../../../backups", import.meta.url).pathname;
  const server = createWebServer({
    databasePath,
    backupDirectory,
    backupTimeZone: process.env.TZ || "UTC",
    baseUrl: required("APP_BASE_URL"),
    redirectHosts: (process.env.APP_REDIRECT_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    authentication: {
      // 可选：填了就只有这个账号能成为首位站主，留空则谁先登录谁是站主
      allowedLogin: process.env.GITHUB_ALLOWED_LOGIN?.trim() ?? "",
      sessionSecret: required("SESSION_SECRET"),
      githubOAuth: createGitHubOAuthClient({
        clientId: required("GITHUB_CLIENT_ID"),
        clientSecret: required("GITHUB_CLIENT_SECRET"),
      }),
    },
    repositories: createGitHubRepositoryReader(),
  });

  server.listen(port, host, () => {
    console.log(`HiGitHub 已启动：http://${host}:${port}`);
  });
  return server;
}
