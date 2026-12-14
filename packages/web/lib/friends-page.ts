// 朋友页的数据：公开了收藏的朋友、他们收藏里我还没有的项目，和把几个人的分类并成的一排
import type { Category, FriendCollections } from "../../catalog/index.ts";
import type { CoverInfo } from "../../covers/index.ts";
import {
  type AccountMenuInput,
  accountMenuData,
  homeCategory,
  homeItem,
  renderFindPage,
} from "./home-page.ts";

export interface FriendsPageInput extends AccountMenuInput {
  /** 我自己的分类：朋友的同名分类就用我这边的颜色、图标和上下级 */
  categories: Category[];
  friends: FriendCollections[];
  covers: Map<number, CoverInfo>;
  /** 填了向量接口：搜索时补「意思相近的」 */
  similar: boolean;
  assetVersion: string;
}

const nameKey = (category: Category) =>
  category.name.toLocaleLowerCase("zh-CN");

/**
 * 几个人的分类并成一排：同名算一个（一个人的分类不重名），「我也收藏」放进哪个分类也按名字找。
 * 我有的用我的；我没有的用第一位有它的朋友的，编号另起，免得和我自己的撞上。
 */
function mergeCategories(mine: Category[], friends: FriendCollections[]) {
  const merged = new Map<string, Category>();
  for (const category of mine)
    if (category.enabled) merged.set(nameKey(category), category);
  for (const { categories, collections } of friends) {
    const byId = new Map(categories.map((item) => [item.id, item]));
    // 先放上面那一级，子分类才找得到它挂在哪
    const add = (category: Category): Category => {
      const known = merged.get(nameKey(category));
      if (known) return known;
      const above = category.parentId ? byId.get(category.parentId) : undefined;
      const parent = above ? add(above) : null;
      const added = {
        ...category,
        id: `friend:${nameKey(category)}`,
        // 分类只有两级：他的上一级在我这里本身是子分类时，挂到我的那个一级分类下
        parentId: parent ? (parent.parentId ?? parent.id) : null,
        enabled: true,
      };
      merged.set(nameKey(category), added);
      return added;
    };
    for (const { category } of collections) add(category);
  }
  return merged;
}

export function friendsData(input: FriendsPageInput) {
  const categories = mergeCategories(input.categories, input.friends);
  const people = input.friends
    .map(({ owner, total, collections }) => ({
      login: owner.login,
      name: owner.name || owner.login,
      avatarUrl: owner.avatarUrl || null,
      total,
      fresh: collections.length,
    }))
    .sort((left, right) => right.fresh - left.fresh);
  return {
    ...accountMenuData(input),
    categories: [...categories.values()].map(homeCategory),
    people,
    items: input.friends.flatMap(({ owner, collections }) =>
      collections.map((collection) => ({
        ...homeItem(collection, input.covers.get(collection.id)),
        cat: categories.get(nameKey(collection.category))?.id ?? "",
        from: owner.login,
      }))
    ),
    // 朋友归档了的看不到；自己的归档只在头像菜单里有个数
    archived: [],
    usageTags: [],
    similar: input.similar,
  };
}

export function renderFriendsPage(input: FriendsPageInput): string {
  return renderFindPage({
    page: "friends",
    data: friendsData(input),
    assetVersion: input.assetVersion,
  });
}
