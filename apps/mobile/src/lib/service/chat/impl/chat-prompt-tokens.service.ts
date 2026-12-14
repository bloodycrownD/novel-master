/**
 * Chat meta bar token labels (aligns with CLI `prompt render --tokens`).
 *
 * @module lib/service/chat/impl/chat-prompt-tokens.service
 *
 * Boundary: R15 起会话读口计算段（build → 模型解析 → override 解析 → resolve →
 * contextWindow）下沉核心 `PromptUsageService.estimateSession`（弃权沿 null——
 * 裁决 A），消息级兜底链下沉 `estimateSessionFallback`；本文件只留端上调度壳
 * （防抖/在途/补跑/升级轮，端上交互节奏，边界内）与 `format` 标签两行（纯展示
 * 格式化，边界①，两端各留）。{@link ChatPromptTokensService.loadResilient} 的
 * null 弃权沿空串哨兵收场（error-matrix-final R3：hook 侧对空串不写 meta）。
 *
 * stream-metrics-native ④：两处「拿不到模型 / 构建失败」的早退路径已随 R15
 * 走核心 heuristic 家族读口（`counterKind: "heuristic"`、`estimated: true`——
 * **近似**这件事不变，读数口径单源在核心 PromptUsageApprox.countFallback）。
 *
 * 类形态（spec §5.5）：`ChatPromptTokensService`（label 面）与 `PreciseUpgrade`
 * （upgrade 面）依赖为类内取值属性；两对象无实例状态，共享的模块级槽族（在途登记 /
 * 补跑槽 / 延迟计时 / 刷新代数）跨代存活（spec §4.3）。label 经登记行 promptUpgrade
 * 现取同装配对的 upgrade 实例保留原闭包互引语义（label 的 loadResilient 驱动 upgrade
 * 起跑、upgrade 的 run 回调 loadWithFlag）；loadWithFlag/loadFallback/format 是
 * promptUsageRepository 参数化的模块级装配（无实例状态，多对并存经同一批模块槽共享状态）。
 */

import {type SessionTokenStats} from '@novel-master/core/model/tokenizer';
import {type PromptUsageService} from '@novel-master/core/service/tokenizer';
import {TokenCountCancelledError} from '@novel-master/core/driver/nmtp';
import {Result, AppError} from '@novel-master/core/common';
// badge/label 走 common 入口取真身实现（token-source-label 单源；本套件的
// jest 会整体 mock `@novel-master/core/service/provider`，经 common 直取可让 T-TL4
// 对拍 core 真实现而非 mock 行为）。
import {TokenFormat} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {AppLog} from '@/lib/utils/app-log';
import {StreamTokenEstimator} from '../../../logic/chat/stream-token-estimator';
import type {SessionPromptScope} from '../port/session-prompt-input.port';
import type {BailCheck, ChatPromptTokenLabel, TokenLabelFrame, TokenLabelOptions, TokenLabelResult, UpgradeRequest} from '../port/chat-prompt-tokens.port';

/** 会话身份（可空）：延迟计时/在途取消的统一入参形态。 */
type SessionId = string | null | undefined;

/**
 * 后台精确升级在途登记（按 sessionId）：值是**这一轮的轮次号与模型身份**。
 *
 * 从 Set<string> 升成 Map（tokenizer-switch-stall，2026-11-05）的原因是切模型
 * 要能主动取消在途轮：取消后新轮立刻起跑，旧轮 finally 若按 sessionId 无条件
 * `delete`，会把新轮的标记一起抹掉（后续升级请求全部被当成「无在途」而并发
 * 堆叠）。按轮次号比对后，旧轮只能摘自己的标记。
 */
const preciseUpgradeInflight = new Map<string, {round: number; savedModelId: string}>();

/** 读数链路开发期留痕（错误通道迁移四期新增两处 Result 失败留痕走 logger，不占裸 console 基线；catch 通道两处已随裸 console 清理并入本 logger）。 */
const upgradeLog = AppLog.create('chat.prompt-tokens');

/** 轮次号自增源（模块内 holder，对象管理）：只在 `ChatPromptTokenLabel.loadResilient` 构造请求时消费。 */
const preciseUpgradeRoundCounter = { seq: 0 };

