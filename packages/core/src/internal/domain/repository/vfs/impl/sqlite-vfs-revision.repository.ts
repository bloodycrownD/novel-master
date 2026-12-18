/**
 * SQLite implementation of {@link VfsRevisionPort}.
 *
 * 统一路径与全局发号形态：版本按全局 `version`（WITHOUT ROWID 主键）寻址、
 * 版本行直接记 `path`；按 path 的查询走 idx_vfs_revision_path（不在 canonical
 * DDL，落点契约见 vfs.sql 头注释）。ref_count 账本与 (entry_id, version) 复合
 * 寻址的全部语句随统一路径重做删除。
 *
 * @module domain/repo/vfs/sqlite-vfs-revision.repository
 */

import {BaseRepository} from "../../common/base.repository.js";
import {Coerce} from "@/api/common/util/coerce.js";
import type {VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus} from "../../../model/vfs/vfs-revision.js";
import type {VfsRevisionAppendInput, VfsRevisionPathVersionPair, VfsRevisionPathVersionStatus, VfsRevisionPointerMeta, VfsRevisionPort} from "../port/vfs-revision.port.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {Path} from "@/api/common/util/path.js";
import {assert} from "@/api/common/util/assert.js";
import {VfsRevisionSql} from "@/internal/generated/sql/vfs/vfs_revision.mapper.generated.js";

/** deleteByVersions / findMetasByPathVersions 的 IN / OR 分块大小（避免单条语句过长）。 */
const REVISION_BATCH_CHUNK_SIZE = 100;

/** nm-style: keep-local — findMetaByPathAndVersion / findMetasByPathVersions 两 meta 查询共用的行装配。 */
function rowToPointerMeta(row: { status: string; content_hash: string | null }): VfsRevisionPointerMeta {
    return {status: String(row.status) === "deleted" ? "deleted" : "active", contentHash: Coerce.nullableText(row.content_hash)};
}

/** 来源列映射：只认智能体，其余（含存量旧值）按用户。 */
function rowToSource(value: unknown): VfsRevisionSource {
    return String(value) === "agent" ? "agent" : "user";
}

type RevisionRow = {
    readonly version: number | string;
    readonly path: string;
    readonly content_hash: string | null;
    readonly status: string;
    readonly mtime_ms: number | string;
    readonly source: string;
};


/**
 * TDBC-backed vfs_revision repository（append-only）。
 */
