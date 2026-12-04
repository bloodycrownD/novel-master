/**
 * 临时诊断脚本，.perf.ts 不入常规套件，tsx 手动运行：在数据库副本上走真实路径量「删检查点 + 递减引用计数」的耗时与减量。
 * 用法：npx tsx --tsconfig tsconfig.test.json test/session-delete-checkpoint.perf.ts <库副本路径>
 */
import { copyFileSync, rmSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { TdbcOpen } from "@/infra/tdbc/index.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { SqliteMessageCheckpointRepository } from "@/domain/message-checkpoint/repositories/impl/sqlite-message-checkpoint.repository.js";

const src = process.argv[2];
if (src == null) throw new Error("缺数据库副本路径");
const dbPath = `${src}.real-tmp`;
try { rmSync(dbPath, { force: true }); } catch { /* 上次留下的副本句柄可能未释放，直接覆盖 */ }
copyFileSync(src, dbPath);
BetterSqlite3Register.register();
const conn = await TdbcOpen.open(`tdbc:sqlite:file:${dbPath}`, { driver: BETTER_SQLITE3_DRIVER_NAME, filename: dbPath });

type Q = { query: <T>(sql: string, p: unknown[]) => Promise<T[]> };
/** where 里有两个占位符，都绑会话 id。 */
const sum = async (c: Q, where: string, sid: string) =>
    Number((await c.query<{ n: number }>(`SELECT COALESCE(SUM(ref_count), 0) AS n FROM vfs_revision WHERE ${where}`, [sid, sid]))[0]!.n);
const mine = `entry_id IN (SELECT entry_id FROM message_checkpoint_file WHERE session_id = ?) AND version IN (SELECT revision_version FROM message_checkpoint_file WHERE session_id = ? AND entry_id = vfs_revision.entry_id)`;

const sessions = await conn.query<{ id: string; n: number; ptr: number }>(
    `SELECT s.id, COUNT(DISTINCT m.id) AS n, (SELECT COUNT(*) FROM message_checkpoint_file f WHERE f.session_id = s.id) AS ptr
     FROM chat_session s JOIN chat_message m ON m.session_id = s.id GROUP BY s.id ORDER BY ptr DESC LIMIT 3`,
    [],
);
const ROLLBACK = Symbol("rollback");
for (const s of sessions) {
    try {
        await conn.transaction(async (tx) => {
            const beforeMine = await sum(tx, mine, s.id);
            const t0 = performance.now();
            await new SqliteMessageCheckpointRepository(tx).deleteCheckpointsForSession(s.id);
            const ms = performance.now() - t0;
            const afterMine = await sum(tx, mine, s.id);
            console.log(`会话 ${s.id.slice(0, 8)}：消息 ${s.n} 指针 ${s.ptr} | 真实路径删检查点+递减 ${ms.toFixed(1)}ms | 这些文件版本的计数 ${beforeMine} → ${afterMine}（减少 ${beforeMine - afterMine}）`);
            throw ROLLBACK;
        });
    } catch (error) {
        if (error !== ROLLBACK) console.log(`会话 ${s.id.slice(0, 8)} 失败：${String(error)}`);
    }
}
conn.close();
rmSync(dbPath, { force: true });
