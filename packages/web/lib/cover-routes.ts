// 封面：取图、上传、恢复默认、让 AI 重画
import { CoverError } from "../../covers/index.ts";
import { readUpload, sendHtml } from "./http.ts";
import type { RequestContext } from "./request-context.ts";

/** 封面：取图、上传、恢复默认、让 AI 重画；不归它管的返回 false */
export async function coverRoutes(context: RequestContext): Promise<boolean> {
  const {
    request,
    response,
    requestUrl,
    pathname,
    authentication,
    store,
    runCoverWorker,
    covers,
    renderLogin,
    user,
    appUser,
    catalog,
    collectionMissing,
    collectionChanged,
    collectionRefused,
  } = context;

  // 封面图片：只给能看这条收藏的人（自己的，或别人公开的）。
  // 地址里的版本号对得上就让浏览器长期缓存，图一换地址就变
  const coverRoute = /^\/covers\/(\d+)$/u.exec(pathname);

  if (request.method === "GET" && coverRoute) {
    if (!user) {
      sendHtml(response, 401, "");
      return true;
    }
    const collectionId = Number.parseInt(coverRoute[1] ?? "", 10);
    const image = store.canViewCollection(appUser().id, collectionId)
      ? covers.image(collectionId)
      : null;
    if (!image) {
      sendHtml(response, 404, "");
      return true;
    }
    response.writeHead(200, {
      "cache-control":
        requestUrl.searchParams.get("v") === image.version
          ? "private, max-age=31536000, immutable"
          : "private, no-cache",
      "content-length": image.data.byteLength,
      "content-type": "image/webp",
    });
    response.end(image.data);
    return true;
  }

  const coverActionRoute =
    /^\/collections\/(\d+)\/cover(?:\/(remove|regenerate|use-original))?$/u.exec(
      pathname
    );

  if (request.method === "POST" && coverActionRoute) {
    if (!user) {
      sendHtml(response, 401, renderLogin());
      return true;
    }
    const collection = catalog().getCollection(
      Number.parseInt(coverActionRoute[1] ?? "", 10)
    );
    if (!collection || collection.status !== "active") {
      collectionMissing();
      return true;
    }
    const action = coverActionRoute[2];
    if (action === "remove") {
      covers.removeUpload(collection.id);
    } else if (action === "use-original") {
      covers.removeGenerated(collection.id);
    } else if (action === "regenerate") {
      const refusal =
        covers.storedSources(collection.id)[0] === "upload"
          ? "这条收藏用的是你上传的封面，AI 画的会被它盖住；要换成 AI 画的，先「恢复默认封面」再重新生成。"
          : authentication.getImageConfiguration(appUser().id)
            ? null
            : "还没配置生图接口，先在数据设置的「封面生成」里填好。";
      if (refusal) {
        collectionRefused(user, 409, refusal);
        return true;
      }
      covers.queueRegenerate(collection.id, appUser().id);
      runCoverWorker();
    } else {
      try {
        const file = (await readUpload(request)).get("cover");
        if (!(file instanceof Blob) || file.size === 0) {
          throw new CoverError("先选一张图片再上传");
        }
        await covers.saveUpload(
          collection.id,
          new Uint8Array(await file.arrayBuffer())
        );
      } catch (error) {
        collectionRefused(
          user,
          400,
          error instanceof CoverError
            ? error.message
            : "上传没成功，请重新选一次图片"
        );
        return true;
      }
    }
    collectionChanged(collection);
    return true;
  }

  return false;
}