/**
 * 精确升级的启动延迟（2026-10-01 设 2500：升级轮是秒级重活且不可中断，首帧后
 * 立刻启动会堵「进会话就开始交互」的窗口）。
 *
 * **token-count-perf-r2 Part D 收窄至 800**：当初要躲的三样重活已被逐个拆雷——
 * 家族计数挪进 Kotlin 原生线程（不占 JS/单 SQLite 争用只剩装配）、轮次可取消
 * （侧滑即杀）、计数本体实测 200~500ms。剩余风险只有 JS 侧 ~200-400ms 的整串
 * 装配，800ms 窗口足够让它错开切会话动画；再长的延迟就是把「数字晚亮」的代价
 * 白送给用户。延迟到期时的弃权判据（视图已切走/run 在途即不跑）保持不变。
 *
 * 导出：测试的「还原默认值 / 推进假计时器」一律引用本常量——生产延迟一调，
 * 测试里的字面量会静默变成错值（cr2-B-2）。
 */
export const PRECISE_UPGRADE_START_DELAY_MS = 800;
/** 启动延迟的运行时槽（模块内 holder，对象管理；测试经 setDelayForTests 注入小值）。 */
const preciseUpgradeDelaySlot = {
    ms: PRECISE_UPGRADE_START_DELAY_MS,
};

/** 升级轮启动延迟计时器（按 sessionId）：由 {@link PreciseUpgrade.cancelDelay} 收口。 */
const preciseUpgradeDelayTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 升级补跑槽（按 sessionId，只留最新一次）：升级在途期间又来了「同样是估算
 * 档」的更新首帧时，把这一次的升级请求记下，等在途轮落定后立刻补跑。
 */
const preciseUpgradeQueued = new Map<string, UpgradeRequest>();

/**
 * 会话首帧刷新代数（升级回调新鲜度闸，cr-fix-spec-r2 s2/B-1）：每次
 * `ChatPromptTokenLabel.loadResilient` 首帧成功即 `gen++`。升级轮起步时记录
 * 当时代数，回调前比对——不等则丢弃：升级在途的 ~5.8s 里若发生切模型/新
 * 消息触发的刷新（必有新首帧、gen 必变），旧家族的精确标签（如 `glm =`）
 * 不得覆盖新首帧读数。
 */
const sessionRefreshGen = new Map<string, number>();

/**
 * 升级轮的弃权判据：发起方的 shouldBail 命中，或代数已变（期间已有更新的
 * 首帧——切模型/新消息，本轮读数必被新鲜度闸丢弃）。gen 在轮次起步取定是
 * 刻意的时序约束，签名化把该约束显性化（真机实证：白跑轮 `settle gen=4
 * current=5` 烧掉 1004ms）。
 */
function upgradeBailCheck(request: UpgradeRequest, sessionId: string, gen: number): boolean {
    return request.shouldBail?.() === true || (sessionRefreshGen.get(sessionId) ?? 0) !== gen;
}

/**
 * 占用标签（源记号 + =/≈ 连接符 + pct + 占比）由 core 的
 * `TokenFormat.sourceBadge` + `TokenFormat.contextUsageLabel` 统一给出。
 */
function format(r: TokenLabelResult): string {
    const badge = TokenFormat.sourceBadge(r.source, r.counterKind, r.estimated);
    return TokenFormat.contextUsageLabel(r.tokenCount, r.contextWindow, badge);
}

/**
 * 首帧/升级轮共用的读口装配（原闭包 loadWithFlag，promptUsageRepository 参数化）：计算段全部
 * 改调核心 `estimateSession`（R15 合并单源），本装配只剩弃权哨兵映射与标签
 * 加工——core 弃权沿 `null` 到达（裁决 A），收成空串哨兵（保留旧标签）。
 * 取消哨兵 catch 在端上：core 读口不吞 TokenCountCancelledError（驱动桥抛
 * core 同型），端上 catch 收空串哨兵的口径逐字保留。
 */
