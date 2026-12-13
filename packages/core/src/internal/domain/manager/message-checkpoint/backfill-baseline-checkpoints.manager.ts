/**
 * 导入（角色卡 / ZIP）完成后，给「最后一个有 checkpoint 的消息之后」
 * 的空窗消息补一条 baseline checkpoint，指向当前工作区的 live file heads。
 *
 * 例如：消息 3 有 checkpoint，消息 6 时导入 → 只补 4、5、6。
 * 3 及之前不碰（它们已经有自己的 checkpoint 语义）。
 *
 * @module domain/manager/message-checkpoint/backfill-baseline-checkpoints
 */

import { SessionFiles } from "./list-session-files.manager.js";
import { CheckpointPayload, type CheckpointPayloadRecord } from "../../component/message-checkpoint/checkpoint-payload.js";
import type { MessageCheckpointRepository } from "../../repo/message-checkpoint/port/message-checkpoint.port.js";
import { SqliteMessageCheckpointRepository } from "../../repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { MessageRepository } from "@/internal/domain/repo/chat/port/message.port.js";
import type { ChatMessageHeader } from "@/api/model/chat/message.js";
import type { SessionKkvRepository } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY, SESSION_KKV_DOMAIN_BACKFILL_CURSOR } from "@/api/model/session-kkv/session-kkv-domains.js";
import { Result } from "@/api/common/errors/either.js";
import type { IntegrityRepairOperation } from "@/internal/domain/manager/message-checkpoint/integrity-repair.manager.js";

/**
 * `backfill` / `writeGap` 的执行结果。
 *
 * `confirmedNoGap` 表示「本次调用后可确认会话无空窗」：无 live 文件时无法
 * 建点也无法验证（不算确认），调用方据此决定是否写 backfill 游标。
 */
export interface BackfillBaselineResult {
    readonly confirmedNoGap: boolean;
}

/**
 * `scanGap` 的产出：**只读**的判定结果，尚未写任何行。
 *
 * `gapMessageIds` 是需要补 baseline 快照的消息 id（seq 升序）。
 * `record` 是同一份 live head 快照编码出的紧凑记录，写阶段每条 checkpoint 共用
 * （同一棵树只存一份 checkpoint_record，补的多条锚点全部指向它）。
 */
export interface BackfillScanResult {
    /** 无 live 文件 → false（无法建点也无法验证，不算「确认」）。 */
    readonly confirmedNoGap: boolean;
    readonly gapMessageIds: ReadonlyArray<string>;
    readonly record: CheckpointPayloadRecord | null;
}

/**
 * 两段式短路判定的结论。
 *
 * - `short-circuit`：已确认无空窗，调用方无需跑全量扫描；`newCursor` 为可
 *   写入的游标值（`count == 游标` 分支与原值相同，可不写）。
 * - `full-scan`：判定不确定（游标缺失 / 矛盾态 / 删除可疑态 / 新增段缺口），
 *   调用方回退现有全量扫描逻辑；`count` 为判定时读到的消息总数，供全量
 *   跑完后补写游标。
 */
export type BackfillShortCircuitDecision =
    | {
            readonly kind: "short-circuit";
            readonly newCursor: number;
            readonly previousCursor: number;
        }
    | {
            readonly kind: "full-scan";
            readonly count: number;
        };

/** 回填族操作对象的运行时依赖：段 0/段 1 的读写通道与本次会话定位。构造参数整改后由调用方逐方法上传（事务外经 repos 行取件，事务回调内经 tx 取件）。 */
export interface BackfillBaselineDeps {
    readonly entryRepo: VfsEntryRepository;
    readonly messageRepo: MessageRepository;
    readonly checkpointRepo: MessageCheckpointRepository;
    readonly sessionKkv: SessionKkvRepository;
    readonly projectId: string;
    readonly sessionId: string;
}

