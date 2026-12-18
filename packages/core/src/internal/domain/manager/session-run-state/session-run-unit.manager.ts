/**
 * 会话 run 单元状态机管理器（R14「核心收受理/状态机/写通/水合」的落点）。
 *
 * 从手机端 session-stream-unit-manager.service.ts 的生命周期段提取：per-session
 * 的 run 状态登记（受理 starting → RUN_STARTED running → 收尾 settled）、受理
 * 门禁（状态机登记 ∪ agent abort registry 双判据）、`session_run_state` 持久层
 * 的写通（starting/running 行 + 250ms 写通 coalescer + settle 落库）与重启水合
 * （扫 starting/running 行建中断现场、扫 settled 行回填「上次生成」）。
 *
 * 端上留投影 / 缓冲 / 通知 / 保活（R14 切分定案）：本管理器不订阅事件总线、
 * 不发通知、不持单元对象——端上单元的生命周期段经服务成员逐段改调本管理器
 * （经 §三 run 仓储行），缓冲/投影/通知/保活（mobile 文件头 :40-74）留端上。
 *
 * 与 agent abort registry 的关系：registry 由 turn 服务统一构建（共享泛化
 * registry + `ABORT_KEY.agent` 命名空间，键空间不变红线 R6），门禁的第二判据
 * 经 agentTurn 行的 isRunActive 读它——core 的 register 在 runAgentTurn 函数
 * 入口执行，受理即在途。
 *
 * @module domain/manager/session-run-state/session-run-unit-manager
 */

import type { SessionRunState, SessionRunStateSettleInput, SessionRunStatus } from "@/api/model/session-run-state/session-run-state.js";
import { StreamFinalRate } from "@/api/model/chat/stream-final-rate.js";
import { SESSION_KKV_DOMAIN_STREAM_METRICS as METRICS_DOMAIN, STREAM_METRICS_FINAL_RATE_KEY as FINAL_RATE_KEY } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { RunStateWritethroughCoalescer } from "@/internal/domain/component/session-run-state/run-state-writethrough.coalescer.js";

const log = LogFactory.create("agent.run-unit-state");

/** `session_run_state` 持久层窄口（SqliteSessionRunStateRepository 同名面：upsert / listByStatuses；settled 行由编排侧组行后覆盖写）。 */
export interface SessionRunStateStore {
    upsert(state: SessionRunState): Promise<Result<void, AppError>>;
    listByStatuses(statuses: readonly SessionRunStatus[]): Promise<Result<SessionRunState[], AppError>>;
}

/** 水合「上次生成」行：settled 行 + 从 session KKV 读回的冻结末值速率（行缺失/解析失败/runId 不一致即 null，不造数）。 */
export interface SessionRunHydratedSettled {
    readonly row: SessionRunState;
    readonly finalRateTokensPerSecond: number | null;
}

/** 水合结果：starting/running 行 = 中断现场（端上建 interrupted 单元）；settled 行 = 「上次生成」投影数据（端上组装投影）。 */
export interface SessionRunHydration {
    readonly interruptedRows: readonly SessionRunState[];
    readonly settledRows: readonly SessionRunHydratedSettled[];
}

/** {@link SessionRunUnitManager.acceptRun} 的受理入参。 */
export interface SessionRunAcceptInput {
    readonly sessionId: string;
    readonly projectId: string;
}

/** 受理即写 starting 行的占位（runId 未回填用空串，RUN_STARTED 到达后覆盖）。 */
const STARTING_ROW_RUN_ID = "";
const STARTING_ROW_ZERO_METRICS: Readonly<{ textChars: number; thinkingChars: number; completionTokens: number }> = {textChars: 0, thinkingChars: 0, completionTokens: 0};

export class SessionRunUnitManager {
    /** `session_run_state` 持久层窄口：sessionRunState 行的 upsert / listByStatuses 面（服务实现是仓储的逐字转发，行为与原构造注入的仓储一致）。 */
    private get store(): SessionRunStateStore { return CoreContainer.get("sessionRunStateService"); }

    /** 速率读回（水合 settled 行）用：内部行 sessionKkv。 */
    private get sessionKkv(): SessionKkvService { return CoreContainer.get("sessionKkv"); }

    /** per-session run 状态登记（内存状态机：受理 starting → running → settled；替换吸收=覆盖 set）。 */
    private readonly statuses = new Map<string, SessionRunStatus>();
    /** per-session 写通 coalescer（与 mobile 既有语义一致：受理/running 行一次性直写，delta 进节流窗）。 */
    private readonly writethroughs = new Map<string, RunStateWritethroughCoalescer>();