const loadWithFlag = async (promptUsageRepository: PromptUsageService, scope: SessionPromptScope, preferEstimate: boolean, shouldBail?: BailCheck): Promise<Result<TokenLabelFrame, AppError>> => {
    let stats: SessionTokenStats | null;
    try {
        const opt = shouldBail != null ? {shouldBail} : undefined;
        const read = await promptUsageRepository.estimateSession({projectId: scope.projectId, sessionId: scope.sessionId, preferEstimate, ...(opt ?? {})});
        if (!read.ok) {
            // core 读口的已知失败（build 链/模型解析/contextWindow）：沿 Result
            // 通道上抛，调用方 resilient 按 !ok 回落 fallback（与旧异常通道同终端）。
            return Result.err(read.error);
        }
        stats = read.value;
    } catch (error) {
        if (error instanceof TokenCountCancelledError) {
            // 取消收口（tokenizer-native-cancel）：在途原生计数被 cancelPreciseUpgrade
            // 撤掉。与 bail 同款收成空串哨兵——不重试、不回落 fallback（重算一遍等于
            // 取消白做），也不打 warn（取消不是失败）。哨兵类型归属 core（tokenizer-
            // convergence）：驱动桥抛 core TokenCountCancelledError，app 侧 catch 同型。
            return Result.ok({label: '', upgradeWorthy: false});
        }
        // 已知失败原样透传；未知异常（非 AppError）转 INFRA_UNEXPECTED_ERROR
        // （detail 带原文、cause 挂原错误）——调用方 resilient 按 !ok 回落 fallback
        // （与旧异常通道同终端），run 的 !ok 分支留痕返回。
        if (error instanceof AppError) {
            return Result.err(error);
        }
        return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: error instanceof Error ? error.message : String(error)}, {cause: error}));
    }
    if (stats == null) {
        // run 起步后中途弃权（error-matrix-final R3：弃权沿 null 哨兵到达）：
        // label 空串是「保留旧标签」哨兵（hook 侧对空串不写 meta），不走
        // fallback——fallback 会再算一遍，恰是要避免的。
        return Result.ok({label: '', upgradeWorthy: false});
    }
    return Result.ok({
        label: format({...stats}),
        upgradeWorthy: stats.source === 'local' && stats.estimated,
        // 模型身份随首帧带出：升级轮用它区分「切模型」（旧轮读数必被丢弃，可取消）
        // 与「同模型的内容变化」（旧轮仍值得跑完，靠补跑槽收敛）。
        savedModelId: stats.savedModelId,
    });
};

/**
 * 消息级兜底装配（原闭包 loadFallback）：拉消息/可见过滤/`${role}: ${body}`
 * 拼串/heuristic 计数/模型探测整段已下沉核心 `estimateSessionFallback`
 * （R15，主代理裁决），本装配只剩读口转调与标签加工——核心弃权沿 null
 * 到达（裁决 A），收成空串哨兵（hook 对空串不写 meta，保留旧标签）。
 */
const loadFallback = async (promptUsageRepository: PromptUsageService, scope: SessionPromptScope): Promise<Result<string, AppError>> => {
    const fallback = await promptUsageRepository.estimateSessionFallback({projectId: scope.projectId, sessionId: scope.sessionId});
    if (!fallback.ok) return Result.err(fallback.error);
    if (fallback.value == null) return Result.ok('');
    return Result.ok(format({...fallback.value}));
};

/**
 * 后台精确升级的生命周期收口（延迟计时 / 在途原生计数 / 轮次跑动）：无实例
 * 状态，全部共享模块级槽族（跨代存活）；run 经 loadWithFlag 装配跑升级轮。
 */
export class PreciseUpgrade {
    // token 读口仓储行（promptUsageRepository，R15 合并单源）：取值属性，调用时才查登记表。
    private get promptUsageRepository() {
        return Container.get('promptUsageRepository');
    }

    /**
     * 测试口：置 0 = 立即启动（不经 setTimeout，微任务节奏即可断言升级轮，
     * 与延迟引入前的旧实现时序一致）——存量两阶段用例靠它保持零改动；
     * 新增「延迟启动」用例还原默认值后用假计时器推进。
     *
     * nm-style: keep-public — 测试接缝（port 窄口成员，spec §5.3 测试支持 API）：
     * 唯一消费者是测试的「还原默认值 / 推进假计时器」，port 注释明载。
     */
    setDelayForTests(ms: number): void {
        preciseUpgradeDelaySlot.ms = ms;
    }

