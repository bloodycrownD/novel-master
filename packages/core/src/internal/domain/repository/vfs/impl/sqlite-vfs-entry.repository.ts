/**
 * SQLite implementation of {@link VfsEntryPort}.
 *
 * 全树统一路径：读写经动态 `list` / `insert` / `update` / `updateByPaths` / `deleteBy`
 * 语句完成；`parent_path` 在写入语句内按路径表达式派生，范围上界由 {@link Path.subtreeRangeEnd} 算出。
 *
 * @module domain/repo/vfs/sqlite-vfs-entry.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseRepository } from "../../common/base.repository.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Path } from "@/api/common/util/path.js";
import type { VfsEntry, VfsEntryKind } from "../../../model/vfs/vfs-entry.js";
import type { VfsContentIssue, VfsEntryCopyQuery, VfsEntryDeleteQuery, VfsEntryInsertInput, VfsEntryPort, VfsEntryUpdate, VfsHeadUpdate } from "../port/vfs-entry.port.js";
import { VfsEntrySql } from "@/internal/generated/sql/vfs/vfs_entry.mapper.generated.js";

/** list 读出的条目行（列名即库里的列名）。 */
type VfsEntryRow = { entry_id: number; path: string; entry_kind: string; content_hash: string | null; head_version: number; mtime_ms: number; rule_json: string | null };

