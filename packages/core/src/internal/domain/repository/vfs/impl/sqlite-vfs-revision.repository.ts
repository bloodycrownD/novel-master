/**
 * SQLite implementation of {@link VfsRevisionPort}.
 *
 * 复合主键 `(path, version)` 形态：版本号新写入为 UUID 字符串，存量老行读侧 String 化；
 * 查询 / 排序按隐式 rowid 创建序（读出为 seq），不拿版本号比大小；时间倒流的截断点例外——版本号按生成时间递增，比大小即比先后。
 * 查询走 `queryByParams` 动态语句，删除走 `deleteByParams` 可选条件语句。
 *
 * @module domain/repo/vfs/sqlite-vfs-revision.repository
 */

import { BaseRepository } from "../../common/base.repository.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus } from "../../../model/vfs/vfs-revision.js";
import type { VfsRevisionCopyQuery, VfsRevisionDeleteQuery, VfsRevisionInsertInput, VfsRevisionPort, VfsRevisionQuery, VfsRevisionRangeQuery, VfsRevisionRewindQuery } from "../port/vfs-revision.port.js";
import type { Row } from "@/api/driver/tdbc.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { assert } from "@/api/common/util/assert.js";
import { VfsRevisionSql } from "@/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";

type RevisionRow = {
    readonly version: string | number;
    readonly path: string;
    readonly content_hash: string | null;
    readonly status: string;
    readonly mtime_ms: number | string;
    readonly source: string;
    readonly seq: number | string;
};

/** 版本行 → VfsRevision（版本号统一 String 化；来源只认智能体，其余含存量旧值按用户）。 */
function rowToRevision(row: RevisionRow): VfsRevision {
    const status: VfsRevisionStatus = String(row.status) === "deleted" ? "deleted" : "active";
    const source: VfsRevisionSource = String(row.source) === "agent" ? "agent" : "user";
    return {
        version: String(row.version),
        path: String(row.path),
        status,
        mtimeMs: Number(row.mtime_ms),
        source,
        contentHash: Coerce.nullableText(row.content_hash),
        seq: Number(row.seq),
    };
}

/** TDBC-backed vfs_revision repository（append-only）。 */
export class SqliteVfsRevisionRepository extends BaseRepository implements VfsRevisionPort {
    async insert(input: VfsRevisionInsertInput): Promise<Result<void, AppError>>;
    async insert(inputs: ReadonlyArray<VfsRevisionInsertInput>): Promise<Result<void, AppError>>;
    async insert(inputOrInputs: VfsRevisionInsertInput | ReadonlyArray<VfsRevisionInsertInput>): Promise<Result<void, AppError>> {
        const inputs: ReadonlyArray<VfsRevisionInsertInput> = Array.isArray(inputOrInputs) ? inputOrInputs : [inputOrInputs as VfsRevisionInsertInput];
        if (inputs.length > 0) {
            const rows: unknown[][] = [];
            for (const input of inputs) {
                const resolved = Path.normalize(input.path);
                assert(resolved.ok, `[invariant] revision insert path invalid: ${input.path}`);
                const contentHash = input.status === "active" && input.contentHash != null && input.contentHash.length > 0 ? input.contentHash : null;
                rows.push([String(input.version), resolved.value, contentHash, input.status, input.mtimeMs, input.source]);
            }
            await this.tdbcTemplate.insertMultiValues(VfsRevisionSql.insert, rows);
        }
        return Result.ok(undefined);
    }

    async queryByParams(query: VfsRevisionQuery): Promise<Result<ReadonlyArray<VfsRevision>, AppError>> {
        let path: string | undefined;
        if (query.path !== undefined) {
            const resolved = Path.normalize(query.path);
            if (!resolved.ok) return Result.err(resolved.error);
            path = resolved.value;
        }
        if (query.pairs === undefined || query.pairs.length !== 0) {
            const version = query.version === undefined ? undefined : String(query.version);
            const pairs = query.pairs?.map((pair) => ({ path: pair.path, version: String(pair.version) }));
            const rows = await this.tdbcTemplate.query<RevisionRow>(VfsRevisionSql.queryByParams, { path, version, pairs });
            return Result.ok(rows.map(rowToRevision));
        }
        return Result.ok([]);
    }