    /**
     * 收口某会话**仍挂起**的精确升级延迟计时（换会话 / hook 卸载时调用）。
     *
     * ⚠ 语义硬约束（cr2-E-2）：只清 timer 是不够的，**必须连 inflight 与补跑槽一起
     * 清**。`run` 的 finally 是 `preciseUpgradeInflight` /
     * `preciseUpgradeQueued` 的唯一清理点；延迟计时一旦被清，那轮 run 永不执行、
     * finally 永不跑，于是该会话的精确升级被**永久楔死在估算档**（后续所有升级请求
     * 只往补跑槽里排队、无人排空）——比原 bug 更隐蔽的回归。
     *
     * 「仅当计时器仍挂起才收口」：timer == null 有两种情形——这一轮已经起跑
     * （延迟到期、回调把 timer 摘掉），或回调已出队但还没轮到执行。两种都交给
     * run 一侧收口：前者由它的 finally 清理，后者被回调入口的归属
     * 守卫挡掉、根本不跑。
     * 会话 id 传 null/undefined 同理无事可做（该会话没有挂起计时）。
     */
    cancelDelay(sessionId: SessionId): void {
        if (sessionId == null) {
            return;
        }
        const timer = preciseUpgradeDelayTimers.get(sessionId);
        if (timer == null) {
            // 已起跑：在途/补跑槽的生命周期归 run 的 finally 管。
            return;
        }
        clearTimeout(timer);
        preciseUpgradeDelayTimers.delete(sessionId);
        preciseUpgradeInflight.delete(sessionId);
        preciseUpgradeQueued.delete(sessionId);
    }

    /**
     * 收口某会话**在途**的原生精确计数（换会话 / hook 卸载时与
     * {@link PreciseUpgrade.cancelDelay} 并调，tokenizer-native-cancel）。
     *
     * 与 delay 收口的分工：delay 收口的是「还没起跑的延迟窗口」，本函数收口的是
     * 「已经过了桥、正在 Kotlin 队列里跑的整串计数」——那一轮秒级，R8 实锤侧滑退出
     * 会被它堵住。两者触发条件逐条等价，所以 hook 两处都并调。
     *
     * ⚠ 与 cr2-E-2 同族的另一条硬约束：本函数**只发指令、不碰生命周期**。在途轮的
     * inflight/补跑槽仍由 `run` 的 finally 唯一清理——外部代摘会踩掉
     * 那轮自己的 finally，会话楔死估算档比不取消更糟。取消后该轮会带着
     * `TokenCountCancelledError` 收场（loadWithFlag catch 收成空串哨兵），finally
     * 照常跑，补跑槽照常排空。
     *
     * 取消指令经核心读口的 `cancelSessionCounts` 成员下发（R15：能力槽收进核心
     * 读口，app 不再直引注册中心）。无在途轮 / 无会话 id / 驱动未注入取消能力
     * 时均为 no-op 不抛。
     */
    cancel(sessionId: SessionId): void {
        if (sessionId == null) {
            return;
        }
        this.promptUsageRepository.cancelSessionCounts(sessionId);
    }

