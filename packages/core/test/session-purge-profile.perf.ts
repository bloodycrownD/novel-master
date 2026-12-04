/**
 * 会话清理逐步计时（临时诊断脚本，.perf.ts 不入常规套件，tsx 手动运行）。
 * 在真机库副本上，对消息数最多的若干会话，逐步计时 purgeSessionData 的六步，
 * 每个会话在一个最后回滚的事务里做，副本可重复使用。用法：
 *   npx tsx --tsconfig tsconfig.test.json test/session-purge-profile.perf.ts <db副本路径>
 *
 * @module performance/session-purge-profile.perf
 */

import { copyFileSync, rmSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { TdbcOpen } from "@/infra/tdbc/index.js";
import type { TdbcConnection } from "@/infra/tdbc/index.js";
import { ChatServiceFactory } from "@novel-master/core/chat";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { VfsTreeCopy } from "@/domain/vfs/logic/vfs-tree-copy.js";
import { SqliteWorkplaceRepository } from "@/domain/workplace/repositories/impl/sqlite-workplace.repository.js";
import { SqlTemplateParser } from "@/infra/sql-template/index.js";
import { TdbcTemplate } from "@/infra/tdbc/logic/template-helper.js";
import { SqliteMessageCheckpointRepository } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-revision.repository.js";
import { LogicalPath } from "@/domain/vfs/logic/vfs-path-mapper.js";
import { RevisionRefCount } from "@/domain/vfs/logic/revision-ref-count.js";
import { RevisionGc } from "@/domain/message-checkpoint/logic/revision-gc.js";
import { MessageCheckpointSql } from "@/infra/sql-template/generated/message_checkpoint.mapper.generated.js";
import { VfsRevisionSql } from "@/infra/sql-template/generated/vfs_revision.mapper.generated.js";
import { SessionKkvServiceFactory } from "@/service/session-kkv/create-session-kkv-service.js";
import { createSessionRunStateService } from "@/service/session-run-state/create-session-run-state-service.js";

const ROLLBACK = Symbol("rollback");

async function rows(conn: TdbcConnection, sql: string, params: unknown[]): Promise<number> {
    const r = await conn.query<{ n: number }>(sql, params);
    return Number(r[0]?.n ?? -1);
}

async function main(): Promise<void> {
    const src = process.argv[2];
    if (src == null) throw new Error("缺数据库副本路径");
    const dbPath = `${src}.profile-tmp`;
    rmSync(dbPath, { force: true });
    copyFileSync(src, dbPath);

    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME, filename: dbPath });

    const top = await conn.query<{ id: string; title: string; project_id: string; n: number }>(
        `SELECT s.id, s.title AS name, s.project_id, COUNT(m.id) AS n FROM chat_session s JOIN chat_message m ON m.session_id = s.id
         GROUP BY s.id ORDER BY n DESC LIMIT 8`,
        [],
    );
    const all = await rows(conn, `SELECT COUNT(*) AS n FROM chat_message`, []);
    console.log(`库内消息总数 ${all}；取消息最多的 ${top.length} 个会话`);

    for (const s of top) {
        console.log(`\n== 会话「${s.title}」 消息 ${s.n} 条 (${s.id})`);
        const sk = `session:${s.project_id}:${s.id}`;
        const count = async (label: string, sql: string, params: unknown[]) =>
            console.log(`   规模 ${label}: ${await rows(conn, sql, params)}`);
        await count("chat_message", `SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ?`, [s.id]);
        await count("message_checkpoint", `SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?`, [s.id]);
        await count("message_checkpoint_file", `SELECT COUNT(*) AS n FROM message_checkpoint_file WHERE session_id = ?`, [s.id]);
        await count("session_file_cache_entry", `SELECT COUNT(*) AS n FROM session_file_cache_entry WHERE session_id = ?`, [s.id]);
        await count("session_kkv_entry", `SELECT COUNT(*) AS n FROM session_kkv_entry WHERE session_id = ?`, [s.id]);
        await count("usage_record", `SELECT COUNT(*) AS n FROM usage_record WHERE session_id = ?`, [s.id]);
        await count("vfs_entry(session scope)", `SELECT COUNT(*) AS n FROM vfs_entry WHERE scope_key = ?`, [sk]);
        await count("vfs_revision(session scope)", `SELECT COUNT(*) AS n FROM vfs_revision r JOIN vfs_entry e ON e.entry_id = r.entry_id WHERE e.scope_key = ?`, [sk]);
        await count("vfs_content_blob(被这些 revision 引用)", `SELECT COUNT(DISTINCT r.content_hash) AS n FROM vfs_revision r JOIN vfs_entry e ON e.entry_id = r.entry_id WHERE e.scope_key = ?`, [sk]);
        const steps: Array<[string, () => Promise<void>]> = [];
        let sessionRow = { id: s.id, projectId: s.project_id } as never;
        try {
            await conn.transaction(async (tx) => {
                const r = ChatServiceFactory.createRepoDeps(tx);
                const timed = async (label: string, fn: () => Promise<void>) => {
                    steps.push([label, fn]);
                    await fn();
                };
                const t0 = performance.now();
                await timed("1 删消息 messages.deleteBySession", () => r.messages.deleteBySession(s.id).then(() => undefined));
                const t1 = performance.now();
                {
                    const parser = new SqlTemplateParser();
                    const revisionRepo = new SqliteVfsRevisionRepository(tx);
                    const entryRepo = new SqliteVfsEntryRepository(tx);
                    const sub = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
                        const a = performance.now();
                        const out = await fn();
                        console.log(`      2.${label} ${(performance.now() - a).toFixed(1)}ms`);
                        return out;
                    };
                    const fileRows = await sub("a 查出检查点文件指针", () => TdbcTemplate.query<{ entry_id: number; revision_version: number }>(tx, parser, MessageCheckpointSql.deleteCheckpointsForSessionSelectFiles, { sessionId: s.id }));
                    console.log(`         指针行数 ${fileRows.length}`);
                    await sub("b 按指针递减 revision 引用计数", () => revisionRepo.batchAdjustRefCount(fileRows.map((r) => ({ entryId: r.entry_id, version: r.revision_version })), -1));
                    await sub("c 删 message_checkpoint_file", () => TdbcTemplate.execute(tx, parser, MessageCheckpointSql.deleteCheckpointsForSessionDeleteFiles, { sessionId: s.id }).then(() => undefined));
                    await sub("d 删 message_checkpoint", () => TdbcTemplate.execute(tx, parser, MessageCheckpointSql.deleteCheckpointsForSessionDeleteCheckpoints, { sessionId: s.id }).then(() => undefined));
                    await sub("e 递减 live 引用", () => RevisionRefCount.decrementLiveUnderScope({ revisionRepo, entryRepo, scopeKey: LogicalPath.scopeKey({ kind: "session", projectId: s.project_id, sessionId: s.id }), pathPrefix: "/" }).then(() => undefined));
                    await sub("f 打扫无引用 revision", () => RevisionGc.sweepSession(revisionRepo, s.project_id, s.id).then(() => undefined));
                    const chunk = fileRows.slice(0, 500).map((r) => ({ entryId: r.entry_id, version: r.revision_version }));
                    if (chunk.length > 0) {
                        const parsed = parser.parse(VfsRevisionSql.batchAdjustRefCountWithDelta, { positive: false, negative: true, delta: -1, absDelta: 1, pointers: chunk });
                        if (!parsed.ok) throw parsed.error;
                        const sql = parsed.value;
                        console.log(`         批量递减语句（解析后前 200 字）: ${sql.sql.replace(/\s+/g, " ").slice(0, 200)}  参数数 ${sql.parameters.length}`);

                    }
                }
                const t2 = performance.now();
                await timed("3 键值存储 clearSession", () => SessionKkvServiceFactory.create(tx).clearSession(s.id));
                const t3 = performance.now();
                await timed("4 运行状态 deleteBySession", () => createSessionRunStateService(tx).deleteBySession(s.id));
                const t4 = performance.now();
                await timed("5 VFS 子树 deletePrefix", () => VfsTreeCopy.deletePrefix(r.vfs, `session:${s.project_id}:${s.id}`, "/").then(() => undefined));
                const t5 = performance.now();
                await timed("6 工作区 deleteScope", () => new SqliteWorkplaceRepository(tx).deleteScope(`session:${s.id}`));
                const t6 = performance.now();
                console.log(`   1 删消息            ${(t1 - t0).toFixed(1)}ms`);
                console.log(`   2 会话文件          ${(t2 - t1).toFixed(1)}ms`);
                console.log(`   3 键值存储          ${(t3 - t2).toFixed(1)}ms`);
                console.log(`   4 运行状态          ${(t4 - t3).toFixed(1)}ms`);
                console.log(`   5 VFS 子树          ${(t5 - t4).toFixed(1)}ms`);
                console.log(`   6 工作区            ${(t6 - t5).toFixed(1)}ms`);
                console.log(`   合计（未提交）      ${(t6 - t0).toFixed(1)}ms   步骤数 ${steps.length}`);
                throw ROLLBACK;
            });
        } catch (error) {
            if (error !== ROLLBACK && (error as { cause?: unknown }).cause !== ROLLBACK) throw error;
        }
        sessionRow = sessionRow;
    }
}

main().then(() => process.exit(0)).catch((error) => {
    console.error(error);
    process.exit(1);
});
