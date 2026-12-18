/**
 * 条目元信息管理器：改一条元信息的唯一入口。给了的字段覆盖，没给的不动。
 *
 * 版本号和修改时间各有自己的主人（版本管理器、写文件的那条路），它们直接走仓储；
 * 别的地方要改元信息（目前是规则）从这里走。事务范围行（CORE_SCOPE_KEYS），
 * 事务内实例经 scope.get("vfsMetaManager") 取，方法与事务外同一签名。
 *
 * @module domain/manager/vfs/vfs-meta
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { VfsEntryMetaChanges } from "@/api/model/vfs/vfs-entry-meta.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

export class VfsMetaManager extends BaseManager {
    protected readonly row = "vfsMetaManager";
    private get entryRepository() {
        return this.container.get("vfsEntryRepository");
    }

    /** 改一条元信息；条目不存在返回 VFS_NOT_FOUND，目录规则写到文件上（或反过来）返回种类不符的错误。 */
    async update(path: string, changes: VfsEntryMetaChanges): Promise<Result<void, AppError>> {
        return this.transactional(async (self) => {
            const found = await self.entryRepository.queryByPath(path);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: "entry not found" }));
            }
            if (changes.rule != null && changes.rule.kind !== found.value.entryKind) {
                return Result.err(new AppError(changes.rule.kind === "directory" ? "VFS_NOT_A_DIRECTORY" : "VFS_IS_DIRECTORY", { path, detail: "rule kind does not match entry kind" }));
            }
            const ruleJson = changes.rule != null ? VfsRuleCodec.serialize(changes.rule) : undefined;
            return self.entryRepository.updateByPath(found.value.path, { ruleJson, headVersion: changes.version, mtimeMs: changes.mtimeMs });
        });
    }
}