    /**
     * 跑一轮后台精确升级；落定后若补跑槽里有排队的请求，按最新一次接着跑。
     *
     * 补跑这一层是必需的（2026-09-30 手动压缩实锤）：在途轮的精确结果会被新鲜度
     * 闸丢弃（gen 已推进），而新一轮又被在途标记挡掉——**两头一堵，chip 就停在
     * 估算档 `gpt ≈`**。手动压缩这类一次性动作恰好会连发两次刷新（transcript
     * 重载 + 显式刷新），之后往往没有「下一次触发」，所以旧注释里「被丢弃的升级
     * 由下次刷新自愈」并不成立。补跑仍保证同会话同时只有一轮在途（不堆叠并发
     * 计数），只是把它从「丢弃即终」改成「丢弃即重来」；一旦某一轮跑完，L1 里就
     * 有了该内容的精确条目，后续首帧直接命中精确档、不再排队，链条自然收敛。
     */
    start(sessionId: string, request: UpgradeRequest): void {
        // 在途标记在延迟窗口起就算数：延迟期间再来的升级请求必须走补跑槽，
        // 否则去重失效、同会话两轮整串计数并发。
        //
        // 入口先收口上一轮的挂起计时（cr2-E-2）：本轮把它顶替了，旧 timer 的回调
        // 不会再跑，于是它的 finally 也不会来摘 inflight——不在这儿代摘，该会话的
        // inflight 标记会一直挂着，后续请求全部被挡进补跑槽、无人排空（楔死在估算
        // 档）。旧代码在这里读 `prev` 却写在 setTimeout 之后，清的是刚建好的本轮
        // 计时器（死代码，且真把本轮升级自己掐了）。
        const prevTimer = preciseUpgradeDelayTimers.get(sessionId);
        if (prevTimer != null) {
            clearTimeout(prevTimer);
            preciseUpgradeDelayTimers.delete(sessionId);
            preciseUpgradeInflight.delete(sessionId);
        }
        preciseUpgradeInflight.set(sessionId, {
            round: request.round,
            savedModelId: request.savedModelId,
        });
        if (preciseUpgradeDelaySlot.ms <= 0) {
            void this.run(sessionId, request);
            return;
        }
        const timer = setTimeout(() => {
            // 已被新轮顶替（切模型/换会话）的旧计时器，即便回调已入队也不得起飞：
            // clearTimeout 只能撤回**未到期**的，回调入队后照样执行。旧 request 起步时
            // 才取代数（取到的是新代数），gen 闸会放行，于是与新轮并发跑整串计数；
            // 且这里的 delete 会抹掉新轮刚登记的 timer 条目，cancelDelay
            // 随后误判「无挂起计时」，不再收口新轮的 inflight/补跑槽。
            if (preciseUpgradeDelayTimers.get(sessionId) !== timer) {
                return;
            }
            preciseUpgradeDelayTimers.delete(sessionId);
            void this.run(sessionId, request);
        }, preciseUpgradeDelaySlot.ms);
        preciseUpgradeDelayTimers.set(sessionId, timer);
    }

    /**
     * 升级轮本体（延迟到期后跑）：起步先查弃权（延迟窗口里视图已切走/run 已
     * 起步的话，这轮重活一行都不跑），其余语义与原实现一致（新鲜度闸 + 补跑槽）。
     */
    async run(sessionId: string, request: UpgradeRequest): Promise<void> {
        // 只有仍是自己的轮次才继续：被顶替/被取消的旧轮（含「计时器回调已入队才被
        // clearTimeout」那条路径）在这里就退出，与 finally 的 stillOwner 同判据。
        if (preciseUpgradeInflight.get(sessionId)?.round !== request.round) {
            return;
        }
        // 代数在轮次起步时取（同步段）：首帧轮取到发起它的那一代，补跑轮取到最新一代。
        const gen = sessionRefreshGen.get(sessionId) ?? 0;
        // 代数已变 = 期间已有更新的首帧：在 build 分段与整串计数之前就弃权，
        // 切模型的旧轮不再白跑一整轮装配（判据本体见 upgradeBailCheck）。
        try {
            if (upgradeBailCheck(request, sessionId, gen)) {
                return;
            }
            const precise = await loadWithFlag(this.promptUsageRepository, request.scope, false, () => upgradeBailCheck(request, sessionId, gen));
            if (!precise.ok) {
                // 升级失败保持首帧估算标签（错误通道迁移四期：与旧 catch 同款留痕，
                // cr-fix-spec-r2 full/I-1——静默失败会让 chip 永停估算档且无从排查）。
                upgradeLog.warn('prompt token precise upgrade failed', {
                    sessionId,
                    error: precise.error,
                });
                return;
            }
            if (
                // 空串 = 中途弃权（run 已起步）：没有新读数可回调，也不能当失败留痕。
                precise.value.label !== '' &&
                sessionRefreshGen.get(sessionId) === gen &&
                precise.value.label !== request.baselineLabel
            ) {
                request.onPreciseUpgrade(precise.value.label);
            }
        } catch (error) {
            // 升级失败保持首帧估算标签；下次刷新/api 真值自愈。开发期留痕
            // （cr-fix-spec-r2 full/I-1）：静默失败会让 chip 永停估算档且无从排查。
            upgradeLog.warn('prompt token precise upgrade failed', {sessionId, error});
        } finally {
            // 只摘自己这一轮：切模型取消后新轮已用新轮次号登记，无条件 delete 会把
            // 新轮的标记一起抹掉，后续升级请求就再无在途去重可用。
            const inflight = preciseUpgradeInflight.get(sessionId);
            const stillOwner = inflight?.round === request.round;
            if (stillOwner) {
                preciseUpgradeInflight.delete(sessionId);
            }
            // 补跑槽同样只在 owner 时排空：被切模型取消的旧轮若抢着排空，会把新轮
            // 刚排进槽的补跑请求提前放出来，同会话出现两轮并发整串计数（两轮 JS
            // 装配 + 两轮原生排队），正是这轮要消灭的队列堆积。非 owner 直接退出，
            // 排队请求交给当前 owner 的 finally 接手。
            const queued = stillOwner ? preciseUpgradeQueued.get(sessionId) : undefined;
            if (queued != null) {
                preciseUpgradeQueued.delete(sessionId);
                this.start(sessionId, queued);
            }
        }
    }
}

