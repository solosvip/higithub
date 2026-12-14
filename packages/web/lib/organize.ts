// 用这个人的 AI 接口整理一个仓库，或只给一条收藏重挑标签
import { openAuthentication } from "../../auth/index.ts";
import type { Catalog, Category, Collection } from "../../catalog/index.ts";
import type { RepositorySnapshot } from "../../github/index.ts";
import {
  type Organization,
  OrganizerError,
  type RepositoryOrganizer,
  type TagChoice,
  type UsageTagOption,
  createOpenAICompatibleOrganizer,
} from "../../organizer/index.ts";
import type { WebServerOptions } from "./services.ts";

/** 整理要用的：部署时配的或这个人自己填的接口，和他的分类、标签表 */
interface OrganizeFor {
  options: WebServerOptions;
  authentication: ReturnType<typeof openAuthentication>;
  accountId: string;
  catalog: Catalog;
}

export async function organizeRepository(
  owner: OrganizeFor,
  repository: RepositorySnapshot
): Promise<Organization> {
  const categories = owner.catalog.listCategories();
  return organizerFor(owner).organize({
    repository,
    categories: categories
      .filter((category) => category.enabled)
      .map((category) => ({
        id: category.id,
        name: category.name,
        parentId: category.parentId,
        path: categoryPath(category, categories),
        // 用户写的分类说明交给 AI，按说明分类
        ...(category.note ? { note: category.note } : {}),
      })),
    tags: tagOptions(owner.catalog),
  });
}

/** 只重挑用途标签：照收藏里已有的整理结果挑，不读 GitHub */
export async function pickCollectionTags(
  owner: OrganizeFor,
  collection: Collection
): Promise<TagChoice> {
  return organizerFor(owner).pickTags({
    repository: collection.repository,
    organization: collection.organization,
    tags: tagOptions(owner.catalog),
  });
}

function organizerFor({
  options,
  authentication,
  accountId,
}: OrganizeFor): RepositoryOrganizer {
  if (options.organizer) return options.organizer;
  const configuration = authentication.getAiConfiguration(accountId);
  if (!configuration) {
    throw new OrganizerError(
      "not_configured",
      "尚未配置 AI 接口，请先到数据设置完成配置"
    );
  }
  return createOpenAICompatibleOrganizer({
    baseUrl: configuration.baseUrl,
    apiKey: configuration.apiKey,
    model: configuration.model,
  });
}

const tagOptions = (catalog: Catalog): UsageTagOption[] =>
  catalog
    .listUsageTags()
    .map(({ name, note }) => ({ name, ...(note ? { note } : {}) }));

export function categoryPath(
  category: Category,
  categories: Category[]
): string {
  if (!category.parentId) return category.name;
  const parent = categories.find(
    (candidate) => candidate.id === category.parentId
  );
  return parent ? `${parent.name} / ${category.name}` : category.name;
}
