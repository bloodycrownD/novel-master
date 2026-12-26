/**
 * SQLite implementation of {@link VfsRevisionPort}.
 *
 * 统一路径与全局发号形态：版本按全局 `version`（WITHOUT ROWID 主键）寻址、版本行直接记 `path`；
 * 查询走 `queryByParams` 动态语句，删除走 `deleteByParams` 可选条件语句。
 *
 * @module domain/repo/vfs/sqlite-vfs-revision.repository
 */

import {BaseRepository} from "../../common/base.repository.js";
import {Coerce} from "@/api/common/util/coerce.js";
import type {VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus} from "../../../model/vfs/vfs-revision.js";
import type {VfsRevisionCopyQuery, VfsRevisionDeleteQuery, VfsRevisionInsertInput, VfsRevisionMaxVersionQuery, VfsRevisionPort, VfsRevisionQuery} from "../port/vfs-revision.port.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {Path} from "@/api/common/util/path.js";
import {assert} from "@/api/common/util/assert.js";
import {VfsRevisionSql} from "@/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";

type RevisionRow = {
    readonly version: number | string;
    readonly path: string;
    readonly content_hash: string | null;
    readonly status: string;
    readonly mtime_ms: number | string;
    readonly source: string;
};

/** 版本复制临时映射（旧号 → 新号；同一连接跨事务可能残留，用时先清）。 */
const DROP_REVISION_COPY_MAP_SQL = "DROP TABLE IF EXISTS temp.tmp_vfs_revision_copy_map";
const LIST_REVISION_COPY_MAP_SQL = "SELECT old_version, new_version FROM temp.tmp_vfs_revision_copy_map";
const CREATE_REVISION_COPY_MAP_SQL = "CREATE TEMP TABLE temp.tmp_vfs_revision_copy_map (old_version INTEGER PRIMARY KEY, new_version INTEGER NOT NULL)";

/** 版本行 → VfsRevision（来源只认智能体，其余含存量旧值按用户）。 */
function rowToRevision(row: RevisionRow): VfsRevision {
    const status: VfsRevisionStatus = String(row.status) === "deleted" ? "deleted" : "active";
    const source: VfsRevisionSource = String(row.source) === "agent" ? "agent" : "user";
    return {version: Number(row.version), path: String(row.path), status, mtimeMs: Number(row.mtime_ms), source, contentHash: Coerce.nullableText(row.content_hash)};
}

/** TDBC-backed vfs_revision repository（append-only）。 */
export class SqliteVfsRevisionRepository extends BaseRepository implements VfsRevisionPort {
    async queryMaxVersion(query?: VfsRevisionMaxVersionQuery): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ max_version: number | null }>(VfsRevisionSql.queryMaxVersion, {rootPath: query?.rootPath, rangeEnd: query?.rangeEnd});
        return Result.ok(Number(rows[0]?.max_version ?? 0));
    }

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
                rows.push([input.version, resolved.value, contentHash, input.status, input.mtimeMs, input.source]);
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
            const rows = await this.tdbcTemplate.query<RevisionRow>(VfsRevisionSql.queryByParams, {path, version: query.version, pairs: query.pairs});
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
            const rows = await this.tdbcTemplate.query<RevisionRow>(VfsRevisionSql.queryLatestByPaths, {paths: normalized});
            for (const row of rows) {
                const revision = rowToRevision(row);
                result.set(revision.path, {version: revision.version, status: revision.status, contentHash: revision.contentHash, mtimeMs: revision.mtimeMs, source: revision.source});
            }
        }
        return Result.ok(result);
    }

    async copyByPrefix(query: VfsRevisionCopyQuery): Promise<Result<ReadonlyMap<number, number>, AppError>> {
        const fromResolved = Path.normalize(query.fromPrefix);
        if (!fromResolved.ok) return Result.err(fromResolved.error);
        const toResolved = Path.normalize(query.toPrefix);
        if (!toResolved.ok) return Result.err(toResolved.error);
        const fromPrefix = fromResolved.value;
        const toPrefix = toResolved.value;
        const fromRangeEnd = Path.subtreeRangeEnd(fromPrefix);
        await this.tdbcTemplate.execute(DROP_REVISION_COPY_MAP_SQL, {});
        await this.tdbcTemplate.execute(CREATE_REVISION_COPY_MAP_SQL, {});
        await this.tdbcTemplate.execute(VfsRevisionSql.insertCopyMap, {fromPrefix, rangeEnd: fromRangeEnd});
        await this.tdbcTemplate.execute(VfsRevisionSql.copyByPrefix, {fromPrefix, toPrefix, rangeEnd: fromRangeEnd});
        await this.tdbcTemplate.execute(VfsRevisionSql.updateHeadVersionFromCopyMap, {fromPrefix, toPrefix, fromRangeEnd, toRangeEnd: Path.subtreeRangeEnd(toPrefix)});
        const mapped = await this.tdbcTemplate.query<{ old_version: number; new_version: number }>(LIST_REVISION_COPY_MAP_SQL, {});
        await this.tdbcTemplate.execute(DROP_REVISION_COPY_MAP_SQL, {});
        return Result.ok(new Map(mapped.map((row) => [Number(row.old_version), Number(row.new_version)] as const)));
    }

    async deleteByParams(query: VfsRevisionDeleteQuery): Promise<Result<number, AppError>> {
        let path: string | undefined;
        if (query.path !== undefined) {
            const resolved = Path.normalize(query.path);
            if (!resolved.ok) return Result.err(resolved.error);
            path = resolved.value;
        }
        if (query.versions === undefined || query.versions.length !== 0) {
            const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteByParams, {path, afterVersion: query.afterVersion, rootPath: query.rootPath, rangeEnd: query.rangeEnd, versions: query.versions});
            return Result.ok(Number(result.changes));
        }
        return Result.ok(0);
    }
}
