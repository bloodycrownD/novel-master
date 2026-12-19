/**
 * `vfs-unified-path-v1` 的内容面收口：步骤 9 打包抽回、步骤 10 blob 计数重算与
 * 无引用 blob 清理。
 *
 * **步骤 9（S-3）**：只物化被新表引用的成员哈希——物化范围 = 新 `vfs_entry.content_hash`
 * 命中 ∪ 新 `vfs_revision.content_hash` 命中；零引用成员不物化（迁移后无任何引用即无
 * 正文需求，全量物化会造出 ref_count=0 的 blob 行、打破 §6.2 步骤 8 的存在性等式并
 * 可能阻断启动）。物化失败（成员明文与 content_hash 不符）= 正文已损坏，不可解释，
 * 停旧状态。
 *
 * **步骤 10（S-1）**：步骤 2 丢弃孤儿版本后，blob 的 `ref_count`（按含孤儿在内的全部
 * 旧版本行累计）普遍高于新表实际引用数——超额计数会让 version-cleanup 删 revision 行时
 * DELETE 触发器减不到零、blob 永不回收（永久泄漏）。在步骤 9 物化之后、步骤 12 校验
 * 之前执行：① 按新 `vfs_revision` 重算；② 删除重算后 ref_count=0 且不被
 * `vfs_entry.content_hash` 引用的 blob 行。完成后 §6.2 步骤 8 的计数精确等式与存在性
 * 等式在迁移库上成立（T-MIG1 断言）。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/content-reconciler
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import { assert } from "@/api/common/util/assert.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { Hash } from "@/api/common/util/hash.js";
import { LegacyPackCodec } from "./legacy-pack-codec.js";
import { SqliteVfsContentRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import { DROP_PACK_MEMBER_TABLE_SQL, DROP_PACK_TABLE_SQL } from "./migration-ddl.js";
import type { MigrationStats } from "./migration-stats.js";
import { LegacyPathMapping } from "./legacy-path-mapping.js";

interface PackMemberRow {
    readonly contentHash: string;
    readonly packId: number;
    readonly format: string;
    readonly bytes: SqlValue;
    readonly offset: number;
    readonly length: number;
}

export const ContentReconciler = {
    /** 步骤 9：打包抽回（只物化被新表引用的成员哈希；零引用不物化；pack 两表 DROP）。 */
    // nm-style: keep-public — spec §6.1 步骤 9 的独立 IO 管线（pack 分组解码 + 内容寻址校验 + 物化），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async unpackPacks(tx: TdbcConnection, contentStore: SqliteVfsContentRepository, stats: MigrationStats): Promise<Result<void, AppError>> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const members = await tdbcTemplate.query<{ contentHash: SqlValue; packId: SqlValue; format: SqlValue; bytes: SqlValue; offset: SqlValue; length: SqlValue }>(VfsUnifiedPathMigrationSql.listPackMembers, {});
        if (members.length === 0) {
            await tdbcTemplate.execute(DROP_PACK_MEMBER_TABLE_SQL, {});
            await tdbcTemplate.execute(DROP_PACK_TABLE_SQL, {});
            return Result.ok(undefined);
        }
        const rows: PackMemberRow[] = members.map((row) => ({
            contentHash: String(row.contentHash),
            packId: Number(row.packId),
            format: String(row.format),
            bytes: row.bytes,
            offset: Number(row.offset),
            length: Number(row.length),
        }));
        const blobHashes = new Set<string>();
        for (const row of await tdbcTemplate.query<{ h: SqlValue }>(VfsUnifiedPathMigrationSql.listPackBlobHashes, {})) blobHashes.add(String(row.h));
        const referenced = new Set<string>();
        for (const row of await tdbcTemplate.query<{ h: SqlValue }>(VfsUnifiedPathMigrationSql.listReferencedContentHashes, {})) referenced.add(String(row.h));

        // 按 pack 分组解码（整组一次解压），只物化「新表引用 ∩ blob 缺失」的成员。
        const byPack = new Map<number, PackMemberRow[]>();
        for (const row of rows) {
            const bucket = byPack.get(row.packId);
            if (bucket != null) {
                bucket.push(row);
            } else {
                byPack.set(row.packId, [row]);
            }
        }
        for (const group of byPack.values()) {
            const targets = group.filter((row) => referenced.has(row.contentHash) && !blobHashes.has(row.contentHash));
            if (targets.length === 0) {
                continue;
            }
            const decoded = LegacyPackCodec.decodeMembers(group[0]!.format, LegacyPathMapping.toBytes(group[0]!.bytes), targets.map((row) => ({ offset: row.offset, length: row.length })));
            if (!decoded.ok) {
                return Result.err(decoded.error);
            }
            for (let index = 0; index < targets.length; index++) {
                const hash = targets[index]!.contentHash;
                const plain = new TextDecoder().decode(decoded.value[index]!);
                // 内容寻址校验：解出的明文 sha256 必须 == member hash（不等 = 正文损坏，不可解释，停旧状态）。
                // 迁移 fail-fast 契约：不可解释的库形态抛错回滚、停在旧状态（spec §6.1 步骤 12）。
                assert(Hash.sha256Hex(plain) === hash, `[vfs-unified-path-v1] pack 成员明文与 content_hash 不符: ${hash}`);
                const stored = await contentStore.insert(plain);
                if (!stored.ok) {
                    return Result.err(stored.error);
                }
                stats.packMembersMaterialized += 1;
            }
        }
        stats.packMembersUnusedSkipped = rows.length - stats.packMembersMaterialized;
        await tdbcTemplate.execute(DROP_PACK_MEMBER_TABLE_SQL, {});
        await tdbcTemplate.execute(DROP_PACK_TABLE_SQL, {});
        return Result.ok(undefined);
    },

    /** 步骤 10：blob 计数重算与无引用 blob 清理（S-1）。 */
    // nm-style: keep-public — spec §6.1 步骤 10 的独立管线（ref_count 重算 + 无引用 blob 清理，S-1 防泄漏契约），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async reconcileBlobs(tx: TdbcConnection, stats: MigrationStats): Promise<void> {
        await new TdbcTemplate(tx).execute(VfsUnifiedPathMigrationSql.recountBlobRefs, {});
        const pruned = await new TdbcTemplate(tx).execute(VfsUnifiedPathMigrationSql.deleteUnreferencedBlobs, {});
        stats.blobRowsPruned = pruned.changes;
    },
} as const;