/** TDBC-backed vfs_entry repository。 */
export class SqliteVfsEntryRepository extends BaseRepository implements VfsEntryPort {
    async queryByPath(path: string): Promise<Result<VfsEntry | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { path: resolved.value });
        if (rows.length === 0) return Result.ok(null);
        return Result.ok(this.toEntry(rows[0]!));
    }

    async queryByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsEntry>, AppError>> {
        const result = new Map<string, VfsEntry>();
        if (paths.length !== 0) {
            const normalized = Result.collect(paths.map((path) => Path.normalize(path)));
            if (!normalized.ok) {
                return Result.err(normalized.error);
            }
            const unique = [...new Set(normalized.value)];
            const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { paths: unique });
            for (const row of rows) {
                const entry = this.toEntry(row);
                result.set(entry.path, entry);
            }
        }
        return Result.ok(result);
    }

    async queryByParent(parentPath: string): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { parentPath });
        return Result.ok(rows.map((row) => this.toEntry(row)));
    }

    async queryByPrefix(pathPrefix: string, entryKind?: VfsEntryKind): Promise<Result<ReadonlyArray<VfsEntry>, AppError>> {
        const resolved = Path.normalize(pathPrefix);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: resolved.value, rangeEnd: Path.subtreeRangeEnd(resolved.value), entryKind });
        return Result.ok(rows.map((row) => this.toEntry(row)));
    }

    async copyByPrefix(query: VfsEntryCopyQuery): Promise<Result<number, AppError>> {
        const fromResolved = Path.normalize(query.fromPrefix);
        if (!fromResolved.ok) return Result.err(fromResolved.error);
        const toResolved = Path.normalize(query.toPrefix);
        if (!toResolved.ok) return Result.err(toResolved.error);
        const result = await this.tdbcTemplate.execute(VfsEntrySql.copyByPrefix, {
            fromPrefix: fromResolved.value,
            toPrefix: toResolved.value,
            rangeEnd: Path.subtreeRangeEnd(fromResolved.value),
        });
        return Result.ok(Number(result.changes));
    }

    async findContentIssueByPrefix(pathPrefix: string): Promise<Result<VfsContentIssue | null, AppError>> {
        const resolved = Path.normalize(pathPrefix);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<{ issue: string; path: string; content_hash: string | null }>(VfsEntrySql.findContentIssueByPrefix, {
            rootPath: resolved.value,
            rangeEnd: Path.subtreeRangeEnd(resolved.value),
        });
        const row = rows[0];
        if (row == null) return Result.ok(null);
        if (row.issue === "missing_hash") return Result.ok({ issue: "missing_hash", path: String(row.path), contentHash: null });
        return Result.ok({ issue: "missing_blob", path: String(row.path), contentHash: String(row.content_hash) });
    }

    async insert(input: VfsEntryInsertInput): Promise<Result<void, AppError>>;
    async insert(inputs: ReadonlyArray<VfsEntryInsertInput>): Promise<Result<void, AppError>>;
    async insert(inputOrInputs: VfsEntryInsertInput | ReadonlyArray<VfsEntryInsertInput>): Promise<Result<void, AppError>> {
        const inputs: ReadonlyArray<VfsEntryInsertInput> = Array.isArray(inputOrInputs) ? inputOrInputs : [inputOrInputs as VfsEntryInsertInput];
        if (inputs.length !== 0) {
            const now = Date.now();
            const paramsList: unknown[][] = [];
            for (const input of inputs) {
                const resolved = Path.normalize(input.path);
                if (!resolved.ok) return Result.err(resolved.error);
                paramsList.push([resolved.value, resolved.value, resolved.value, resolved.value, resolved.value, input.entryKind, input.contentHash ?? null, input.headVersion ?? 0, input.mtimeMs ?? now, input.ruleJson ?? null]);
            }
            await this.tdbcTemplate.batch(VfsEntrySql.insert, {}, paramsList);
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
                    return this.insert({
                        path: normalized,
                        entryKind: "file",
                        contentHash: changes.contentHash ?? null,
                        headVersion: changes.headVersion ?? 0,
                        mtimeMs: changes.mtimeMs ?? Date.now(),
                        ruleJson: changes.ruleJson ?? null,
                    });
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
        const result = await this.tdbcTemplate.execute(VfsEntrySql.update, { oldPrefix: oldBase, newPrefix: newBase, rangeEnd: Path.subtreeRangeEnd(oldBase) });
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
            await this.tdbcTemplate.execute(VfsEntrySql.updateByPaths, { rowsJson: JSON.stringify(normalized) });
        }
        return Result.ok(undefined);
    }

    async deleteByParams(query: VfsEntryDeleteQuery): Promise<Result<number, AppError>> {
        let paths: string[] | undefined;
        if (query.paths !== undefined) {
            const normalized = Result.collect(query.paths.map((path) => Path.normalize(path)));
            if (!normalized.ok) return Result.err(normalized.error);
            paths = normalized.value;
        }
        let rootPath: string | undefined;
        let rangeEnd: string | undefined;
        if (query.pathPrefix !== undefined) {
            const base = Path.stripTrailingSlash(query.pathPrefix);
            rootPath = base === "" ? "/" : base;
            rangeEnd = Path.subtreeRangeEnd(rootPath);
        }
        const pathList = paths != null && paths.length > 0 ? paths : undefined;
        if (pathList != null || rootPath != null) {
            const result = await this.tdbcTemplate.execute(VfsEntrySql.deleteByParams, { paths: pathList, rootPath, rangeEnd });
            return Result.ok(Number(result.changes));
        }
        return Result.ok(0);
    }

    async computeEntrySignature(): Promise<Result<string, AppError>> {
        const rows = await this.tdbcTemplate.query<VfsEntryRow>(VfsEntrySql.list, { rootPath: "/", rangeEnd: Path.subtreeRangeEnd("/") });
        const sig = rows.map((row) => `${String(row.path)}:${Number(row.head_version)}:${Number(row.mtime_ms)}`).join(String.fromCharCode(31));
        return Result.ok(`${rows.length}|${sig}`);
    }

    /** 条目行 → VfsEntry：规则只带列原文，不解析（解释与校验归规则管理器/调用方）。 */
    private toEntry(row: VfsEntryRow): VfsEntry {
        const entryKind: VfsEntryKind = row.entry_kind === "directory" ? "directory" : "file";
        return {
            entryId: Number(row.entry_id),
            path: String(row.path),
            contentHash: Coerce.nullableText(row.content_hash),
            version: Number(row.head_version),
            mtimeMs: Number(row.mtime_ms),
            entryKind,
            ruleJson: Coerce.nullableText(row.rule_json),
        };
    }
}
