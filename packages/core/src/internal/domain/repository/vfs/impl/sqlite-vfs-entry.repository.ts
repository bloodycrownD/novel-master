/**
 * SQLite implementation of {@link VfsEntryPort} (TdbcTemplate-backed).
 *
 * 统一路径形态：全库一棵树、path 全局唯一；点查 / parent 等值列目录 /
 * 含根自身等值分支的范围子树三类读查询共用 `list` 动态语句；parent_path 不作
 * 调用方参数，insert / rename 语句内按表达式派生。非递归列目录走 `listByParent`
 * （行数 = 直接下级数），递归与子树圈定走范围条件。
 *
 * 范围查询的上界按 §3.1 后继公式由 {@link subtreeRangeEnd} 在调用侧算出。
 *
 * @module domain/repo/vfs/sqlite-vfs-entry.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseRepository } from "../../common/base.repository.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import type { VfsEntry, VfsEntryKind } from "../../../model/vfs/vfs-entry.js";
import type { VfsEntryMetaChanges } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsEntryPort, VfsHeadUpdate } from "../port/vfs-entry.port.js";
import { VfsEntrySql } from "@/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";

/** §3.1 后继公式收敛在 {@link Path.subtreeRangeEnd}（回滚乐观锁与 entry 范围语句共用）。 */
const subtreeRangeEnd = Path.subtreeRangeEnd;

/** list 读出的条目行（列名即库里的列名）。 */
type VfsEntryRow = { entry_id: number; path: string; entry_kind: string; content_hash: string | null; head_version: number; mtime_ms: number; rule_json: string | null };

/**
 * TDBC-backed vfs_entry repository。
 */