/**
 * 回填族操作对象（规格 §8.2 B6 的运行时元组形态；构造参数整改：登记内部行
 * backfillBaselineOps，构造函数清空——读写通道与会话定位改由调用方在**每个方法**
 * 上传同一份 {@link BackfillBaselineDeps}）。
 *
 * 事务外的调用方经内部行 repos 取件组装 deps（backfill-runner / checkpoint-backfill）；
 * 事务回调内的调用方一律用回调给的 tx 取件组装（角色卡 / ZIP 导入段 C）——事务回调内
 * 用外层 repos.get 会撞驱动 mutex 死锁，所以通道不进构造、也不由本类自取。段 2 落在
 * 事务里，`writeGap` 的 checkpointRepo 由调用方用事务 tx 现构传入。
 */
export class BackfillBaselineOps {

    /**
     * 定位「首个空窗」的下标（`messages` 升序）。
     *
     * 单查询而非从尾部逐条 `hasCheckpoint` 的倒扫（最坏 M 次 SQL 往返，
     * 而这段每轮发送都跑）。`findIndex` 命中不了时按「整表都是空窗」兜底
     * （宁可多补不可漏补）。
     */
    private async resolveFirstGapIndex(deps: BackfillBaselineDeps, messages: ReadonlyArray<ChatMessageHeader>): Promise<number> {
        const lastCheckpointedId = await deps.checkpointRepo.findLastCheckpointedMessageId(deps.sessionId);
        if (lastCheckpointedId == null) {
            return 0;
        }
        const idx = messages.findIndex((m) => m.id === lastCheckpointedId);
        return idx + 1;
    }

    /**
     * backfill 两段式「无空窗」短路判定（只读，不写游标）。
     *
     * 前提是消息集只增不减（删除路径一律清游标兜底）：
     * - 第一段 O(1)：`countBySession` == 游标（当前消息总数恰等于上次确认无空窗
     *   时的总数）→ 短路；count < 游标即消息数减少、删除可疑态 → 回退全量。
     * - 第二段 O(新增段)：count > 游标时按 seq 升序圈出游标行数之后的新增段
     *   （`ORDER BY seq LIMIT -1 OFFSET 游标`，连续对话通常 2 条），段内做
     *   checkpoint 覆盖比对——覆盖口径与空窗语义严格等价：段内每条消息（含
     *   assistant）均有 checkpoint。相等 → 短路且游标前移至 count；不等（典型：
     *   上一轮纯文本对话尾部 assistant / tool-result user 无源头建点，属真实空窗）
     *   → 回退全量。
     * - 矛盾检测：游标 > 0 意味上次确认过无空窗、会话必有点，`hasAnyCheckpointForSession`
     *   为假即游标不可信 → 回退全量；游标缺失（未扫过或矛盾态）一律回退全量。
     *
     * 任何不确定都保守回退全量（宁误报勿漏报）。
     */
    async decideShortCircuit(deps: BackfillBaselineDeps): Promise<BackfillShortCircuitDecision> {
        const { sessionKkv, messageRepo, checkpointRepo, sessionId } = deps;
        const cursorEntry = await sessionKkv.get(sessionId, SESSION_KKV_DOMAIN_BACKFILL_CURSOR, BACKFILL_CURSOR_LAST_SCANNED_COUNT_KEY);
        let cursor: number | null = null;
        if (cursorEntry != null) {
            const parsed = Number.parseInt(cursorEntry.value, 10);
            cursor = Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
        }

        const count = await messageRepo.countBySession(sessionId);

        // 游标缺失即无短路资格（未扫过，或「会话有点却没游标」的矛盾态）——走全量。
        if (cursor == null) {
            return { kind: "full-scan", count };
        }

        // 矛盾检测：游标 > 0 意味上次确认过无空窗、会话必有点；hasAny=false 即游标不可信。
        if (cursor > 0) {
            const hasAny = await checkpointRepo.hasAnyCheckpointForSession(sessionId);
            if (!hasAny) {
                return { kind: "full-scan", count };
            }
        }

        // 第一段 O(1)：消息总数恰等于上次确认无空窗时的总数 → 短路 no-op。
        if (count === cursor) {
            return { kind: "short-circuit", newCursor: cursor, previousCursor: cursor };
        }

        // count < 游标：消息数只可能因删除而减少——删除可疑态，回退全量自愈。
        if (count < cursor) {
            return { kind: "full-scan", count };
        }

        // 第二段 O(新增段)：按 seq 升序圈出游标行数之后的新增段。
        const segment = await messageRepo.listBySessionOffset(sessionId, cursor);
        // 计数比对等价性依赖 message_checkpoint 每 (session_id, message_id) 至多一行
        // （insertCheckpoint 替换语义保证）：段内 checkpoint 行数 == 有 checkpoint 的消息数。
        const checkpointIds = segment.map((m) => m.id);
        const checkpointCount = await checkpointRepo.countCheckpointsForMessages(sessionId, checkpointIds);
        if (segment.length > 0 && checkpointCount === segment.length) {
            return { kind: "short-circuit", newCursor: count, previousCursor: cursor };
        }
        return { kind: "full-scan", count };
    }

