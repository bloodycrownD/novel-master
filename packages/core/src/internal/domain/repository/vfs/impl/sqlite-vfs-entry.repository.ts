/**
 * SQLite implementation of {@link VfsEntryPort} (TdbcTemplate-backed).
 *
 * 统一路径形态：全库一棵树、path 全局唯一；点查 / parent 等值列目录 /
 * 含根自身等值分支的范围子树三类语句；parent_path 不作调用方参数，insert / revive /
 * rename 语句内按表达式派生。非递归列目录走 `listByParent`（行数 = 直接下级数，
 * 验收「列目录开销只与这一层有关」），递归与子树圈定走范围语句。
 *
 * 范围语句的上界按 §3.1 后继公式由 {@link subtreeRangeEnd} 在调用侧算出。
 *
 * @module domain/repo/vfs/sqlite-vfs-entry.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { SqlValue } from "@/api/driver/tdbc.js";
import { BaseRepository } from "../../common/base.repository.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { ZlibCodec } from "@/internal/domain/component/common/zlib-codec.js";
import type { VfsEntry, VfsEntryKind } from "../../../model/vfs/vfs-entry.js";
import type { VfsContentSize } from "../../../model/vfs/vfs-content-size.js";
import type { VfsEntryMeta, VfsEntryMetaChanges } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsEntryPort, VfsHeadUpdate } from "../port/vfs-entry.port.js";
import { VfsEntrySql } from "@/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";
import { VfsContentStoreSql } from "@/internal/generated/sql/vfs/vfs_content_store.mapper.generated.js";

/** §3.1 后继公式收敛在 {@link Path.subtreeRangeEnd}（回滚乐观锁与 entry 范围语句共用）。 */
const subtreeRangeEnd = Path.subtreeRangeEnd;

/** listByParent / listSubtree 读出的条目元信息行（列名即库里的列名）。 */
type VfsEntryMetaRow = { path: string; entry_kind: string; mtime_ms: number; head_version: number; rule_json: string | null };

/**
 * TDBC-backed vfs_entry repository。
 */