export class SqliteVfsEntryRepository extends BaseRepository implements VfsEntryPort {
    /** nm-style: keep-public — 实现 VfsEntryPort.findByPath 端口方法；内联会把点查 SQL 搬进调用层。 */
    async findByPath(path: string): Promise<Result<VfsEntry | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: resolved.value });
        if (rows.length === 0) return Result.ok(null);
        return this.toEntry(rows[0]!);
    }

    async findByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntry>, AppError>> {
        const result = new Map<string, VfsEntry>();
        if (paths.length > 0) {
            const normalizedValues: string[] = [];
            for (const path of paths) {
                const resolved = Path.normalize(path);
                if (!resolved.ok) return Result.err(resolved.error);
                normalizedValues.push(resolved.value);
            }
            const normalized = [...new Set(normalizedValues)];
            const chunkSize = 200;
            for (let offset = 0; offset < normalized.length; offset += chunkSize) {
                const chunk = normalized.slice(offset, offset + chunkSize);
                const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { paths: chunk });
                for (const row of rows) {
                    const entry = this.toEntry(row);
                    if (!entry.ok) return Result.err(entry.error);
                    result.set(String(row.path), entry.value);
                }
            }
        }
        return Result.ok(result);
    }

    async insertDirectory(path: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const mtimeMs = Date.now();
        await this.tdbcTemplate.execute(VfsEntrySql.insert, { path: resolved.value, entryKind: "directory", contentHash: null, headVersion: 0, mtimeMs, ruleJson: null });
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.setHeadContentHash 端口方法；内联会把头指针更新 SQL 搬进调用层。 */
    async setHeadContentHash(path: string, input: { version: number; contentHash: string | null; mtimeMs: number }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const existing = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: normalized });

        if (existing.length > 0) {
            await this.tdbcTemplate.execute(VfsEntrySql.update, { path: normalized, contentHash: input.contentHash, headVersion: input.version, mtimeMs: input.mtimeMs, fileOnly: true });
            return Result.ok(undefined);
        }

        await this.tdbcTemplate.execute(VfsEntrySql.insert, { path: normalized, entryKind: "file", contentHash: input.contentHash, headVersion: input.version, mtimeMs: input.mtimeMs, ruleJson: null });
        return Result.ok(undefined);
    }

    async setHeadsContentHash(inputs: ReadonlyArray<VfsHeadUpdate>): Promise<Result<void, AppError>> {
        if (inputs.length > 0) {
            // 同一 path 多次出现时以最后一次为准（与逐条写回 head 的最终结果一致）。
            const byPath = new Map<string, VfsHeadUpdate>();
            for (const input of inputs) {
                const resolved = Path.normalize(input.path);
                if (!resolved.ok) return Result.err(resolved.error);
                byPath.set(resolved.value, { ...input, path: resolved.value });
            }
            const normalized = [...byPath.values()];
            // 每条 7 个绑定变量（三个 CASE 各 2 + IN 1），900 上限内每片 128 条。
            const chunkSize = 128;
            for (let offset = 0; offset < normalized.length; offset += chunkSize) {
                const chunk = normalized.slice(offset, offset + chunkSize);
                await this.tdbcTemplate.execute(VfsEntrySql.setHeadsContentHash, { rows: chunk });
            }
        }
        return Result.ok(undefined);
    }

    /** 只写文件条目的 content_hash 与 mtime_ms，不动 head_version；条目不存在时以 head_version 0 插入文件行。 */
    async setContentHashAndMtime(path: string, input: { contentHash: string | null; mtimeMs: number }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const existing = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: normalized });
        if (existing.length > 0) {
            await this.tdbcTemplate.execute(VfsEntrySql.update, { path: normalized, contentHash: input.contentHash, mtimeMs: input.mtimeMs, fileOnly: true });
            return Result.ok(undefined);
        }
        await this.tdbcTemplate.execute(VfsEntrySql.insert, { path: normalized, entryKind: "file", contentHash: input.contentHash, headVersion: 0, mtimeMs: input.mtimeMs, ruleJson: null });
        return Result.ok(undefined);
    }

    async delete(path: string, options: { readonly recursive: boolean }): Promise<Result<number, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rangeEnd = subtreeRangeEnd(normalized);

        if (!options.recursive) {
            const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: normalized, rangeEnd, limit: 2 });
            if (!rows.some((row) => String(row.path) !== normalized)) {
                const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteExact, { path: normalized });
                if (result.changes === 0) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
                }
                return Result.ok(result.changes);
            }
            return Result.err(new AppError("VFS_DIRECTORY_NOT_EMPTY", { path: normalized, detail: `Directory not empty: ${normalized}` }));
        }

        const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteSubtree, { rootPath: normalized, rangeEnd });
        if (result.changes === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
        }
        return Result.ok(result.changes);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.deleteRecursiveIfAny 端口方法；内联会把探测 + 批量删除 SQL 搬进调用层。 */
    async deleteRecursiveIfAny(prefix: string): Promise<Result<number, AppError>> {
        // 先探测：prefix 下无任何 entry 时静默返回 0，避免 recursive:true 分支的 vfsNotFound。
        const base = Path.stripTrailingSlash(prefix);
        const entries = await this.listUnderPrefix(base);
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        if (entries.value.length === 0) {
            return Result.ok(0);
        }
        // base 为空串时 Path.normalize 会判 INVALID_PATH；空串与根 "/" 在范围
        // 形态下都是全树（path >= '' 恒真 / subtreeRangeEnd('/') = '0'），语义等价，
        // 这里用 "/" 替代空串。
        const deletePath = base === "" ? "/" : base;
        // delete() 透出 changes（实际删除行数），比探测命中数更准——探测与删除在同一
        // 前缀内两者通常一致，但用真实 changes 避免「探测与删除之间出现并发写入」
        // 这类极端情况下的偏差。
        const deleted = await this.delete(deletePath, { recursive: true });
        if (!deleted.ok) return deleted;
        return Result.ok(deleted.value);
    }

    async listUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        return this.toEntries(await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: base, rangeEnd: subtreeRangeEnd(base) }));
    }

    async listByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        return this.toEntries(await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { parentPath }));
    }

    private toEntries(rows: ReadonlyArray<VfsEntryRow>): Result<ReadonlyArray<VfsEntry>, AppError> {
        const entries: VfsEntry[] = [];
        for (const row of rows) {
            const entry = this.toEntry(row);
            if (!entry.ok) {
                return Result.err(entry.error);
            }
            entries.push(entry.value);
        }
        return Result.ok(entries);
    }

    /** 条目行 → VfsEntry：规则原文在这里解析成对象，损坏时返回错误。 */
    private toEntry(row: VfsEntryRow): Result<VfsEntry, AppError> {
        const entryKind: VfsEntryKind = row.entry_kind === "directory" ? "directory" : "file";
        const rule = VfsRuleCodec.parse(entryKind, Coerce.nullableText(row.rule_json));
        if (!rule.ok) {
            return Result.err(rule.error);
        }
        return Result.ok({
            entryId: Number(row.entry_id),
            path: String(row.path),
            contentHash: Coerce.nullableText(row.content_hash),
            version: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
            entryKind,
            rule: rule.value,
        });
    }

    async updateMeta(path: string, changes: VfsEntryMetaChanges): Promise<Result<boolean, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const target = resolved.value;
        const hasChanges = changes.rule != null || changes.version !== undefined || changes.mtimeMs !== undefined;
        if (hasChanges) {
            const ruleJson = changes.rule != null ? VfsRuleCodec.serialize(changes.rule) : undefined;
            const result = await this.tdbcTemplate.execute(VfsEntrySql.update, { path: target, ruleJson, headVersion: changes.version, mtimeMs: changes.mtimeMs });
            return Result.ok(result.changes > 0);
        }
        return Result.ok(false);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.computeEntrySignature 端口方法；内联会把聚合签名 SQL 搬进调用层。 */
    async computeEntrySignature(): Promise<Result<string, AppError>> {
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: "/", rangeEnd: subtreeRangeEnd("/") });
        // 全树有序聚合签名（原 SQL 的 count + group_concat 形态的应用层等价）：
        // list 按 path 排序使拼接顺序确定；不过滤 entry_kind（mkdir 空目录也必须
        // 改变签名）；count 天然隔离拼接歧义（不同行数的集合必不同串）。
        const sig = rows.map((row) => `${String(row.path)}:${Number(row.head_version)}:${Number(row.mtime_ms)}`).join(String.fromCharCode(31));
        return Result.ok(`${rows.length}|${sig}`);
    }

    async listFileHeadsUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; headVersion: number; mtimeMs: number }>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.filter((row) => row.entry_kind === "file").map((row) => ({
            entryId: Number(row.entry_id),
            path: String(row.path),
            headVersion: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
        })));
    }

    async scanFileEntriesWithMeta(pathPrefix?: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; contentHash: string | null; headVersion: number; mtimeMs: number; ruleJson: string | null }>, AppError>> {
        // 无前缀 = 全树扫描（rootPath='/'、rangeEnd=succ('/')），与带前缀共用同一条范围条件。
        const resolved = Path.normalize(pathPrefix ?? "/");
        if (!resolved.ok) return Result.err(resolved.error);
        const base = resolved.value;
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.filter((row) => row.entry_kind === "file").map((row) => ({
            entryId: Number(row.entry_id),
            path: String(row.path),
            contentHash: Coerce.nullableText(row.content_hash),
            headVersion: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
            ruleJson: Coerce.nullableText(row.rule_json),
        })));
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.batchInsertFileEntriesWithHash 端口方法；内联会把批量 INSERT 搬进调用层。 */
    async batchInsertFileEntriesWithHash(entries: ReadonlyArray<{ path: string; contentHash: string; headVersion: number; mtimeMs: number; ruleJson?: string | null }>): Promise<Result<void, AppError>> {
        if (entries.length === 0) return Result.ok(undefined);
        const paramsList: unknown[][] = [];
        for (const e of entries) {
            const resolved = Path.normalize(e.path);
            if (!resolved.ok) return Result.err(resolved.error);
            // 参数序与 mapper 注释一致：path ×5（VALUES 一处 + parent_path 派生四处）、
            // contentHash、headVersion（调用方显式传入：导入快路径传全局号、树拷贝传占位 1）、mtimeMs、ruleJson。
            paramsList.push([resolved.value, resolved.value, resolved.value, resolved.value, resolved.value, e.contentHash, e.headVersion, e.mtimeMs, e.ruleJson ?? null]);
        }
        await this.tdbcTemplate.batch(VfsEntrySql.batchInsertFileEntriesWithHash, {}, paramsList);
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.batchInsertDirectoryEntries 端口方法；内联会把批量 INSERT 搬进调用层。 */
    async batchInsertDirectoryEntries(paths: ReadonlyArray<string>, ruleJsonByPath?: ReadonlyMap<string, string | null>): Promise<Result<void, AppError>> {
        if (paths.length === 0) return Result.ok(undefined);
        const now = Date.now();
        const paramsList: unknown[][] = [];
        for (const p of paths) {
            const resolved = Path.normalize(p);
            if (!resolved.ok) return Result.err(resolved.error);
            paramsList.push([resolved.value, resolved.value, resolved.value, resolved.value, resolved.value, now, ruleJsonByPath?.get(resolved.value) ?? null]);
        }
        await this.tdbcTemplate.batch(VfsEntrySql.batchInsertDirectoryEntries, {}, paramsList);
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.renamePathInScope 端口方法；内联会把事务内改名 SQL 搬进调用层。 */
    async renamePathInScope(oldPath: string, newPath: string): Promise<Result<void, AppError>> {
        const oldResolved = Path.normalize(oldPath);
        if (!oldResolved.ok) return Result.err(oldResolved.error);
        const newResolved = Path.normalize(newPath);
        if (!newResolved.ok) return Result.err(newResolved.error);
        const oldNorm = oldResolved.value;
        const newNorm = newResolved.value;
        const result = await this.tdbcTemplate.execute(VfsEntrySql.renamePath, { oldPath: oldNorm, newPath: newNorm });
        if (result.changes === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: oldNorm, detail: `Path not found: ${oldNorm}` }));
        }
        return Result.ok(undefined);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.renamePrefixInScope 端口方法；内联会把前缀重命名 UPDATE 搬进调用层。 */
    async renamePrefixInScope(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        const oldBase = Path.stripTrailingSlash(oldPrefix);
        const newBase = Path.stripTrailingSlash(newPrefix);
        // 目录前缀重命名：把 `oldBase/...` 整体替换成 `newBase/...`，含 oldBase 自身
        // （范围下界即根自身等值分支）。必须用「剥定长前缀 + 拼新前缀」的定点写法
        // （substr），**不能用 REPLACE**：REPLACE 替换整串中出现的所有匹配，子树内部
        // 再出现一次同名目录时深层那一段会被二次替换（/a → /a_新 且子树含
        // a/sub/a/notes.md ⇒ 错成 a_新/sub/a_新/notes.md），文件被静默搬到磁盘上
        // 不存在的路径，用户再也点不到。parent_path 与 path 在同一条 UPDATE 内派生。
        const result = await this.tdbcTemplate.execute(VfsEntrySql.renamePrefix, { oldPrefix: oldBase, newPrefix: newBase, rangeEnd: subtreeRangeEnd(oldBase) });
        if (result.changes === 0) {
            // 子项与目录根都不存在（幽灵路径）时维持 NOT_FOUND。允许空目录（无子项）：
            // 根自身被本条 UPDATE 改到新路径即算成功，不能再按旧路径 SELECT 复核——
            // 根已改名，旧路径必然查不到。
            return Result.err(new AppError("VFS_NOT_FOUND", { path: oldBase, detail: `Path not found: ${oldBase}` }));
        }
        return Result.ok(undefined);
    }
}
