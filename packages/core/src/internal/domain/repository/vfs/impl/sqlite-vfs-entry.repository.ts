/**
 * SQLite implementation of {@link VfsEntryPort}.
 *
 * 全树统一路径：读写经动态 `list` / `insert` / `insertBatch` / `update` / `updateByPaths` / `deleteBy`
 * 语句完成；`parent_path` 在写入语句内按路径表达式派生，范围上界由 {@link subtreeRangeEnd} 算出。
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
import type { VfsEntryInsertInput, VfsEntryPort, VfsEntryPrefixQuery, VfsEntryUpdate, VfsHeadUpdate } from "../port/vfs-entry.port.js";
import { VfsEntrySql } from "@/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";

/** 后继公式收敛在 {@link Path.subtreeRangeEnd}。 */
const subtreeRangeEnd = Path.subtreeRangeEnd;

/** list 读出的条目行（列名即库里的列名）。 */
type VfsEntryRow = { entry_id: number; path: string; entry_kind: string; content_hash: string | null; head_version: number; mtime_ms: number; rule_json: string | null };

/** TDBC-backed vfs_entry repository。 */
export class SqliteVfsEntryRepository extends BaseRepository implements VfsEntryPort {
    async queryByPath(path: string): Promise<Result<VfsEntry | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: resolved.value });
        if (rows.length === 0) return Result.ok(null);
        return this.toEntry(rows[0]!);
    }

    async queryByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntry>, AppError>> {
        const result = new Map<string, VfsEntry>();
        if (paths.length !== 0) {
            const normalized = Result.collect(paths.map((path) => Path.normalize(path)));
            if (!normalized.ok) {
                return Result.err(normalized.error);
            }
            const unique = [...new Set(normalized.value)];
            const chunkSize = 200;
            for (let offset = 0; offset < unique.length; offset += chunkSize) {
                const chunk = unique.slice(offset, offset + chunkSize);
                const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { paths: chunk });
                const entries = Result.collect(rows.map((row) => this.toEntry(row)));
                if (!entries.ok) {
                    return Result.err(entries.error);
                }
                for (const entry of entries.value) {
                    result.set(entry.path, entry);
                }
            }
        }
        return Result.ok(result);
    }

    async queryByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { parentPath });
        return Result.collect(rows.map((row) => this.toEntry(row)));
    }

    async queryByPrefix(query: VfsEntryPrefixQuery = {}): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        let base = "/";
        if (query.pathPrefix !== undefined) {
            const resolved = Path.normalize(query.pathPrefix);
            if (!resolved.ok) return Result.err(resolved.error);
            base = resolved.value;
        }
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: base, rangeEnd: subtreeRangeEnd(base), entryKind: query.entryKind });
        return Result.collect(rows.map((row) => this.toEntry(row)));
    }

    async insert(input: VfsEntryInsertInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        if (!resolved.ok) return Result.err(resolved.error);
        await this.tdbcTemplate.execute(VfsEntrySql.insert, {
            path: resolved.value,
            entryKind: input.entryKind,
            contentHash: input.contentHash ?? null,
            headVersion: input.headVersion ?? 0,
            mtimeMs: input.mtimeMs ?? Date.now(),
            ruleJson: input.ruleJson ?? null,
        });
        return Result.ok(undefined);
    }

    async insertBatch(inputs: ReadonlyArray<VfsEntryInsertInput>): Promise<Result<void, AppError>> {
        if (inputs.length !== 0) {
            const now = Date.now();
            const paramsList: unknown[][] = [];
            for (const input of inputs) {
                const resolved = Path.normalize(input.path);
                if (!resolved.ok) return Result.err(resolved.error);
                paramsList.push([resolved.value, resolved.value, resolved.value, resolved.value, resolved.value, input.entryKind, input.contentHash ?? null, input.headVersion ?? 0, input.mtimeMs ?? now, input.ruleJson ?? null]);
            }
            await this.tdbcTemplate.batch(VfsEntrySql.insertBatch, {}, paramsList);
        }
        return Result.ok(undefined);
    }

    async updateByPath(path: string, changes: VfsEntryUpdate): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        let newPath: string | undefined;
        if (changes.newPath !== undefined) {
            const resolvedNew = Path.normalize(changes.newPath);
            if (!resolvedNew.ok) return Result.err(resolvedNew.error);
            newPath = resolvedNew.value;
        }
        const hasChanges = newPath !== undefined || changes.contentHash !== undefined || changes.headVersion !== undefined || changes.mtimeMs !== undefined || changes.ruleJson !== undefined;
        if (hasChanges) {
            if (changes.insertIfMissing === true) {
                const existing = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: normalized });
                if (existing.length === 0) {
                    await this.tdbcTemplate.execute(VfsEntrySql.insert, {
                        path: normalized,
                        entryKind: "file",
                        contentHash: changes.contentHash ?? null,
                        headVersion: changes.headVersion ?? 0,
                        mtimeMs: changes.mtimeMs ?? Date.now(),
                        ruleJson: changes.ruleJson ?? null,
                    });
                    return Result.ok(undefined);
                }
            }
            const result = await this.tdbcTemplate.execute(VfsEntrySql.update, {
                path: normalized,
                newPath,
                ruleJson: changes.ruleJson,
                headVersion: changes.headVersion,
                mtimeMs: changes.mtimeMs,
                contentHash: changes.contentHash,
                fileOnly: changes.fileOnly,
            });
            if (result.changes === 0 && newPath !== undefined) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
            }
        }
        return Result.ok(undefined);
    }

    async updateByPrefix(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        const oldBase = Path.stripTrailingSlash(oldPrefix);
        const newBase = Path.stripTrailingSlash(newPrefix);
        const result = await this.tdbcTemplate.execute(VfsEntrySql.update, { oldPrefix: oldBase, newPrefix: newBase, rangeEnd: subtreeRangeEnd(oldBase) });
        if (result.changes === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: oldBase, detail: `Path not found: ${oldBase}` }));
        }
        return Result.ok(undefined);
    }

    async updateByPaths(inputs: ReadonlyArray<VfsHeadUpdate>): Promise<Result<void, AppError>> {
        if (inputs.length !== 0) {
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
                await this.tdbcTemplate.execute(VfsEntrySql.updateByPaths, { rows: chunk });
            }
        }
        return Result.ok(undefined);
    }

    async deleteByPath(path: string, options: { readonly recursive: boolean }): Promise<Result<number, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rangeEnd = subtreeRangeEnd(normalized);
        if (!options.recursive) {
            const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: normalized, rangeEnd, limit: 2 });
            if (!rows.some((row) => String(row.path) !== normalized)) {
                const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteBy, { path: normalized });
                if (result.changes === 0) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
                }
                return Result.ok(result.changes);
            }
            return Result.err(new AppError("VFS_DIRECTORY_NOT_EMPTY", { path: normalized, detail: `Directory not empty: ${normalized}` }));
        }
        const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteBy, { rootPath: normalized, rangeEnd });
        if (result.changes === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
        }
        return Result.ok(result.changes);
    }

    async deleteByPrefix(prefix: string): Promise<Result<number, AppError>> {
        const base = Path.stripTrailingSlash(prefix);
        const deletePath = base === "" ? "/" : base;
        const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteBy, { rootPath: deletePath, rangeEnd: subtreeRangeEnd(deletePath) });
        return Result.ok(result.changes);
    }

    async computeEntrySignature(): Promise<Result<string, AppError>> {
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: "/", rangeEnd: subtreeRangeEnd("/") });
        const sig = rows.map((row) => `${String(row.path)}:${Number(row.head_version)}:${Number(row.mtime_ms)}`).join(String.fromCharCode(31));
        return Result.ok(`${rows.length}|${sig}`);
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
}