    /**
     * 只读扫描段：定位空窗并取指针快照，**不写任何行**。
     *
     * 段与段之间没有锁（本仓单 `TdbcConnection` 串行化写，读可并发），所以这里
     * 允许读到一个稍旧的 head 快照——checkpoint 的语义本就是「某时刻的指针快照」，
     * 旧一版合法；写阶段会对空窗段做「连续前缀复核」闭合并发插点的 TOCTOU。
     */
    async scanGap(deps: BackfillBaselineDeps, { signal }: { readonly signal?: AbortSignal } = {}): Promise<BackfillScanResult> {
        const { entryRepo, messageRepo, projectId, sessionId } = deps;
        const empty: BackfillScanResult = {
            confirmedNoGap: false,
            gapMessageIds: [],
            record: null,
        };

        // 编码沿 deps 的 entryRepo 现扫（同 SessionFiles.encodeRecordVia 逐字节等价）：
        // deps 通道可能来自调用方事务回调现构（角色卡 / ZIP 导入段 C），走 sessionFiles 行的
        // 事务外形态会拿绑外连接的仓储，撞驱动 mutex 死锁。
        const workplaceRoot = SessionFiles.workplaceRoot(projectId, sessionId);
        const heads = await entryRepo.listFileHeadsUnderPrefix(workplaceRoot);
        const record = heads.length === 0 ? null : CheckpointPayload.encode(heads.map((head) => ({ path: head.path.slice(workplaceRoot.length + 1), version: head.headVersion })));
        if (record == null) {
            return empty;
        }

        // 头投影（id/seq/role/hidden，不解压 content）：本函数只需要消息 id 与
        // 顺序，而 `listBySession` 会把**含 hidden** 的全会话正文逐条解压——它在
        // 每轮发送前都跑一次（run-agent-turn 的 backfill 阶段），大会话上是
        // 「用户消息落库要等几秒」的主源。
        const messages = await messageRepo.listMessageHeadersBySession(sessionId);
        if (messages.length === 0) {
            // 空会话恒无空窗。
            return { confirmedNoGap: true, gapMessageIds: [], record };
        }

        // 弃权点：明确前移到定位空窗的那次单查询**之前**——
        // 「入场即 aborted ⇒ 零定位查询」这条性质不能被稀释。
        if (signal?.aborted === true) {
            return empty;
        }

        const firstGapIndex = await this.resolveFirstGapIndex(deps, messages);
        if (firstGapIndex >= messages.length) {
            // 无空窗：有文件、有消息、最后一个有 checkpoint 的消息之后没有缺口的。
            return { confirmedNoGap: true, gapMessageIds: [], record };
        }

        return {
            confirmedNoGap: false,
            gapMessageIds: messages.slice(firstGapIndex).map((m) => m.id),
            record,
        };
    }