export class SqliteVfsEntryRepository extends BaseRepository implements VfsEntryPort {
    async findEntryHeader(path: string): Promise<Result<(VfsEntryMeta & { readonly contentHash: string | null }) | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<{ path: string; entry_kind: string; mtime_ms: number; head_version: number; rule_json: string | null; content_hash: string | null }>(VfsEntrySql.findByPath, { path: resolved.value });
        if (rows.length === 0) return Result.ok(null);
        const row = rows[0]!;
        const meta = this.toEntryMeta(row);
        if (!meta.ok) return Result.err(meta.error);
        return Result.ok({ ...meta.value, contentHash: Coerce.nullableText(row.content_hash) });
    }

    async findEntryHeadersByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntryMeta & { readonly contentHash: string | null }>, AppError>> {
        const result = new Map<string, VfsEntryMeta & { readonly contentHash: string | null }>();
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
                const rows = await this.tdbcTemplate.query<VfsEntryMetaRow & { content_hash: string | null }>(VfsEntrySql.findEntryHeadersByPaths, { paths: chunk });
                for (const row of rows) {
                    const meta = this.toEntryMeta(row);
                    if (!meta.ok) return Result.err(meta.error);
                    result.set(String(row.path), { ...meta.value, contentHash: Coerce.nullableText(row.content_hash) });
                }
            }
        }
        return Result.ok(result);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.findByPath 端口方法；内联会把点查 SQL 搬进调用层。 */
    async findByPath(path: string): Promise<Result<VfsEntry | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<VfsEntryMetaRow & { entry_id: number; content_hash: string | null }>(VfsEntrySql.findByPath, { path: resolved.value });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        const row = rows[0]!;
        const entryKind: VfsEntryKind = row.entry_kind === "directory" ? "directory" : "file";
        const meta = this.toEntryMeta(row);
        if (!meta.ok) return Result.err(meta.error);
        return Result.ok({
            entryId: Number(row.entry_id),
            path: String(row.path),
            contentHash: Coerce.nullableText(row.content_hash),
            version: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
            entryKind,
            rule: meta.value.rule,
        });
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.findContentHash 端口方法；内联会把点查 SQL 搬进调用层。 */
    async findContentHash(path: string): Promise<Result<string | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rows = await this.tdbcTemplate.query<{ content_hash: string | null; entry_kind: string; mtime_ms: number }>(VfsEntrySql.findContentHash, { path: normalized });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        const row = rows[0]!;
        if (row.entry_kind === "directory") {
            return Result.ok(null);
        }
        return Result.ok(Coerce.nullableText(row.content_hash));
    }

    /** nm-style: keep-public — VfsEntryPort 端口方法（vfs-entry.port.ts:49）；rollback-flow.manager 经端口调用，内联会把分块查询搬进调用层。 */
    async findContentHashesByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, string | null>, AppError>> {
        const result = new Map<string, string | null>();
        if (paths.length === 0) {
            return Result.ok(result);
        }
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
            const rows = await this.tdbcTemplate.query<{ path: string; content_hash: string | null; entry_kind: string }>(VfsEntrySql.findContentHashesByPaths, { paths: chunk });
            for (const row of rows) {
                const path = String(row.path);
                if (row.entry_kind === "directory") {
                    result.set(path, null);
                } else {
                    result.set(path, Coerce.nullableText(row.content_hash));
                }
            }
        }
        for (const path of normalized) {
            if (!result.has(path)) {
                result.set(path, null);
            }
        }
        return Result.ok(result);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.findContentSizeByPath 端口方法；内联会把大小探测 SQL 搬进调用层。 */
    async findContentSizeByPath(path: string): Promise<Result<VfsContentSize | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        // 只取长度不解正文：新表无 content 列，正文全部经 content_hash 走 ContentStore；
        // mtime 随点查行带回供占位块渲染真实时间（CR-1：避免 1970 假时间戳入提示词）
        const rows = await this.tdbcTemplate.query<{ content_hash: string | null; entry_kind: string; mtime_ms: number }>(VfsEntrySql.findContentHash, { path: normalized });
        if (rows.length === 0) {
            return Result.ok(null);
        }
        const row = rows[0]!;
        if (row.entry_kind === "directory") {
            return Result.ok(null);
        }
        // 与 resolveActiveFilePlainContent 的解正文顺序对齐：content_hash 优先取 blob
        // 压缩侧字节（明文下界），保证探测到的大小与真实读取路径同源一致
        const contentHash = Coerce.nullableText(row.content_hash);
        if (contentHash == null || contentHash.length === 0) {
            return Result.ok(null);
        }
        const blobRows = await this.tdbcTemplate.query<{ byte_len: number }>(VfsContentStoreSql.findContentSizeByPathBlobBytes, { contentHash });
        if (blobRows.length === 0) {
            return Result.ok(null);
        }
        return Result.ok({
            kind: "blobCompressedBytes",
            size: Number(blobRows[0]!.byte_len),
            mtimeMs: Number(row.mtime_ms),
        });
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.insertWithContentHash 端口方法；内联会把 INSERT SQL 搬进调用层。 */
    async insertWithContentHash(path: string, contentHash: string): Promise<Result<{ version: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const mtimeMs = Date.now();
        const version = 1;
        await this.tdbcTemplate.execute(VfsEntrySql.insertFileEntry, { path: normalized, contentHash, headVersion: version, mtimeMs });
        return Result.ok({ version });
    }

    async insertAtVersion(path: string, contentHash: string, version: number): Promise<Result<{ version: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const mtimeMs = Date.now();
        await this.tdbcTemplate.execute(VfsEntrySql.insertFileEntry, { path: normalized, contentHash, headVersion: version, mtimeMs });
        return Result.ok({ version });
    }

    async insertDirectory(path: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const mtimeMs = Date.now();
        await this.tdbcTemplate.execute(VfsEntrySql.insertDirectoryEntry, { path: normalized, mtimeMs });
        return Result.ok(undefined);
    }

    /** 按路径复活 entry 行：entry_id 由 AUTOINCREMENT 新分配（恢复一律按路径进行，
     * 新模型下 entry_id 不再被检查点/历史引用）。
     * nm-style: keep-public — VfsEntryPort 端口方法（vfs-entry.port.ts:78）；revive-deleted-entry.manager 经端口调用，内联会把 SQL 搬进调用层。 */
    async reviveEntryAtVersion(input: { path: string; contentHash: string; headVersion: number; mtimeMs: number }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        await this.tdbcTemplate.execute(VfsEntrySql.reviveEntryAtPath, {
            path: normalized,
            contentHash: input.contentHash,
            headVersion: input.headVersion,
            mtimeMs: input.mtimeMs,
        });
        return Result.ok(undefined);
    }

    async updateWithContentHash(path: string, contentHash: string, nextVersion: number): Promise<Result<{ version: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const mtimeMs = Date.now();

        const result = await this.tdbcTemplate.execute(VfsEntrySql.updateHead, { path: normalized, contentHash, headVersion: nextVersion, mtimeMs });
        if (result.changes === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
        }

        const rows = await this.tdbcTemplate.query<{ head_version: number }>(VfsEntrySql.selectHeadVersionByPath, { path: normalized });
        return Result.ok({ version: Number(rows[0]!.head_version) });
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.setHeadContentHash 端口方法；内联会把头指针更新 SQL 搬进调用层。 */
    async setHeadContentHash(path: string, input: { version: number; contentHash: string | null; mtimeMs: number }): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const existing = await this.tdbcTemplate.query<{ head_version: number }>(VfsEntrySql.selectHeadVersionByPath, { path: normalized });

        if (existing.length > 0) {
            await this.tdbcTemplate.execute(VfsEntrySql.updateHead, {
                path: normalized,
                contentHash: input.contentHash,
                headVersion: input.version,
                mtimeMs: input.mtimeMs,
            });
            return Result.ok(undefined);
        }

        await this.tdbcTemplate.execute(VfsEntrySql.insertFileEntry, {
            path: normalized,
            contentHash: input.contentHash,
            headVersion: input.version,
            mtimeMs: input.mtimeMs,
        });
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
        const existing = await this.tdbcTemplate.query<{ head_version: number }>(VfsEntrySql.selectHeadVersionByPath, { path: normalized });
        if (existing.length > 0) {
            await this.tdbcTemplate.execute(VfsEntrySql.updateContentHashAndMtime, { path: normalized, contentHash: input.contentHash, mtimeMs: input.mtimeMs });
            return Result.ok(undefined);
        }
        await this.tdbcTemplate.execute(VfsEntrySql.insertFileEntry, { path: normalized, contentHash: input.contentHash, headVersion: 0, mtimeMs: input.mtimeMs });
        return Result.ok(undefined);
    }

    async delete(path: string, options: { readonly recursive: boolean }): Promise<Result<number, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rangeEnd = subtreeRangeEnd(normalized);

        if (!options.recursive) {
            const childRows = await this.tdbcTemplate.query(VfsEntrySql.deleteChildProbe, { rootPath: normalized, rangeEnd });
            if (childRows.length > 0) {
                return Result.err(new AppError("VFS_DIRECTORY_NOT_EMPTY", { path: normalized, detail: `Directory not empty: ${normalized}` }));
            }

            const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteExact, { path: normalized });
            if (result.changes === 0) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
            }
            return Result.ok(result.changes);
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
        const entries = await this.listEntryMetaUnderPrefix(base);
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

    /** nm-style: keep-public — 实现 VfsEntryPort.listAllPaths 端口方法；内联会把查询 SQL 搬进调用层。 */
    async listAllPaths(): Promise<Result<string[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ path: string; entry_kind: string }>(VfsEntrySql.listSubtree, { rootPath: "/", rangeEnd: subtreeRangeEnd("/") });
        return Result.ok(rows.filter((row) => row.entry_kind === "file").map((row) => String(row.path)));
    }

    async listDirectoryPathsUnderPrefix(pathPrefix: string): Promise<Result<string[], AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<{ path: string }>(VfsEntrySql.listDirectoryPathsUnderSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.map((row) => String(row.path)));
    }

    async listFileContentsUnderSubtree(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; content: string }>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<{ path: string; encoding: string; bytes: SqlValue }>(VfsEntrySql.listFileContentsUnderSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return this.decodeFileContentRows(rows);
    }

    async listFileContentsByPaths(paths: ReadonlyArray<string>): Promise<Result<ReadonlyArray<{ path: string; content: string }>, AppError>> {
        const contents: Array<{ path: string; content: string }> = [];
        if (paths.length === 0) {
            return Result.ok(contents);
        }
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
            const rows = await this.tdbcTemplate.query<{ path: string; encoding: string; bytes: SqlValue }>(VfsEntrySql.listFileContentsByPaths, { paths: chunk });
            const decoded = this.decodeFileContentRows(rows);
            if (!decoded.ok) return Result.err(decoded.error);
            contents.push(...decoded.value);
        }
        return Result.ok(contents);
    }

    /** 文件行 JOIN 正文 blob 的查询结果 → 明文（子树范围与按路径 IN 两条导出语句共用）。 */
    private decodeFileContentRows(rows: ReadonlyArray<{ path: string; encoding: string; bytes: SqlValue }>): Result<Array<{ path: string; content: string }>, AppError> {
        const contents: Array<{ path: string; content: string }> = [];
        for (const row of rows) {
            const encoding = String(row.encoding);
            const compressed = ZlibCodec.decodeCompressedBytes(encoding, row.bytes, "vfs_content_blob.bytes");
            if (!compressed.ok) {
                return Result.err(compressed.error);
            }
            const plainUtf8 = ZlibCodec.decompress(compressed.value);
            if (!plainUtf8.ok) {
                return Result.err(plainUtf8.error);
            }
            contents.push({ path: String(row.path), content: new TextDecoder().decode(plainUtf8.value) });
        }
        return Result.ok(contents);
    }

    async listEntryMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<VfsEntryMeta>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        return this.toEntryMetaAll(await this.tdbcTemplate.query<VfsEntryMetaRow>(VfsEntrySql.listSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) }));
    }

    async listEntryMetaByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntryMeta>, AppError>> {
        return this.toEntryMetaAll(await this.tdbcTemplate.query<VfsEntryMetaRow>(VfsEntrySql.listByParent, { parentPath }));
    }

    private toEntryMetaAll(rows: ReadonlyArray<VfsEntryMetaRow>): Result<VfsEntryMeta[], AppError> {
        const metas: VfsEntryMeta[] = [];
        for (const row of rows) {
            const meta = this.toEntryMeta(row);
            if (!meta.ok) {
                return Result.err(meta.error);
            }
            metas.push(meta.value);
        }
        return Result.ok(metas);
    }

    /** 元信息行 → 元信息：规则原文在这里解析成对象，损坏时返回错误。 */
    private toEntryMeta(row: VfsEntryMetaRow): Result<VfsEntryMeta, AppError> {
        const kind: VfsEntryKind = row.entry_kind === "directory" ? "directory" : "file";
        const rule = VfsRuleCodec.parse(kind, Coerce.nullableText(row.rule_json));
        if (!rule.ok) {
            return Result.err(rule.error);
        }
        return Result.ok({ path: String(row.path), kind, mtimeMs: Number(row.mtime_ms), version: Number(row.head_version), rule: rule.value });
    }

    async updateRuleJson(path: string, ruleJson: string | null): Promise<Result<boolean, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const changed = await this.tdbcTemplate.execute(VfsEntrySql.updateRuleJson, { path: resolved.value, ruleJson });
        return Result.ok(changed.changes > 0);
    }

    async updateMeta(path: string, changes: VfsEntryMetaChanges): Promise<Result<boolean, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const target = resolved.value;
        let changed = 0;
        if (changes.rule != null) {
            changed += (await this.tdbcTemplate.execute(VfsEntrySql.updateRuleJson, { path: target, ruleJson: VfsRuleCodec.serialize(changes.rule) })).changes;
        }
        if (changes.version !== undefined) {
            changed += (await this.tdbcTemplate.execute(VfsEntrySql.updateHeadVersion, { path: target, headVersion: changes.version })).changes;
        }
        if (changes.mtimeMs !== undefined) {
            changed += (await this.tdbcTemplate.execute(VfsEntrySql.updateMtimeMs, { path: target, mtimeMs: changes.mtimeMs })).changes;
        }
        return Result.ok(changed > 0);
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.listDirectoryMetaUnderPrefix 端口方法；内联会把前缀扫描 SQL 搬进调用层。 */
    async listDirectoryMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; mtimeMs: number }>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<{ path: string; entry_kind: string; mtime_ms: number }>(VfsEntrySql.listSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.filter((row) => row.entry_kind === "directory").map((row) => ({
            path: String(row.path),
            mtimeMs: Number(row.mtime_ms),
        })));
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.listFileMetaUnderPrefix 端口方法；内联会把前缀扫描 SQL 搬进调用层。 */
    async listFileMetaUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ path: string; mtimeMs: number }>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<{ path: string; entry_kind: string; mtime_ms: number }>(VfsEntrySql.listSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.filter((row) => row.entry_kind === "file").map((row) => ({
            path: String(row.path),
            mtimeMs: Number(row.mtime_ms),
        })));
    }

    /** nm-style: keep-public — 实现 VfsEntryPort.computeEntrySignature 端口方法；内联会把聚合签名 SQL 搬进调用层。 */
    async computeEntrySignature(): Promise<Result<string, AppError>> {
        const rows = await this.tdbcTemplate.query<{ path: string; head_version: number; mtime_ms: number }>(VfsEntrySql.listSubtree, { rootPath: "/", rangeEnd: subtreeRangeEnd("/") });
        // 全树有序聚合签名（原 SQL 的 count + group_concat 形态的应用层等价）：
        // listSubtree 按 path 排序使拼接顺序确定；不过滤 entry_kind（mkdir 空目录
        // 也必须改变签名）；count 天然隔离拼接歧义（不同行数的集合必不同串）。
        const sig = rows.map((row) => `${String(row.path)}:${Number(row.head_version)}:${Number(row.mtime_ms)}`).join(String.fromCharCode(31));
        return Result.ok(`${rows.length}|${sig}`);
    }

    async listFileHeadsUnderPrefix(pathPrefix: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; headVersion: number; mtimeMs: number }>, AppError>> {
        const base = Path.stripTrailingSlash(pathPrefix);
        const rows = await this.tdbcTemplate.query<{ entry_id: number; path: string; head_version: number; mtime_ms: number }>(VfsEntrySql.listFileHeadsUnderSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.map((row) => ({
            entryId: Number(row.entry_id),
            path: String(row.path),
            headVersion: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
        })));
    }

    async scanFileEntriesWithMeta(pathPrefix?: string): Promise<Result<ReadonlyArray<{ entryId: number; path: string; contentHash: string | null; headVersion: number; mtimeMs: number; ruleJson: string | null }>, AppError>> {
        // 无前缀 = 全树扫描（rootPath='/'、rangeEnd=succ('/')），与带前缀共用同一条范围语句。
        const resolved = Path.normalize(pathPrefix ?? "/");
        if (!resolved.ok) return Result.err(resolved.error);
        const base = resolved.value;
        const rows = await this.tdbcTemplate.query<{ entry_id: number; path: string; content_hash: string | null; head_version: number; mtime_ms: number; rule_json: string | null }>(VfsEntrySql.listFileHeadsUnderSubtree, { rootPath: base, rangeEnd: subtreeRangeEnd(base) });
        return Result.ok(rows.map((r) => ({
            entryId: r.entry_id,
            path: r.path,
            contentHash: Coerce.nullableText(r.content_hash),
            headVersion: r.head_version,
            mtimeMs: r.mtime_ms,
            ruleJson: Coerce.nullableText(r.rule_json),
        })));
    }

    async findExistingPaths(paths: ReadonlyArray<string>): Promise<Result<Set<string>, AppError>> {
        const result = new Set<string>();
        if (paths.length === 0) {
            return Result.ok(result);
        }
        const normalizedValues: string[] = [];
        for (const p of paths) {
            const resolved = Path.normalize(p);
            if (!resolved.ok) return Result.err(resolved.error);
            normalizedValues.push(resolved.value);
        }
        const normalized = [...new Set(normalizedValues)];
        const chunkSize = 200;
        for (let offset = 0; offset < normalized.length; offset += chunkSize) {
            const chunk = normalized.slice(offset, offset + chunkSize);
            const rows = await this.tdbcTemplate.query<{ path: string }>(VfsEntrySql.findExistingPaths, { paths: chunk });
            for (const row of rows) {
                result.add(String(row.path));
            }
        }
        return Result.ok(result);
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
