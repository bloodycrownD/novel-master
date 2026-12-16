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

import type {TdbcConnection} from "@/api/driver/tdbc.js";
import {SqlTemplateParser} from "@/internal/infra/sql-template/index.js";
import {TdbcTemplate} from "@/internal/infra/tdbc/logic/template-helper.js";
import {Coerce} from "@/api/common/coerce.js";
import {SqliteVfsContentStore, StoredContent} from "./sqlite-vfs-content-store.repository.js";
import type {VfsContentStore} from "../port/vfs-content-store.port.js";
import type {VfsRevision, VfsRevisionHistoryEntry, VfsRevisionSource, VfsRevisionStatus} from "../../../model/vfs/vfs-revision.js";
import type {VfsRevisionAppendInput, VfsRevisionPathVersionPair, VfsRevisionPointerMeta, VfsRevisionPort} from "../port/vfs-revision.port.js";
import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/either.js";
import {Path} from "@/api/common/path.js";
import {assert} from "@/api/common/assert.js";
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
 * TDBC-backed vfs_revision repository（append-only；正文经 ContentStore）。
 */
export class SqliteVfsRevisionRepository implements VfsRevisionPort {
    private readonly parser = new SqlTemplateParser();
    private readonly contentStore: VfsContentStore;

    constructor(private readonly conn: TdbcConnection, contentStore?: VfsContentStore) {
        this.contentStore = contentStore ?? new SqliteVfsContentStore(conn);
    }

    async selectMaxVersion(): Promise<number> {
        const rows = await TdbcTemplate.query<{ max_version: number | null }>(this.conn, this.parser, VfsRevisionSql.selectMaxVersion, {});
        return Number(rows[0]?.max_version ?? 0);
    }

    async append(input: VfsRevisionAppendInput): Promise<void> {
        const resolved = Path.normalize(input.path);
        // 调用方（写路径 / 播种 / rename 链）传本就是库内规范化的 path，此处失败属不变量破坏。
        assert(resolved.ok, `[invariant] revision append path invalid: ${input.path}`);
        let contentHash: string | null = null;
        if (input.status === "active") {
            if (input.contentHash != null && input.contentHash.length > 0) {
                contentHash = input.contentHash;
            } else if (input.content != null) {
                contentHash = await this.contentStore.put(input.content);
            }
        }
        await TdbcTemplate.execute(this.conn, this.parser, VfsRevisionSql.append, {version: input.version, path: resolved.value, contentHash, status: input.status, mtimeMs: input.mtimeMs, source: input.source});
    }