export class SqliteVfsRevisionRepository extends BaseRepository implements VfsRevisionPort {
    async selectMaxVersion(): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ max_version: number | null }>(VfsRevisionSql.selectMaxVersion, {});
        return Result.ok(Number(rows[0]?.max_version ?? 0));
    }

    async append(input: VfsRevisionAppendInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        // 调用方（写路径 / 播种 / rename 链）传本就是库内规范化的 path，此处失败属不变量破坏。
        assert(resolved.ok, `[invariant] revision append path invalid: ${input.path}`);
        const contentHash = input.status === "active" && input.contentHash != null && input.contentHash.length > 0 ? input.contentHash : null;
        await this.tdbcTemplate.execute(VfsRevisionSql.append, {version: input.version, path: resolved.value, contentHash, status: input.status, mtimeMs: input.mtimeMs, source: input.source});
        return Result.ok(undefined);
    }

    async appendMany(inputs: ReadonlyArray<VfsRevisionAppendInput>): Promise<Result<void, AppError>> {
        if (inputs.length > 0) {
            const rows: unknown[][] = [];
            for (const input of inputs) {
                const resolved = Path.normalize(input.path);
                // 调用方传本就是库内规范化的 path，此处失败属不变量破坏（与 append 同口径）。
                assert(resolved.ok, `[invariant] revision append path invalid: ${input.path}`);
                const contentHash = input.status === "active" && input.contentHash != null && input.contentHash.length > 0 ? input.contentHash : null;
                rows.push([input.version, resolved.value, contentHash, input.status, input.mtimeMs, input.source]);
            }
            await this.tdbcTemplate.insertMultiValues(VfsRevisionSql.appendMany, rows);
        }
        return Result.ok(undefined);
    }

    async findByPathAndVersion(path: string, version: number): Promise<Result<VfsRevision | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<RevisionRow>(VfsRevisionSql.findByPathAndVersion, {path: resolved.value, version});
        if (rows.length === 0) return Result.ok(null);
        const row = rows[0]!;
        const status: VfsRevisionStatus = String(row.status) === "deleted" ? "deleted" : "active";
        return Result.ok({version: Number(row.version), path: String(row.path), status, mtimeMs: Number(row.mtime_ms), source: rowToSource(row.source), contentHash: Coerce.nullableText(row.content_hash)});
    }

    /** nm-style: keep-public — 实现 VfsRevisionPort.findMetaByPathAndVersion 端口方法；内联会把点查 SQL 搬进调用层。 */
    async findMetaByPathAndVersion(path: string, version: number): Promise<Result<VfsRevisionPointerMeta | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<{ status: string; content_hash: string | null }>(VfsRevisionSql.findMetaByPathAndVersion, {path: resolved.value, version});
        return Result.ok(rows.length === 0 ? null : rowToPointerMeta(rows[0]!));
    }

    async findMetasByPathVersions(pairs: ReadonlyArray<VfsRevisionPathVersionPair>): Promise<Result<Map<string, VfsRevisionPointerMeta>, AppError>> {
        const result = new Map<string, VfsRevisionPointerMeta>();
        if (pairs.length === 0) {
            return Result.ok(result);
        }
        for (let offset = 0; offset < pairs.length; offset += REVISION_BATCH_CHUNK_SIZE) {
            const chunk = pairs.slice(offset, offset + REVISION_BATCH_CHUNK_SIZE);
            const rows = await this.tdbcTemplate.query<{ path: string; version: number; status: string; content_hash: string | null }>(VfsRevisionSql.findMetasByPathVersions, {pairs: chunk});
            for (const row of rows) {
                // map 键 = `${path}:${version}`（port 注释同源）。
                result.set(`${String(row.path)}:${Number(row.version)}`, rowToPointerMeta(row));
            }
        }
        return Result.ok(result);
    }

    async listByPath(path: string): Promise<Result<ReadonlyArray<VfsRevisionHistoryEntry>, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await this.tdbcTemplate.query<{ version: number; status: string; content_hash: string | null; mtime_ms: number; source: string }>(VfsRevisionSql.listByPath, {path: resolved.value});
        return Result.ok(rows.map((row) => ({
            version: Number(row.version),
            status: String(row.status) === "deleted" ? "deleted" : "active",
            contentHash: Coerce.nullableText(row.content_hash),
            mtimeMs: Number(row.mtime_ms),
            source: rowToSource(row.source),
        })));
    }

    async findLatestByPaths(paths: ReadonlyArray<string>): Promise<Result<Map<string, VfsRevisionHistoryEntry>, AppError>> {
        const result = new Map<string, VfsRevisionHistoryEntry>();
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
                const rows = await this.tdbcTemplate.query<{ path: string; version: number; status: string; content_hash: string | null; mtime_ms: number; source: string }>(VfsRevisionSql.findLatestByPaths, {paths: chunk});
                for (const row of rows) {
                    result.set(String(row.path), {
                        version: Number(row.version),
                        status: String(row.status) === "deleted" ? "deleted" : "active",
                        contentHash: Coerce.nullableText(row.content_hash),
                        mtimeMs: Number(row.mtime_ms),
                        source: rowToSource(row.source),
                    });
                }
            }
        }
        return Result.ok(result);
    }

    async maxVersionUnderPrefix(rootPath: string, rangeEnd: string): Promise<Result<number, AppError>> {
        const rows = await this.tdbcTemplate.query<{ max_version: number | null }>(VfsRevisionSql.maxVersionUnderPrefix, {rootPath, rangeEnd});
        return Result.ok(Number(rows[0]?.max_version ?? 0));
    }

    /** nm-style: keep-public — 实现 VfsRevisionPort 端口方法；回滚强制回退清版本的圈定口。 */
    async listVersionsUnderPrefix(rootPath: string, rangeEnd: string): Promise<Result<number[], AppError>> {
        const rows = await this.tdbcTemplate.query<{ version: number }>(VfsRevisionSql.listVersionsUnderPrefix, {rootPath, rangeEnd});
        return Result.ok(rows.map((row) => Number(row.version)));
    }

    async deleteByVersions(versions: ReadonlyArray<number>): Promise<Result<number, AppError>> {
        let deleted = 0;
        for (let offset = 0; offset < versions.length; offset += REVISION_BATCH_CHUNK_SIZE) {
            const chunk = versions.slice(offset, offset + REVISION_BATCH_CHUNK_SIZE);
            const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteByVersions, {versions: chunk});
            deleted += Number(result.changes);
        }
        return Result.ok(deleted);
    }

    async deleteVersionsAfter(path: string, version: number): Promise<Result<number, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteVersionsAfter, { path: resolved.value, version });
        return Result.ok(Number(result.changes));
    }

    async deleteUnderPrefix(rootPath: string, rangeEnd: string): Promise<Result<number, AppError>> {
        const result = await this.tdbcTemplate.execute(VfsRevisionSql.deleteUnderPrefix, {rootPath, rangeEnd});
        return Result.ok(Number(result.changes));
    }

    /** nm-style: keep-public — VfsRevisionPort 端口方法；version-cleanup 任务单点调用。 */
    async listAllPathVersions(): Promise<Result<ReadonlyArray<VfsRevisionPathVersionStatus>, AppError>> {
        const rows = await this.tdbcTemplate.query<{ version: number; path: string; status: string }>(VfsRevisionSql.listAllPathVersions, {});
        return Result.ok(rows.map((row) => ({ version: Number(row.version), path: String(row.path), status: String(row.status) === "deleted" ? "deleted" : "active" })));
    }
}
