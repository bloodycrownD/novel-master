/**
 * `vfs-unified-path-v1` 步骤 7/8 专用的旧形态保存器。
 *
 * 这两步会改写 SKILL.md 与落盘智能体 YAML，并必须留下版本行 / 推进 head 以满足步骤 12
 * 校验；但此时 `vfs-revision-path-version-v1` 尚未执行，vfs_entry.head_version 仍是
 * NOT NULL INTEGER（0 哨兵）、vfs_revision 仍是 INTEGER 全局主键 WITHOUT ROWID。
 * 统一写入口 `VfsManager.save` 已经改用新形态（NULL head、UUID 发号、rowid 创建序），
 * 不能直接跑在旧表上，因此这里只做最小保存：读比较 → 写内容与 entry（必要时补建父目录）
 * → 用旧数字发号器补一条 active 版本行并推进 head_version。新迁移随后原样搬行。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/legacy-vfs-save
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import type { Pickup } from "@/api/registry/core-container.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";

export const LegacyVfsSave = {
    /** 旧统一形态下的 `save`：内容相同不改；不同则写 entry 并补旧数字版本、推进 head。 */
    // nm-style: keep-public — 旧迁移步骤 7/8 共用保存入口，只服务旧形态过渡。
    async save(tx: TdbcConnection, txContainer: Pickup, path: string, content: string): Promise<Result<{ changed: boolean }, AppError>> {
        const vfs = txContainer.get("vfsManager");
        const contentRepo = txContainer.get("vfsContentRepository");
        const entryRepo = txContainer.get("vfsEntryRepository");
        const current = await vfs.read(path);
        if (current.ok) {
            if (current.value.content === content) {
                return Result.ok({ changed: false });
            }
        } else if (current.error.key !== "VFS_NOT_FOUND") {
            return Result.err(current.error);
        }
        const put = await contentRepo.insert(content);
        if (!put.ok) {
            return Result.err(put.error);
        }
        const template = new TdbcTemplate(tx);
        const mtimeMs = Date.now();
        const dirname = await Path.dirname(path);
        if (!dirname.ok) {
            return Result.err(dirname.error);
        }
        const dirs: string[] = [];
        let cursor = dirname.value;
        while (cursor !== "/") {
            dirs.unshift(cursor);
            const up = await Path.dirname(cursor);
            if (!up.ok) {
                return Result.err(up.error);
            }
            cursor = up.value;
        }
        for (const dir of dirs) {
            const existing = await entryRepo.queryByPath(dir);
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            if (existing.value == null) {
                await template.execute(VfsUnifiedPathMigrationSql.insertLegacyEntryRow, {
                    path: dir,
                    entryKind: "directory",
                    contentHash: null,
                    mtimeMs,
                });
            }
        }
        const existingFile = await entryRepo.queryByPath(path);
        if (!existingFile.ok) {
            return Result.err(existingFile.error);
        }
        if (existingFile.value == null) {
            await template.execute(VfsUnifiedPathMigrationSql.insertLegacyEntryRow, {
                path,
                entryKind: "file",
                contentHash: put.value,
                mtimeMs,
            });
        } else {
            await template.execute(VfsUnifiedPathMigrationSql.updateLegacyEntryContent, {
                path,
                contentHash: put.value,
                mtimeMs,
            });
        }
        const nextRows = await template.query<{ nextVersion: SqlValue }>(VfsUnifiedPathMigrationSql.nextRevisionVersion, {});
        const version = Number(nextRows[0]?.nextVersion ?? 1);
        await template.execute(VfsUnifiedPathMigrationSql.insertLegacyRevision, {
            version,
            path,
            contentHash: put.value,
            mtimeMs,
        });
        await template.execute(VfsUnifiedPathMigrationSql.updateLegacyEntryHead, { version, path });
        return Result.ok({ changed: true });
    },
} as const;