    /**
     * 受理门禁（mobile startRun 的 per-session 双判据）：该会话存在
     * starting|running 状态登记，或该会话已有在途 run——第二判据经 agentTurn
     * 行的 isRunActive 端口成员读同一份 agent abort registry（原构造注入
     * `agentAbortRegistry.has` 的同一判定；core 的 register 在 runAgentTurn 函数
     * 入口执行，受理即在途）——任一为真即拒绝。settled 登记不阻塞新 run
     * （interrupted 等终态在受理时被替换吸收，删旧建新）。
     */
    canAcceptRun(sessionId: string): boolean {
        const status = this.statuses.get(sessionId);
        if (status === "starting" || status === "running") {
            return false;
        }
        return !CoreContainer.get("agentTurnService").isRunActive(sessionId);
    }

    /** 该会话当前登记是否 starting|running（端上 isActiveUnit / hasActiveRun 的核心对应）。 */
    // nm-style: keep-public — 运行态活跃判定读口：agent run 服务与手机仓储经 runUnitManager 消费。
    isRunStateActive(sessionId: string): boolean {
        const status = this.statuses.get(sessionId);
        return status === "starting" || status === "running";
    }

    /**
     * 受理：登记 starting 并写 starting 行（一次性事件不走节流；runId 未回填
     * 用空串占位，RUN_STARTED 到达后覆盖）。杀进程落在受理空窗内时，重启
     * 水合会把该行识别为中断现场。
     */
    acceptRun(input: SessionRunAcceptInput): void {
        const {sessionId, projectId} = input;
        this.statuses.set(sessionId, "starting");
        this.recordRunState({
            sessionId,
            projectId,
            runId: STARTING_ROW_RUN_ID,
            status: "starting",
            startedAtMs: 0,
            ...STARTING_ROW_ZERO_METRICS,
            tokenSource: "heuristic",
            partialText: null,
            partialThinking: null,
            pendingChildrenJson: null,
            updatedAtMs: Date.now(),
        });
    }

    /**
     * RUN_STARTED 到达：状态机迁 running、按需挂写通 coalescer 并直接写
     * running 行（runId/startedAtMs 回填；一次性事件不走节流）。行由调用方
     * 从单元快照组装（端上缓冲/投影留端），经 {@link recordRunState} 落库。
     */
    markRunStarted(sessionId: string): void {
        this.statuses.set(sessionId, "running");
        this.beginRunWriteThrough(sessionId);
    }

    /** 按需挂写通 coalescer（幂等；mobile RUN_STARTED 分支的挂接语义）。 */
    beginRunWriteThrough(sessionId: string): void {
        if (!this.writethroughs.has(sessionId)) {
            this.writethroughs.set(sessionId, RunStateWritethroughCoalescer.create(state => this.store.upsert(state).then((saved) => {
                if (!saved.ok) {
                    log.error("run_state upsert failed", {sessionId: state.sessionId, err: saved.error});
                }
            })));
        }
    }

    /** 一次性覆盖写（fire-and-forget，失败吞错留日志；mobile upsertRunStateQuietly 同款）。 */
    recordRunState(state: SessionRunState): void {
        this.store.upsert(state).then((saved) => {
            if (!saved.ok) {
                log.error("run_state upsert failed", {sessionId: state.sessionId, err: saved.error});
            }
        }).catch(err => {
            log.error("run_state upsert failed", {sessionId: state.sessionId, err});
        });
    }

    /** 把当前快照 append 进该会话的写通 coalescer（无 coalescer no-op；mobile appendWritethroughSnapshot 同款）。 */
    writeThroughRunState(state: SessionRunState): void {
        const writethrough = this.writethroughs.get(state.sessionId);
        if (writethrough == null) {
            return;
        }
        writethrough.append(state);
    }

    /** step 边界立即刷（落盘行反映 step 边界状态，而非 append 时刻的旧 partial）。 */
    flushRunState(sessionId: string): void {
        this.writethroughs.get(sessionId)?.flush();
    }

    /**
     * 收尾：先丢弃写通 coalescer 的在途 pending 再写 settled 行——不 flush
     * （pending 里的旧 partial 马上要被 settle 覆盖，flush 只是多一次无效写；
     * 更重要的是杜绝在途定时器把 settled 行覆盖回 running）。settled 行落库
     * （partial 清空、metrics 保留——组行契约与持久层服务 settle 一致）+
     * 状态机登记 settled。
     */
    settleRunState(input: SessionRunStateSettleInput): void {
        const inflight = this.writethroughs.get(input.sessionId);
        if (inflight != null) {
            this.writethroughs.delete(input.sessionId);
            inflight.dispose();
        }
        this.statuses.set(input.sessionId, "settled");
        // settled 行 = metrics 字段 + partial 三段清空（与持久层服务 settle 同一契约；
        // 仓储面只有 upsert，组行后覆盖写）。
        this.store.upsert({...input, status: "settled", partialText: null, partialThinking: null, pendingChildrenJson: null}).then((saved) => {
            if (!saved.ok) {
                log.error("run_state settle failed", {sessionId: input.sessionId, err: saved.error});
            }
        }).catch(err => {
            log.error("run_state settle failed", {sessionId: input.sessionId, err});
        });
    }

