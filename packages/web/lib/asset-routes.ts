// 样式、脚本、字体：启动时读进内存，让浏览器长期缓存
import { readFileSync, readdirSync } from "node:fs";
import type { ServerResponse } from "node:http";

import type { RequestBasics } from "./services.ts";

// 大的样式表拆成几段放在 styles/<名字>/，按文件名前面的编号依次拼回一份：
// 样式谁写在后面谁说了算，所以编号就是先后顺序，不能随便换
function joinedStyles(name: string): string {
  const folder = new URL(`../public/styles/${name}/`, import.meta.url);
  return readdirSync(folder)
    .filter((file) => file.endsWith(".css"))
    .sort()
    .map((file) => readFileSync(new URL(file, folder), "utf8"))
    .join("\n");
}

const appCss = joinedStyles("app");

const appScript = readFileSync(
  new URL("../public/app.js", import.meta.url),
  "utf8"
);

// 首页「找」和登录页用的样式：纸、墨、荧光笔；星图封面的样式朋友页、归档页也用
const paperStyles: Record<string, string> = {
  home: joinedStyles("home"),
  settings: joinedStyles("settings"),
  ...Object.fromEntries(
    ["paper", "sync", "login", "constellation"].map((name) => [
      name,
      readFileSync(new URL(`../public/${name}.css`, import.meta.url), "utf8"),
    ])
  ),
};

// 首页和设置页的脚本拆成几个小模块，互相按相对路径引用；地址里带版本号，部署后整套一起换
const pageScripts = new Map(
  ["home", "settings", "settings/sections"].flatMap((folder) =>
    readdirSync(new URL(`../public/${folder}/`, import.meta.url))
      .filter((name) => name.endsWith(".js"))
      .map((name) => [
        `${folder}/${name.slice(0, -3)}`,
        readFileSync(
          new URL(`../public/${folder}/${name}`, import.meta.url),
          "utf8"
        ),
      ])
  )
);

const fonts = new Map(
  ["Geist-latin", "GeistMono-latin"].map((name) => [
    name,
    readFileSync(new URL(`../public/fonts/${name}.woff2`, import.meta.url)),
  ])
);

const tokenCss = readFileSync(
  new URL("../public/tokens.css", import.meta.url),
  "utf8"
);

/** 样式、脚本、字体；不归它管的返回 false */
export function assetRoutes(context: RequestBasics): boolean {
  const { request, response, pathname } = context;

  if (request.method === "GET" && pathname === "/assets/tokens.css") {
    sendCss(response, tokenCss);
    return true;
  }

  if (request.method === "GET" && pathname === "/assets/app.css") {
    sendCss(response, appCss);
    return true;
  }

  const paperRoute = /^\/assets\/([a-z]+)\.css$/u.exec(pathname)?.[1];

  if (request.method === "GET" && paperRoute && paperStyles[paperRoute]) {
    sendCss(response, paperStyles[paperRoute]);
    return true;
  }

  const pageScriptRoute =
    /^\/assets\/[a-z0-9]+\/((?:home|settings(?:\/sections)?)\/[a-z-]+)\.js$/u.exec(
      pathname
    )?.[1];

  const homeScript = pageScriptRoute && pageScripts.get(pageScriptRoute);

  if (request.method === "GET" && homeScript) {
    response.writeHead(200, {
      "cache-control": assetCacheControl,
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(homeScript);
    return true;
  }

  const fontRoute = /^\/assets\/fonts\/([A-Za-z-]+)\.woff2$/u.exec(
    pathname
  )?.[1];

  const font = fontRoute && fonts.get(fontRoute);

  if (request.method === "GET" && font) {
    response.writeHead(200, {
      "cache-control": assetCacheControl,
      "content-length": font.byteLength,
      "content-type": "font/woff2",
    });
    response.end(font);
    return true;
  }

  const scriptRoute = /^\/assets\/([a-z]+)\.js$/u.exec(pathname)?.[1];

  if (request.method === "GET" && scriptRoute === "app") {
    response.writeHead(200, {
      "cache-control": assetCacheControl,
      "content-type": "text/javascript; charset=utf-8",
    });
    response.end(appScript);
    return true;
  }

  return false;
}

// 每次进程启动生成新版本号，避免样式更新后浏览器仍用缓存的旧 CSS
export const assetVersion = Date.now().toString(36);

// 资源地址都带 assetVersion（每次部署重启就换），旧地址永远不会再被引用，
// 所以让浏览器和 CDN 永久缓存；公网回源要绕海外一整圈，能省一趟是一趟。
const assetCacheControl = "public, max-age=31536000, immutable";

function sendCss(response: ServerResponse, css: string): void {
  response.writeHead(200, {
    "cache-control": assetCacheControl,
    "content-type": "text/css; charset=utf-8",
  });
  response.end(css);
}