    /**
     * 写段：对扫描段算出的空窗段逐条补 baseline 快照。
     *
     * **连续前缀复核（TOCTOU 闭合）**：段 1 与段 2 之间可以有别的写插进来，
     * 典型是并发 `capture` 在空窗**中段**为某条消息建了点。gap 的起点若靠
     * 「最后一个 checkpointed id」单点收敛，那种情形下起点会后移 ⇒ 被跳过的
     * 消息**永久**进不了空窗段（那一类永久缺口）。
     * ⇒ 这里从 gap 头开始逐条 `hasCheckpoint` 复核，**只在连续命中**时跳过，
     * 一旦遇到未命中就停下、之后全部照写 ⇒ 结构性免疫，且代价是 O(gap) 次读。
     *
     * **已知失败面（现状接受）**：段 1（事务外扫描）读到的
     * head 指针，**在段 2 落笔之前**可能被并发回滚 / 删除 GC 掉——那几条
     * message 行随之消失，`insertCheckpoint` 撞引用完整性就抛
     * `NOT_FOUND: Revision not found`。
     *
     * 这个失败面是**窄且响亮**的：窄在它只在「扫描与补写之间恰好有并发回滚/删除」
     * 这一条窗口里发生（同一会话的并发 GC），响亮在它**立即抛错**、整轮 backfill
     * 中止，而不是静默写出一批指向幽灵消息的 baseline 快照——后者会造成那种
     * **永久缺口**，那才是真正不可接受的。所以保留响亮失败，
     * 不加 best-effort 吞错、不加存在性预检（预检只是把同一个窗口从「写时」挪到
     * 「查时」，并不真正消除它）。调用方按普通失败重试即可：backfill 幂等，
     * 下轮重新扫描拿到的是收敛后的空窗段。
     */
    /** 写段形态（D.1「参数对象去掉仓储成员，只留取件口与数据」）：checkpointRepo 由体内经取件口取（backfill-runner / checkpoint-backfill 在事务回调里经回调 tx 调用）。 */
    @Transactional
    async writeGap(repos: TxRepositories, { sessionId, scan, signal }: { readonly sessionId: string; readonly scan: BackfillScanResult; readonly signal?: AbortSignal }): Promise<BackfillBaselineResult> {
        return this.writeGapVia(repos.get(SqliteMessageCheckpointRepository), sessionId, scan, signal);
    }

    /** 两形态共用体（D.1 第 3 条 Via）：段 2 的连续前缀复核与逐条补写。writeGap 走取件口取件；backfill 复合段的通道由 deps 的 checkpointRepo 递进（deps 可能来自调用方事务回调现构，本文件是 repo-as-parameter 规则一的存量欠账户）。 */
    private async writeGapVia(writeRepo: MessageCheckpointRepository, sessionId: string, scan: BackfillScanResult, signal: AbortSignal | undefined): Promise<BackfillBaselineResult> {
        const gap = scan.gapMessageIds;
        if (gap.length === 0 || scan.record == null) {
            return { confirmedNoGap: scan.confirmedNoGap };
        }

        // 连续前缀复核：跳过「本来就是点」的连续前缀，剩下照写。
        let start = 0;
        while (start < gap.length) {
            if (signal?.aborted === true) {
                return { confirmedNoGap: false };
            }
            const has = await writeRepo.hasCheckpoint(sessionId, gap[start]!);
            if (!has) {
                break;
            }
            start += 1;
        }

        const now = Date.now();
        for (let i = start; i < gap.length; i++) {
            // 弃权点：同款，提前退出。**中途退出保留已写部分是有意的**——
            // backfill 幂等（insertCheckpoint 不覆盖已有行），下轮补齐剩余空窗即可。
            if (signal?.aborted === true) {
                return { confirmedNoGap: false };
            }
            await writeRepo.insertCheckpoint({ sessionId, messageId: gap[i]!, createdAtMs: now, record: scan.record });
        }
        // 补完即无空窗（空窗段全部 insertCheckpoint，其前的本就有 checkpoint）。
        return { confirmedNoGap: true };
    }