/**
 * 会话首帧/两阶段的 token 占用标签读口（load 家族：单发 / resilient / fallback）。
 * 经登记行 promptUpgrade 现取同装配对的 {@link PreciseUpgrade}（原闭包互引：
 * loadResilient 驱动 upgrade 起跑），升级实例无实例状态、经同一批模块槽共享。
 */
export class ChatPromptTokensService implements ChatPromptTokenLabel {
    // 同装配对的 upgrade（原闭包互引：loadResilient 驱动 upgrade 起跑）——经登记行
    // promptUpgrade 取（条目行：PreciseUpgrade 无实例状态、可变状态在模块级槽族，
    // 行缓存换代清空与字段自造行为一致；原「登记行 + 字段自造」双装配路径收成登记行单路径）。
    private get upgrade() {
        return Container.get('promptUpgrade');
    }

    // 依赖全部取值属性：promptUsageRepository/runRepository 走登记行，sessions/providerModels/agentRegistry 走条目，调用时才查登记表。
    private get promptUsageRepository() {
        return Container.get('promptUsageRepository');
    }
    private get runRepository() {
        return Container.get('runRepository');
    }
    private get sessions() {
        return Container.get('sessions');
    }
    private get providerModels() {
        return Container.get('providerModels');
    }
    private get agentRegistry() {
        return Container.get('agentRegistry');
    }

    /**
     * 占用标签（源记号 + =/≈ 连接符 + pct + 占比）由 core 的
     * `TokenFormat.sourceBadge` + `TokenFormat.contextUsageLabel` 统一给出。
     */
    readonly format: ChatPromptTokenLabel['format'] = r => format(r);

    /**
     * 单发标签（完整口径：api 优先、miss 走家族计数器）。两阶段 UI 刷新用
     * {@link ChatPromptTokensService.loadResilient}；本函数留给单测与一次性取数场景。
     */
    async load(scope: SessionPromptScope): Promise<Result<string, AppError>> {
        return (await loadWithFlag(this.promptUsageRepository, scope, false)).map(frame => frame.label);
    }

