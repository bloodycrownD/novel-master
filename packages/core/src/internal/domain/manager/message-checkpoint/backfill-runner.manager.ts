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
 * 段 1/段 2 之间的写由**连续前缀复核**闭合（见 `BackfillBaselineOps`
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

import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Completed } from "@/api/common/errors/outcome.js";

/** backfill 三段式（原 createBackfillRunnerOps 闭包，对象字面量补成类——对象装配拍板②）：事务入口经内部行 repos 取，类不存连接字段。 */
export class BackfillRunner {
    private get repos() { return CoreContainer.get("repos"); }

    /**
     * 三段式补基线：段 0 短路判定 → 段 1 定位空窗 → 段 2 短事务补写。
     * 判定不确定时保守回退全量扫描。
     */
    async run({ sessionId, projectId, scope }: { readonly sessionId: string; readonly projectId: string; readonly scope?: AbortScope }): Promise<void> {
        // 段 0（事务外，只读）：两段式短路判定。baseline 取内部行 backfillBaselineOps
        //（构造参数整改：构造函数清空，通道与会话定位逐方法上传同一份 deps）。
        const baseline = CoreContainer.get("backfillBaselineOps");
        const baselineDeps = { entryRepo: this.repos.get(SqliteVfsEntryRepository), messageRepo: this.repos.get(SqliteMessageRepository), checkpointRepo: this.repos.get(SqliteMessageCheckpointRepository), sessionKkv: this.repos.get(SqliteSessionKkvRepository), projectId, sessionId };
        const decision = await baseline.decideShortCircuit(baselineDeps);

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
                const kkv = this.repos.get(SqliteSessionKkvRepository);
                await kkv.set(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.newCursor));
            }
            return;
        }

        // 段 1（事务外，只读）：定位空窗 + 取 live head 指针快照。
        const scan = await baseline.scanGap(baselineDeps, { signal: scope?.signal });
        if (scan.gapMessageIds.length === 0 && !scan.confirmedNoGap) {
            // 无 live 文件：无法建点也无法验证，不算确认——游标留空让下次继续走全量。
            return;
        }

        // 段 2（短事务，只写）：连续前缀复核 + 逐条补写；确认无空窗才写游标。
        const out = await Transactional.execute(async (tx) => {
            // 事务回调里**所有** repo 都必须经回调传入的 tx 取件（tx.get）；用外层
            // this.repos.get 会撞驱动层 AsyncMutex 不可重入——那是死锁不是报错。
            const result = await baseline.writeGap(tx, { sessionId, scan, signal: scope?.signal });
            if (result.confirmedNoGap) {
                const kkv = tx.get(SqliteSessionKkvRepository);
                await kkv.set(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, String(decision.count));
            }
            return new Completed(undefined);
        });
        // nm-throw: keep — run 承诺 void（端口方法转调），事务失败沿 rejection 冒泡给调用链端点（原 DB 失败冒泡同款）：failed 在事务 Outcome 边界原样转回异常，错误码不变。
        if (out.kind === "failed") throw out.error;
    }
}