    /**
     * 从最后一个有 checkpoint 的消息之后，给所有空窗消息补 baseline 快照。
     *
     * - 已有 checkpoint 的消息不受影响（连续前缀复核只会跳过「本来就是点」的
     *   连续前缀，其余照写）。
     * - 如果会话里没有任何 checkpoint，则从第一条消息开始全部补。
     * - 没有任何 message 或没有任何 live 文件时是空操作（`confirmedNoGap=false`：
     *   无 live 文件时无法建点也无法验证空窗，不算「确认」）。
     * - 传 `signal` 时在扫描与补写前检查并提前退出，提前退出返回
     *   `confirmedNoGap: false`——**中断态绝不能被当成「确认无空窗」**，否则调用方
     *   会把游标写到 count，下一轮判定短路成「已确认」，剩下的空窗永远补不上。
     *   已 insert 的行随事务提交留下且不可覆盖（幂等），下轮接着补。
     */
    async backfill(deps: BackfillBaselineDeps, { signal }: { readonly signal?: AbortSignal } = {}): Promise<BackfillBaselineResult> {
        const scan = await this.scanGap(deps, { signal });
        return this.writeGapVia(deps.checkpointRepo, deps.sessionId, scan, signal);
    }

    /**
     * 把 {@link backfill} 包成 `backfill` 类型的 {@link IntegrityRepairOperation}。
     *
     * detect 与 backfillMissingBaselines 同款两段式判定（只读不写游标）：
     * - 没 live 文件 → needsRepair=false；
     * - 两段式短路（游标相等 / 新增段覆盖比对通过）→ needsRepair=false；
     * - 其余回退「找空窗」逻辑（只读不写）：存在空窗 → needsRepair=true，
     *   details 给出空窗起止位置。
     *
     * repair 直接调用 {@link backfill}，幂等安全（已有 checkpoint
     * 不会被覆盖）；repair 不写游标——残留旧游标只导致下次判定保守回退，无正确性影响。
     */
    // nm-style: keep-public — createOperation 成员是变更点 22 任务化后有意保留的 IntegrityRepairOperation 适配器（测试支持 API）：生产注册链（integrity-repair registry）主线起未接线，detect/repair 形态语义由 rollback-backfill-baseline-op.test.ts 守护，删适配器即丢该组断言。
    createOperation(deps: BackfillBaselineDeps): IntegrityRepairOperation {
        const { entryRepo, messageRepo, projectId, sessionId } = deps;
        // 对象字面量方法里的 this 指向字面量自身，类实例经局部捕获传入。
        const self = this;
        return {
            name: `baseline-checkpoint-backfill:session=${sessionId}`,
            kind: "backfill",
            async detect() {
                // 只判有无 live 文件：沿 deps 的 entryRepo 现扫（同 scanGap，通道可能来自事务回调）。
                const files = await entryRepo.listFileHeadsUnderPrefix(SessionFiles.workplaceRoot(projectId, sessionId));
                if (files.length === 0) {
                    return Result.ok({ needsRepair: false });
                }
                // 两段式判定先行：短路即确认无空窗，无需全量找空窗。
                const decision = await self.decideShortCircuit(deps);
                if (decision.kind === "short-circuit") {
                    return Result.ok({ needsRepair: false });
                }
                // 回退全量分支同样只要 id 与顺序：用头投影，避免为了「找最后一个有
                // checkpoint 的消息」把全会话正文解压一遍（见 backfill 注释）。
                const messages = await messageRepo.listMessageHeadersBySession(sessionId);
                if (messages.length === 0) {
                    return Result.ok({ needsRepair: false });
                }
                const firstGapIndex = await self.resolveFirstGapIndex(deps, messages);
                if (firstGapIndex >= messages.length) {
                    return Result.ok({ needsRepair: false });
                }
                return Result.ok({
                    needsRepair: true,
                    details: `session=${sessionId} 在第 ${firstGapIndex + 1} 条消息处开始有空窗，共 ${messages.length - firstGapIndex} 条缺 baseline checkpoint`,
                });
            },
            async repair() {
                await self.backfill(deps);
                return Result.ok(undefined);
            },
        };
    }
}
