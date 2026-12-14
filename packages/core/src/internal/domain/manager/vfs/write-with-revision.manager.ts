/**
 * 写文件 + 全局发号 append revision 的**共享**写路径。
 *
 * 批量 ingest（非 session 通道）与 RevisionAwareVfsManager 的写路径共用同一条
 * 写实现：统一全局发号（`SELECT MAX(version) + 1`，全库单连接 + AsyncMutex
 * 串行化写不会撞号）、来源 `source` 随版本行落库（§3.2 来源贯通）。
 *
 * ⚠️ **它不是纯函数**：有 IO（走两个 repo）且读 `Date.now()`。单测请用真实
 * 仓储/夹具断言，不要按纯函数的 expectation 写。
 *
 * 对象装配拍板② + D.1：原对象字面量补成类，登记内部行 writeWithRevision
 * （构造零参）——全部调用方都在事务回调里，只留 InTransaction 形态；仓储
 * （entry / revision）在方法体内经取件口取，父目录链经内部行 parentDirs
 * 取（fork-copy-seeder 先例），调用时才知道的值（路径、内容、来源）是方法参数。
 *
 * @module domain/manager/vfs/write-with-revision
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { EntryNameValidator } from "@/internal/domain/component/vfs/validate-entry-name.js";
import { Path } from "@/api/common/path.js";
import { SqliteVfsEntryRepository } from "../../repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "../../repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { TxRepositories } from "../../../infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "../../../infra/tdbc/transactional.js";
import type { VfsRevisionSource } from "../../model/vfs/vfs-revision.js";

type WriteWithRevisionParams = {
    /**
   * 跳过「文件名合法性」校验（`EntryNameValidator.assertValid`）。
   *
   * 默认为 `false`。**导入链路传 `true`**：`validate-entry-name.ts` 的 JSDoc
   * 明确「只拦『用户/agent 显式创建与重命名』的入口；导入链路（zip/角色卡）
   * 不走本校验（外部文件名可先导入再用改名功能纠正）」。批量 ingest 是 zip
   * 导入的创建通道，它的输入恰恰是外部文件名 ⇒ 传 false 会把「以前能导入的
   * 外部文件名」变成「导入失败」，改变既有导入语义。
   *
   * 该校验只在 `existing == null`（**新条目诞生**）分支调用；存量条目的内容
   * 更新不重新审判名字。
   */
    readonly skipNameValidation?: boolean;

    /**
   * 跳过同文短路（§3.2）：restore 不走短路——即使还原目标内容与当前 head
   * 相同（中间改过又改回的场景）也发新版本，保证还原动作在历史中可见、
   * `source='restore'` 有处可落。rename 同理不走短路，但它不走本函数。
   */
    readonly skipSameContentShortcircuit?: boolean;
} & {
    readonly path: string;
    readonly content: string;
    /** 来源贯通：智能体工具 / 界面编辑器 / 导入链的身份随版本行落库。 */
    readonly source: VfsRevisionSource;
};

export class WriteWithRevision {
    /**
   * 写一条文件内容并落一条 revision 活行，返回新 head 版本（全局号）。
   */
    @Transactional
    async writeInTransaction(repos: TxRepositories, p: WriteWithRevisionParams): Promise<Result<{ version: number }, AppError>> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const revisionRepo = repos.get(SqliteVfsRevisionRepository);
        const resolved = Path.normalize(p.path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const found = await entryRepo.findByPath(normalized);
        if (!found.ok) return Result.err(found.error);
        const existing = found.value;
        if (existing?.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", { detail: `Path is a directory: ${normalized}`, path: normalized }));
        }

        const mtimeMs = Date.now();

        if (existing == null) {
            // 只拦「创建」：存量条目（含 zip 导入的历史名）内容更新不重新审判名字
            if (p.skipNameValidation !== true) {
                const nameCheck = EntryNameValidator.assertValid(normalized);
                if (!nameCheck.ok) return Result.err(nameCheck.error);
            }
            const parentCheck = await CoreContainer.get("parentDirs").ensureInTransaction(repos, normalized);
            if (!parentCheck.ok) return Result.err(parentCheck.error);
            const version = (await revisionRepo.selectMaxVersion()) + 1;
            const inserted = await entryRepo.insertAtVersion(normalized, p.content, version);
            if (!inserted.ok) return Result.err(inserted.error);
            await revisionRepo.append({version, path: normalized, content: p.content, status: "active", mtimeMs, source: p.source});
            return Result.ok({ version });
        }

        // 同文短路：相对 live 明文全等 → 不 bump、不 append（restore 经
        // skipSameContentShortcircuit 绕开，§3.2）
        if (p.skipSameContentShortcircuit !== true && existing.content === p.content) {
            return Result.ok({ version: existing.version });
        }

        const version = (await revisionRepo.selectMaxVersion()) + 1;
        const updated = await entryRepo.update(normalized, p.content, version);
        if (!updated.ok) return Result.err(updated.error);
        await revisionRepo.append({version, path: normalized, content: p.content, status: "active", mtimeMs, source: p.source});
        return Result.ok({ version });
    }
}
