// 预览栏里的操作怎么告诉服务器：改简介和标签、换封面、移分类、归档。
// 都走原来那几个地址，多带一个请求头，服务器就回 JSON（这条收藏改完后的样子），不整页跳转。
// 出错时抛出 Error，message 是服务器给的中文原因。

const headers = { "x-hotgithub-json": "1" };

async function send(path, { method = "POST", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body,
      credentials: "same-origin",
    });
  } catch {
    throw new Error("连不上网站，请检查网络后再试");
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.status === 401) throw new Error("登录已过期，刷新页面重新登录");
  if (!response.ok || !data)
    throw new Error(
      data?.error ?? `没有成功（${response.status}），请稍后再试`
    );
  return data;
}

const form = (entries) => {
  const params = new URLSearchParams();
  for (const [key, value] of entries) params.append(key, value);
  return params;
};

export const api = {
  /** 这条收藏现在的样子，加上封面的情况（存着哪几种、在不在画、能不能让 AI 画） */
  state: (id) => send(`/collections/${id}/state`, { method: "GET" }),
  edit: (id, { one, utags, ttags }) =>
    send(`/collections/${id}/edit`, {
      body: form([
        ["oneLine", one],
        ...utags.map((tag) => ["usageTag", tag]),
        ...ttags.map((tag) => ["techTag", tag]),
      ]),
    }),
  move: (id, categoryId) =>
    send(`/collections/${id}/category`, {
      body: form([["categoryId", categoryId]]),
    }),
  archive: (id) => send(`/collections/${id}/archive`),
  restore: (id) => send(`/collections/${id}/restore`),
  /** 意思相近的是哪几个，最相近的在前；left 是朋友的收藏里还有几个没算过 */
  similar: (text, where) =>
    send("/similar", {
      body: form([
        ["q", text],
        ["where", where],
      ]),
    }),
  /** 「我也收藏」：照搬朋友的这一条，不调用 AI */
  collect: (id) => send(`/collections/${id}/collect`),
  uploadCover(id, file) {
    const body = new FormData();
    body.append("cover", file);
    return send(`/collections/${id}/cover`, { body });
  },
  regenerateCover: (id) => send(`/collections/${id}/cover/regenerate`),
  removeUploadedCover: (id) => send(`/collections/${id}/cover/remove`),
  useOriginalCover: (id) => send(`/collections/${id}/cover/use-original`),
  /** 看一眼 GitHub 上有没有新星标：只读 GitHub，不调用 AI */
  checkStars: (force) =>
    send("/stars/check", { body: form(force ? [["force", "1"]] : []) }),
  /** 带回并整理：ids 是看到的那几个仓库编号，known 是页面手上已经有的 */
  bringStars: (ids, known) =>
    send("/stars/bring", {
      body: form([
        ["ids", ids.join(",")],
        ["known", known.join(",")],
      ]),
    }),
  /** 正在带回、刚带回的项目现在是什么样子 */
  importState: (known) =>
    send("/imports/state", { body: form([["known", known.join(",")]]) }),
  /** scope 是 "banner"（第一次同步的横幅）或 "group"（刚带回来的那一组） */
  shelveImports: (known, scope) =>
    send("/imports/shelve", {
      body: form([
        ["known", known.join(",")],
        ["scope", scope],
      ]),
    }),
  continueImports: (known, scope) =>
    send("/imports/continue", {
      body: form([
        ["known", known.join(",")],
        ["scope", scope],
      ]),
    }),
  stopImport: () => send("/imports/stop"),
  retryImport: (itemId) => send(`/imports/items/${itemId}/retry`),
  /** 头像菜单里的开关：收藏对朋友公开、允许新朋友加入（只有管理员能拨） */
  share: (on) =>
    send("/settings/sharing", { body: form([["shared", on ? "1" : "0"]]) }),
  join: (on) =>
    send("/settings/registration", { body: form([["open", on ? "1" : "0"]]) }),
};
