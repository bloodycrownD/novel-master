/**
 * backfill 三段式编排（message-checkpoint.service.backfillMissingBaselines 收口）。
 *
 * 拆成三段（CS-05/CS-05b）：**段 0 + 段 1 在事务外、只读**
 * （短路判定 / 定位空窗 / 取指针快照），**段 2 是只装补写语句的短事务**
 * （`insertCheckpoint` + 游标 `set`）。旧形态把判定 + 全量扫描 + 补写塞在
 * 同一条写事务里，而这条路径**每轮发送都跑**——大会话上正是「用户消息落库
 * 要等几秒」的第一站。
 *
 * 段 1 的 `SessionFiles.listHeads` 是 stale-by-one 的**有意**取舍：backfill 要
 * 的是**基线**指针快照（checkpoint 的定义就是某一时刻的快照，晚一版合法），
 * 不是最新态 —— 需要最新 head 的是 `capture`，它的扫描仍留在事务内。
 * 段 1/段 2 之间的写由**连续前缀复核**闭合（见 `createBackfillBaselineOps`
 * 的 writeGap），而段 2 一旦开始到提交之前不存在并发写（本仓单 `TdbcConnection`
 * 串行化写）。⚠️ 该结论**仅对本仓单连接形态成立**，别的连接形态不要照抄。
 *
 * 入口的两段式「无空窗」短路判定（游标计数比对 + 新增段有界覆盖比对）
 * 判定不确定时保守回退全量扫描。
 *
 * `scope` 供前奏期的停止意图在扫描/补写前兑现弃权。**中途退出
 * 保留已写部分**（事务正常提交）——安全，因为 backfill 幂等：已写的
 * checkpoint 行不会被覆盖、下一轮发送接着补齐剩余空窗；且中断路径下
 * `confirmedNoGap` 恒为 false → 游标**不写** → 下轮判定必然回退全量，
 * 绝不会把「只补了一半」误认成「已确认无空窗」。旧调用方不传时按
 * 不可取消处理（宽松判空，见 run 内）。
 *
 * @module domain/manager/message-checkpoint/backfill-runner
 */

import type { AbortScope } from "@/api/model/abort/abort-scope.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { createBackfillBaselineOps } from "@/internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.js";
import { BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";

/** {@link createBackfillRunnerOps} 依赖：根连接（三段式的读写通道每次 run 按连接现构）。 */
interface BackfillRunnerDeps {
    readonly conn: TdbcConnection;
}

/** deps 绑死后的 backfill 三段式 ops（规格 §8.2 B7：元组收闭包、持有者构造一次）。 */
export interface BackfillRunnerOps {
    /**
     * 三段式补基线：段 0 短路判定 → 段 1 定位空窗 → 段 2 短事务补写。
     * 判定不确定时保守回退全量扫描。
     */
    run(params: { readonly sessionId: string; readonly projectId: string; readonly scope?: AbortScope }): Promise<void>;
}

// nm-style: keep-public — DefaultMessageCheckpointService 构造体绑定的 ops 工厂（元组收闭包、持有者构造一次），实现体不能内联进构造体。
// nm-style: keep-bare — 规格 §8.2 B7 指名的 ops 工厂，与 createBackfillBaselineOps / createMessageForkOps 同款裸函数形态；唯一生产消费方 DefaultMessageCheckpointService 构造体绑定。
export function createBackfillRunnerOps(deps: BackfillRunnerDeps): BackfillRunnerOps {
    const { conn } = deps;
    return {
        async run({ sessionId, projectId, scope }) {
            // 段 0（事务外，只读）：两段式短路判定。
            const baseline = createBackfillBaselineOps({ entryRepo: new SqliteVfsEntryRepository(conn), messageRepo: new SqliteMessageRepository(conn), checkpointRepo: new SqliteMessageCheckpointRepository(conn), sessionKkv: new SqliteSessionKkvRepository(conn), projectId, sessionId });
            const decision = await baseline.decideShortCircuit();

            if (decision.kind === "short-circuit") {
                // 弃权点：短路判定本身就是几次单行读、窗口极短，但把它放在
                // 游标写入**之前**检查——短路写入只前移游标、不补数据，中途退出无害，
                // 而「停了却仍写游标」纯属没必要的副作用。
                // 判空宽松：旧测试不传 scope 时得到 undefined，不能被误判为已取消。
                const hit = scope?.checkpoint?.() ?? null;
                if (hit != null) {
                    return;
                }
                // 游标只在值前移时写（count == 游标的短路不产生写入）。
                if (decision.newCursor !== decision.previousCursor) {
                    const kkv = new SqliteSessionKkvRepository(conn);
                    await kkv.set(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.newCursor));
                }
                return;
            }

            // 段 1（事务外，只读）：定位空窗 + 取 live head 指针快照。
            const scan = await baseline.scanGap({ signal: scope?.signal });
            if (scan.gapMessageIds.length === 0 && !scan.confirmedNoGap) {
                // 无 live 文件：无法建点也无法验证，不算确认——游标留空让下次继续走全量。
                return;
            }

            // 段 2（短事务，只写）：连续前缀复核 + 逐条补写；确认无空窗才写游标。
            await conn.transaction(async (tx) => {
                // 事务回调里**所有** repo 都必须用回调传入的 tx 构造；用外层 conn 会撞
                // 驱动层 AsyncMutex 不可重入——那是死锁不是报错。
                const result = await baseline.writeGap({ checkpointRepo: new SqliteMessageCheckpointRepository(tx), scan, signal: scope?.signal });
                if (result.confirmedNoGap) {
                    const kkv = new SqliteSessionKkvRepository(tx);
                    await kkv.set(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.count));
                }
            });
        },
    };
}
