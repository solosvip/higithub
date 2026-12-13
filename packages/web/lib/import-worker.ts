// 后台整理导入队列：一条条读仓库、让 AI 整理、存成收藏
import { openAuthentication } from "../../auth/index.ts";
import type { Collection } from "../../catalog/index.ts";
import type {
  RepositorySnapshot,
  StarredRepositories,
} from "../../github/index.ts";
import type { ImportQueue } from "../../imports/index.ts";
import type { RepositoryOrganizer } from "../../organizer/index.ts";
import { organizeRepository } from "./organize.ts";
import type { DraftOwner, WebServerOptions } from "./services.ts";

/** 读到最新星标以后：墙上没整理成、又取消了星标的占位一并撤掉 */
export function dropUnstarredPlaceholders(
  queue: ImportQueue,
  userId: string,
  starred: StarredRepositories
): void {
  queue.dropUnstarred(
    userId,
    starred.repositories.map((repository) => repository.id)
  );
}

export async function processImportQueue(
  queue: ImportQueue,
  authentication: ReturnType<typeof openAuthentication>,
  resolveOwner: (
    userId: string | null
  ) => (DraftOwner & { accessToken: string }) | null,
  options: WebServerOptions,
  queueCover: (collectionId: number, userId: string) => void,
  shouldStop: () => boolean
): Promise<void> {
  while (!shouldStop()) {
    const item = queue.claimNext();
    if (!item) return;
    const owner = resolveOwner(item.userId);
    if (!owner) {
      queue.markFailed(
        item.id,
        "github",
        "找不到发起这次导入的账号，或该账号的 GitHub 授权已失效"
      );
      continue;
    }
    const catalog = owner.catalog;
    if (catalog.findByRepositoryId(item.repository.id)) {
      queue.markSucceeded(item.id);
      continue;
    }

    let repository: RepositorySnapshot;
    try {
      repository = await options.repositories.read(
        item.repository.canonicalUrl,
        owner.accessToken
      );
      if (catalog.findByRepositoryId(repository.id)) {
        queue.markSucceeded(item.id);
        continue;
      }
    } catch (error) {
      queue.markFailed(
        item.id,
        "github",
        error instanceof Error ? error.message : "读取 GitHub 仓库失败"
      );
      continue;
    }

    let organization: Awaited<ReturnType<RepositoryOrganizer["organize"]>>;
    try {
      organization = await organizeRepository(
        options,
        authentication,
        owner.accountId,
        repository,
        catalog.listCategories()
      );
    } catch (error) {
      queue.markFailed(
        item.id,
        "ai",
        error instanceof Error ? error.message : "AI 整理失败"
      );
      continue;
    }

    let collection: Collection;
    try {
      const draft = catalog.createDraft(repository);
      catalog.saveDraftOrganization(draft.id, organization);
      collection = catalog.confirmDraft({
        id: draft.id,
        categoryId: organization.categoryId,
        usageTags: organization.usageTags,
        techTags: organization.techTags,
        source: "stars",
        starredAt: item.repository.starredAt ?? null,
      });
      queue.markSucceeded(item.id);
    } catch (error) {
      queue.markFailed(
        item.id,
        "save",
        error instanceof Error ? error.message : "保存收藏失败"
      );
      continue;
    }
    // 收藏已经存好；排封面放在出错处理外面，它出问题也不会把这条导入记成失败
    queueCover(collection.id, owner.accountId);
  }
}