    async findByPathAndVersion(path: string, version: number): Promise<Result<VfsRevision | null, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return Result.err(resolved.error);
        const rows = await TdbcTemplate.query<RevisionRow>(this.conn, this.parser, VfsRevisionSql.findByPathAndVersion, {path: resolved.value, version});
        if (rows.length === 0) return Result.ok(null);
        // 行装配：status 收窄 + 正文经 ContentStore 解出（deleted 墓碑返回 null 正文）。
        const row = rows[0]!;
        const status: VfsRevisionStatus = String(row.status) === "deleted" ? "deleted" : "active";
        const contentHash = Coerce.nullableText(row.content_hash);
        const resolvedContent = status === "deleted" ? Result.ok(null) : await StoredContent.activeFile(this.contentStore, {content: null, contentHash});
        if (!resolvedContent.ok) return Result.err(resolvedContent.error);
        return Result.ok({version: Number(row.version), path: String(row.path), content: resolvedContent.value, status, mtimeMs: Number(row.mtime_ms), source: rowToSource(row.source), contentHash});
    }

    async findMetaByPathAndVersion(path: string, version: number): Promise<VfsRevisionPointerMeta | null> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return null;
        const rows = await TdbcTemplate.query<{ status: string; content_hash: string | null }>(this.conn, this.parser, VfsRevisionSql.findMetaByPathAndVersion, {path: resolved.value, version});
        return rows.length === 0 ? null : rowToPointerMeta(rows[0]!);
    }

    async findMetasByPathVersions(pairs: ReadonlyArray<VfsRevisionPathVersionPair>): Promise<Map<string, VfsRevisionPointerMeta>> {
        const result = new Map<string, VfsRevisionPointerMeta>();
        if (pairs.length === 0) {
            return result;
        }
        for (let offset = 0; offset < pairs.length; offset += REVISION_BATCH_CHUNK_SIZE) {
            const chunk = pairs.slice(offset, offset + REVISION_BATCH_CHUNK_SIZE);
            const rows = await TdbcTemplate.query<{ path: string; version: number; status: string; content_hash: string | null }>(this.conn, this.parser, VfsRevisionSql.findMetasByPathVersions, {pairs: chunk});
            for (const row of rows) {
                // map 键 = `${path}:${version}`（port 注释同源）。
                result.set(`${String(row.path)}:${Number(row.version)}`, rowToPointerMeta(row));
            }
        }
        return result;
    }

    async listByPath(path: string): Promise<ReadonlyArray<VfsRevisionHistoryEntry>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return [];
        const rows = await TdbcTemplate.query<{ version: number; status: string; content_hash: string | null; mtime_ms: number; source: string }>(this.conn, this.parser, VfsRevisionSql.listByPath, {path: resolved.value});
        return rows.map((row) => ({
            version: Number(row.version),
            status: String(row.status) === "deleted" ? "deleted" : "active",
            contentHash: Coerce.nullableText(row.content_hash),
            mtimeMs: Number(row.mtime_ms),
            source: rowToSource(row.source),
        }));
    }

    async maxVersionUnderPrefix(rootPath: string, rangeEnd: string): Promise<number> {
        const rows = await TdbcTemplate.query<{ max_version: number | null }>(this.conn, this.parser, VfsRevisionSql.maxVersionUnderPrefix, {rootPath, rangeEnd});
        return Number(rows[0]?.max_version ?? 0);
    }

    /** nm-style: keep-public — 实现 VfsRevisionPort 端口方法；回滚强制回退清版本的圈定口。 */
    async listVersionsUnderPrefix(rootPath: string, rangeEnd: string): Promise<number[]> {
        const rows = await TdbcTemplate.query<{ version: number }>(this.conn, this.parser, VfsRevisionSql.listVersionsUnderPrefix, {rootPath, rangeEnd});
        return rows.map((row) => Number(row.version));
    }

    async deleteByVersions(versions: ReadonlyArray<number>): Promise<number> {
        let deleted = 0;
        for (let offset = 0; offset < versions.length; offset += REVISION_BATCH_CHUNK_SIZE) {
            const chunk = versions.slice(offset, offset + REVISION_BATCH_CHUNK_SIZE);
            const result = await TdbcTemplate.execute(this.conn, this.parser, VfsRevisionSql.deleteByVersions, {versions: chunk});
            deleted += Number(result.changes);
        }
        return deleted;
    }

    async deleteVersionsAfter(path: string, version: number): Promise<number> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) return 0;
        const result = await TdbcTemplate.execute(this.conn, this.parser, VfsRevisionSql.deleteVersionsAfter, { path: resolved.value, version });
        return Number(result.changes);
    }

    async deleteUnderPrefix(rootPath: string, rangeEnd: string): Promise<number> {
        const result = await TdbcTemplate.execute(this.conn, this.parser, VfsRevisionSql.deleteUnderPrefix, {rootPath, rangeEnd});
        return Number(result.changes);
    }

    /** nm-style: keep-public — VfsRevisionPort 端口方法；version-cleanup 任务单点调用。 */
    async listAllPathVersions(): Promise<ReadonlyArray<{ path: string; version: number; status: VfsRevisionStatus }>> {
        const rows = await TdbcTemplate.query<{ version: number; path: string; status: string }>(this.conn, this.parser, VfsRevisionSql.listAllPathVersions, {});
        return rows.map((row) => ({ version: Number(row.version), path: String(row.path), status: String(row.status) === "deleted" ? "deleted" : "active" }));
    }
}