    async queryLatestByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsRevisionHistoryEntry>, AppError>> {
        const result = new Map<string, VfsRevisionHistoryEntry>();
        if (paths.length > 0) {
            const normalizedPaths = Result.collect(paths.map((path) => Path.normalize(path)));
            if (!normalizedPaths.ok) return Result.err(normalizedPaths.error);
            const normalized = [...new Set(normalizedPaths.value)];
            const rows = await this.tdbcTemplate.query<RevisionRow>(VfsRevisionSql.queryLatestByPaths, { paths: normalized });
            for (const row of rows) {
                const revision = rowToRevision(row);
                result.set(revision.path, { version: revision.version, status: revision.status, contentHash: revision.contentHash, mtimeMs: revision.mtimeMs, source: revision.source });
            }
        }
        return Result.ok(result);
    }

    async queryMaxVersionInRange(query: VfsRevisionRangeQuery): Promise<Result<string | null, AppError>> {
        const rows = await this.tdbcTemplate.query<Row>(VfsRevisionSql.queryMaxVersionInRange, { rootPath: query.rootPath, rangeEnd: query.rangeEnd });
        const value = rows[0] == null ? null : Object.values(rows[0])[0];
        return Result.ok(value == null ? null : String(value));
    }

    async copyByPrefix(query: VfsRevisionCopyQuery): Promise<Result<number, AppError>> {
        const fromResolved = Path.normalize(query.fromPrefix);
        if (!fromResolved.ok) return Result.err(fromResolved.error);
        const toResolved = Path.normalize(query.toPrefix);
        if (!toResolved.ok) return Result.err(toResolved.error);
        const fromPrefix = fromResolved.value;
        const toPrefix = toResolved.value;
        const result = await this.tdbcTemplate.execute(VfsRevisionSql.copyByPrefix, { fromPrefix, toPrefix, rangeEnd: Path.subtreeRangeEnd(fromPrefix) });
        return Result.ok(Number(result.changes));
    }

    async deleteByParams(query: VfsRevisionDeleteQuery): Promise<Result<number, AppError>> {
        const versions = query.versions !== undefined && query.versions.length !== 0 ? query.versions.map((version) => String(version)) : undefined;
        const pairs = query.pairs !== undefined && query.pairs.length !== 0 ? query.pairs.map((pair) => ({ path: pair.path, version: String(pair.version) })) : undefined;
        if (query.rootPath === undefined && query.rangeEnd === undefined && versions === undefined && pairs === undefined) {
            return Result.ok(0);
        }
        const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteByParams, {
            rootPath: query.rootPath,
            rangeEnd: query.rangeEnd,
            versions,
            pairs,
        });
        return Result.ok(Number(result.changes));
    }

    async deleteAfterVersion(query: VfsRevisionRewindQuery): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteAfterVersion, { rootPath: query.rootPath, rangeEnd: query.rangeEnd, cutVersion: String(query.cutVersion) });
        return Result.ok(Number(result.changes));
    }

    async updatePath(from: string, to: string): Promise<Result<void, AppError>> {
        const resolvedFrom = Path.normalize(from);
        if (!resolvedFrom.ok) {
            return Result.err(resolvedFrom.error);
        }
        const resolvedTo = Path.normalize(to);
        if (!resolvedTo.ok) {
            return Result.err(resolvedTo.error);
        }
        await this.tdbcTemplate.execute(VfsRevisionSql.updatePath, { from: resolvedFrom.value, to: resolvedTo.value });
        return Result.ok(undefined);
    }

    async updatePathByPrefix(from: string, to: string): Promise<Result<void, AppError>> {
        const resolvedFrom = Path.normalize(from);
        if (!resolvedFrom.ok) {
            return Result.err(resolvedFrom.error);
        }
        const resolvedTo = Path.normalize(to);
        if (!resolvedTo.ok) {
            return Result.err(resolvedTo.error);
        }
        await this.tdbcTemplate.execute(VfsRevisionSql.updatePathByPrefix, { from: resolvedFrom.value, to: resolvedTo.value, rangeEnd: Path.subtreeRangeEnd(resolvedFrom.value) });
        return Result.ok(undefined);
    }
}