    async loadResilient(scope: SessionPromptScope, options?: TokenLabelOptions): Promise<Result<string, AppError>> {
        let first: Result<TokenLabelFrame, AppError>;
        const bail = options?.shouldBail;
        try {
            first = await loadWithFlag(this.promptUsageRepository, scope, true, bail);
            if (!first.ok) {
                // 首帧已知失败（错误通道迁移四期）：与未知异常同款回落 fallback。
                upgradeLog.warn('prompt count failed, message fallback', {
                    sessionId: scope.sessionId,
                    error: first.error,
                });
                return loadFallback(this.promptUsageRepository, scope);
            }
        } catch (error) {
            upgradeLog.warn('prompt count failed, message fallback', {sessionId: scope.sessionId, error});
            return loadFallback(this.promptUsageRepository, scope);
        }
        const frame = first.value;
        // 中途弃权（run 已起步）：返回空串哨兵——hook 侧对空串不写 meta（保留
        // 旧标签）、不推进代数（本轮没有产生新首帧，旧升级轮的新鲜度闸不受影响）。
        if (frame.label === '') {
            return Result.ok('');
        }
        const sessionId = scope.sessionId;
        const gen = (sessionRefreshGen.get(sessionId) ?? 0) + 1;
        sessionRefreshGen.set(sessionId, gen);
        // run 在途抑制（2026-09-30 真机实锤）：精确升级的整串装配 + 原生计数与发送链
        // 共享 JS 线程与单条 SQLite 连接——压缩/切模型后 API 基线失效的会话里，发送
        // 触发的升级轮曾把 40 条消息会话的前奏从亚秒拖到 11s（期间停止信号无观察点
        // 可兑现，用户连点 15 次无效）。run 在途时跳过升级（chip 保持估算档），run
        // 结束后的刷新（onSettled → transcript 变化）会补上——彼时无竞争。
        const runInFlight = this.runRepository.isRunActive(sessionId);
        const onPreciseUpgrade = options?.onPreciseUpgrade;
        if (frame.upgradeWorthy && onPreciseUpgrade != null && !runInFlight) {
            const request: UpgradeRequest = {
                scope,
                baselineLabel: frame.label,
                onPreciseUpgrade,
                // 升级轮中途弃权判 run 在途（不判 hasLabel——那是 hook 的展示层判据，
                // 升级无论有没有旧标签都不该与发送链竞争），叠加调用方的追加判据
                // （视图切走：升级不该与退出竞争，见 options.shouldBailPrecise 注释）。
                shouldBail: () => this.runRepository.isRunActive(scope.sessionId) || options?.shouldBailPrecise?.() === true,
                round: ++preciseUpgradeRoundCounter.seq,
                savedModelId: frame.savedModelId ?? '',
            };
            const inFlight = preciseUpgradeInflight.get(sessionId);
            if (inFlight != null && inFlight.savedModelId !== request.savedModelId) {
                // 切模型（tokenizer-switch-stall）：旧轮的读数必被新鲜度闸丢弃，而它正
                // 占着单线程原生 executor——切模型前 gemini/gemma 走 SP 整串 encode 实测
                // 8.4s（本 PR 起转 HF，但 13.7MB 词表的首次加载与整串 encode 仍是秒级），
                // 期间任何计数只能排队，这正是「切模型频繁时卡住线程」的本体。
                // 先撤在途轮再起新轮。取消的生效边界要说清：原生侧只有「任务出队时」和
                // 「词表加载后、encode 之前」两个检查点（分段计数已于 2026-11-06 移除，
                // 那条路径走不到）——已经进 encode 的那一轮仍会把新轮挡在单线程
                // executor 后面，属本轮已知残留，别误以为 cancel 能抢占 encode。
                this.upgrade.cancel(sessionId);
                preciseUpgradeQueued.delete(sessionId);
                preciseUpgradeInflight.delete(sessionId);
                this.upgrade.start(sessionId, request);
            } else if (inFlight != null) {
                // 同模型的内容变化：在途轮虽然产物过期，词表与前缀仍复用得上，不取消；
                // 请求排进补跑槽，在途轮落定后立刻补跑。
                preciseUpgradeQueued.set(sessionId, request);
            } else {
                this.upgrade.start(sessionId, request);
            }
        }
        return Result.ok(frame.label);
    }

    // run 在途判定的薄委托（§7.2）：hook 的防抖冻结/弃权判据经这里读核心 run 服务。
    readonly isAgentRunInFlight: ChatPromptTokenLabel['isAgentRunInFlight'] = sessionId => this.runRepository.isRunActive(sessionId);

    // 实时 token 估算的编码提示预热薄委托（§7.3）：转发 StreamTokenEstimator，
    // hint runtime 三成员方法体现取（取值属性懒解析，重建后读到新代条目）。
    // nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：useChatTabScope 经登记行
    // 触达的唯一通道（port 窄口成员），不按单点引用内联。
    readonly primeModelHint: ChatPromptTokenLabel['primeModelHint'] = sessionId => {
        StreamTokenEstimator.primeModelHint({sessions: this.sessions, agentRegistry: this.agentRegistry, providerModels: this.providerModels}, sessionId);
    };
}