    /** 遗忘会话：在途写通 coalescer 尽力 flush + dispose 收口、状态机出表（mobile forgetSession 的持久层侧对应）。 */
    forgetRunState(sessionId: string): void {
        const writethrough = this.writethroughs.get(sessionId);
        if (writethrough != null) {
            this.writethroughs.delete(sessionId);
            writethrough.flush();
            writethrough.dispose();
        }
        this.statuses.delete(sessionId);
    }

    /**
     * 重启水合（单飞幂等由调用方负责）：扫持久层行恢复内存现场。
     *
     * - `status IN (starting,running)` → 中断现场行（端上建 interrupted 态单元，
     *   partial/指标/startedAtMs/pendingChildren 从行恢复）；
     * - `status = settled` → 「上次生成」行 + 冻结末值速率（速率从 session KKV
     *   读回，run_state 不存速率；快照没带 runId 兼容采用，带 runId 但与 settled
     *   行不一致视为缺值——不把上一轮的速度拼到本轮上；行缺失/解析失败即省略
     *   速率段，不造数、不报错）。
     */
    async hydrateRunStates(): Promise<Result<SessionRunHydration, AppError>> {
        const interruptedResult = await this.store.listByStatuses(["starting", "running"]);
        if (!interruptedResult.ok) {
            return Result.err(interruptedResult.error);
        }
        const settledResult = await this.store.listByStatuses(["settled"]);
        if (!settledResult.ok) {
            return Result.err(settledResult.error);
        }
        const settledRows: SessionRunHydratedSettled[] = [];
        for (const row of settledResult.value) {
            // 冻结末值速率从 session KKV 读回；KKV 缺失/解析失败即省略速率段。
            let rawRate: string | null = null;
            if (this.sessionKkv != null) {
                const rateResult = await this.sessionKkv.get(row.sessionId, METRICS_DOMAIN, FINAL_RATE_KEY);
                rawRate = rateResult.ok ? rateResult.value : null;
            }
            // 快照没带 runId（旧格式/身份未知）→ 兼容采用；带 runId 但与 settled
            // 行不一致（settled 行被新 run 覆盖、KKV 还留着上一轮残留的竞态窗口）
            // → 视为缺值，不把上一轮的速度拼到本轮「上次生成」上。
            const rateSnapshot = StreamFinalRate.parseSnapshot(rawRate);
            const snapshotRunId = rateSnapshot?.runId;
            const mismatch = snapshotRunId != null && snapshotRunId !== row.runId;
            let finalRate: number | null = null;
            if (rateSnapshot != null && !mismatch) {
                finalRate = rateSnapshot.rate;
            }
            settledRows.push({row, finalRateTokensPerSecond: finalRate});
        }
        return Result.ok({interruptedRows: interruptedResult.value, settledRows});
    }

    /**
     * 冻结末值速率落库 / 清残留（stream-metrics-tokens，R14 收口端上收尾段的
     * session KKV 直写）：payload 非空 = serialize 后写 KKV（runId 为本次 run
     * 身份加固字段——水合读回时与 settled 行 runId 比对，空串省略该字段，写出
     * 即旧格式值）；payload 空 = 删掉上一轮残留（本轮无速率时必须清，否则水合
     * 按 sessionId 读回会把旧速率拼到本轮「上次生成」上）。展示派生值——写
     * 失败只丢速率段，吞错留日志（端上同款）。KKV 未注入（内存模式）no-op。
     */
    // nm-style: keep-public — 生产活代码：run-agent-turn.service.ts:452 writeSessionFinalRate 经实例字段 runUnitManager（声明类型即本类）调用，检测器按名计数漏计该调用点。
    writeFinalRate(sessionId: string, payload: {readonly rate: number; readonly tokens: number; readonly atMs: number; readonly runId?: string} | null): void {
        if (this.sessionKkv == null) {
            return;
        }
        if (payload == null) {
            this.sessionKkv.delete(sessionId, METRICS_DOMAIN, FINAL_RATE_KEY).then((deleted) => {
                if (!deleted.ok) {
                    log.warn("final rate delete failed", {sessionId, err: deleted.error});
                }
            }).catch(err => {
                log.warn("final rate delete failed", {sessionId, err});
            });
            return;
        }
        const serialized = StreamFinalRate.serializeSnapshot(payload);
        this.sessionKkv.set(sessionId, METRICS_DOMAIN, FINAL_RATE_KEY, serialized).then((saved) => {
            if (!saved.ok) {
                log.warn("final rate persist failed", {sessionId, err: saved.error});
            }
        }).catch(err => {
            log.warn("final rate persist failed", {sessionId, err});
        });
    }
}
