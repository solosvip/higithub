// 数据：服务器把这个人的设置整份嵌在页面里（settings-data）。
// 改什么都走原来那些地址，多带一个请求头，服务器办完回一份新的设置数据；这里整份换上，
// 再说一声「变了」，各块自己重画。换的时候同一个分类、标签、收藏还是原来那个对象，
// 正开着的编辑块手里拿着的东西不会失效。

const listeners = new Set();
const headers = { "x-hotgithub-json": "1" };

export const state = JSON.parse(
  document.getElementById("settings-data").textContent
);

/** 换成服务器给的新数据：列表里按编号对上的，留着原来的对象，只更新内容 */
function reconcile(old, next, key) {
  const byKey = new Map(old.map((item) => [item[key], item]));
  return next.map((item) => {
    const kept = byKey.get(item[key]);
    if (!kept) return item;
    for (const field of Object.keys(kept)) delete kept[field];
    return Object.assign(kept, item);
  });
}

const keys = { categories: "id", tags: "name", pending: "id", archived: "id" };

export function replace(next) {
  for (const [field, value] of Object.entries(next)) {
    state[field] = keys[field]
      ? reconcile(state[field] ?? [], value, keys[field])
      : value;
  }
}

/**
 * 发一个请求。成功时回服务器给的 JSON（里面有新的设置数据就顺手换上）；
 * 出错时抛出 Error，message 是服务器给的中文原因。
 */
export async function send(path, { method = "POST", fields = [] } = {}) {
  const body = new URLSearchParams();
  for (const [name, value] of fields) body.append(name, value);
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      ...(method === "POST" ? { body } : {}),
    });
  } catch {
    throw new Error("连不上网站，请检查网络后再试。");
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.status === 401)
    throw new Error("登录已过期，刷新页面重新登录。");
  if (!response.ok || !data)
    throw new Error(
      data?.error ?? `没有成功（${response.status}），请稍后再试。`
    );
  if (data.settings) replace(data.settings);
  return data;
}

/** 重新要一份设置数据（同步、测试生成在后台跑时，隔一会儿来问一次） */
export const reload = () => send("/settings", { method: "GET" });

/** 等你定的事：每一件是一行，带着去哪里处理 */
export function dueItems() {
  const items = [];
  // 没填基础分析接口，新星标带回来整理不了，这是头一件要办的事
  if (!state.interfaces.chat.filled && !state.interfaces.chat.fromServer) {
    items.push({
      key: "interface",
      go: "interfaces",
      title: "基础分析接口还没填",
      text: "不填的话，带回来的新星标没法整理。",
      action: "去填接口",
    });
  }
  if (state.pending.length) {
    items.push({
      key: "pending",
      go: "tags",
      title: `${state.pending.length} 个待收的标签`,
      text: `AI 整理时想贴、表里又没有的：${state.pending.map((item) => `「${item.name}」`).join("")}。收进表、并入已有的，或者丢掉。`,
      action: "去处理",
    });
  }
  if (state.suggestions.length) {
    items.push({
      key: "suggestions",
      go: "categories",
      title: `${state.suggestions.length} 个分类建议`,
      text: `AI 觉得现有分类放不下，建议加：${state.suggestions.map((item) => `「${item.name}」`).join("")}。`,
      action: "去看看",
    });
  }
  const { run } = state.reorganize;
  if (run?.phase === "sampled") {
    items.push({
      key: "reorganize",
      go: "reorganize",
      title: `${run.target} 个样品整理好了`,
      text: "看看效果，满意了再跑剩下的。",
      action: "去看样品",
    });
  }
  if (run?.phase === "stopped" && run.note) {
    items.push({
      key: "reorganize",
      go: "reorganize",
      title: `重新整理停在 ${run.done} / ${run.target}`,
      text: run.note,
      action: "去看看",
    });
  }
  const failed = state.sync.failed.filter((item) => item.retries < 3);
  if (failed.length) {
    const first = failed[0];
    items.push({
      key: "syncFailed",
      go: "sync",
      title: `有 ${failed.length} 个星标没整理成`,
      text: `${first.full}：${first.reason}`,
      action: "去重试",
    });
  }
  if (state.backup.state === "fail") {
    items.push({
      key: "backup",
      go: "backup",
      title: "自动备份校验没过",
      text: state.backup.lines[0] ?? "",
      action: "去看原因",
    });
  }
  return items;
}

export const store = {
  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** 说一声「这几样变了」，关心的地方自己重画 */
  emit(...topics) {
    for (const fn of listeners) fn(new Set(topics));
  },
};
