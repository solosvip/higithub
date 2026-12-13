// 分类清单怎么看：谁是一级、谁在谁下面、里面有几个项目；以及怎么把一个改动发给服务器。

import { toast } from "./kit.js";
import { state, send } from "./store.js";

export const MAX_NAME = state.limits.categoryName;
export const MAX_NOTE = state.limits.categoryNote;

/** 发一个分类操作；失败时说原因，回 false */
export async function change(action, fields) {
  try {
    await send(`/settings/categories/${action}`, { fields });
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

export const byId = (id) => state.categories.find((cat) => cat.id === id);
export const roots = () =>
  state.categories.filter((cat) => !cat.parent && cat.enabled);
export const childrenOf = (id) =>
  state.categories.filter((cat) => cat.parent === id);
export const ordered = () =>
  roots().flatMap((root) => [
    root,
    ...childrenOf(root.id).filter((cat) => cat.enabled),
  ]);
export const disabled = () => state.categories.filter((cat) => !cat.enabled);
export const total = (cat) =>
  cat.count + childrenOf(cat.id).reduce((sum, child) => sum + child.count, 0);
export const path = (cat) =>
  cat.parent ? `${byId(cat.parent).name} / ${cat.name}` : cat.name;
