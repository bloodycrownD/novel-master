/**
 * 会话首帧/两阶段 token 占用标签读口与后台精确升级生命周期收口的手机端端口：
 * 成员 = useChatTabScope 与测试实际调用过的方法并集（窄口镜像）；升级轮的
 * start/run 与共享模块状态（在途登记 / 补跑槽 / 延迟计时）住同一 impl 文件——
 * 两个对象共享状态且互相调用，不能拆文件。实现住
 * `../impl/chat-prompt-tokens.service.ts`。
 */
import type {Result, AppError} from '@novel-master/core/common';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {SessionPromptScope} from '../session-prompt-input.service';

/** 弃权判据：真值即本轮刷新让路。 */
export type BailCheck = () => boolean;

/**
 * 占用标签（源记号 + =/≈ 连接符 + pct + 占比）由 core 的
 * `TokenFormat.sourceBadge` + `TokenFormat.contextUsageLabel` 统一给出，
 * 不再自备一份映射（与 desktop main 的 buildTokenStats 同源同形）。
 */
export type TokenLabelResult = {
    tokenCount: number;
    estimated: boolean;
    counterKind: string;
    source?: 'api' | 'local';
    contextWindow?: number;
};

/** 一帧标签读数：`label === ''` 是「中途弃权」哨兵（hook 对空串不写 meta）。 */
export type TokenLabelFrame = {
    label: string;
    upgradeWorthy: boolean;
    savedModelId?: string;
};

/** 一次后台精确升级请求：轮次起步时所需的全部上下文。 */
export type UpgradeRequest = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly scope: SessionPromptScope;
    /** 发起它的首帧标签：精确标签与之一致时不必回调（读数没变）。 */
    readonly baselineLabel: string;
    readonly onPreciseUpgrade: (label: string) => void;
    /** 升级轮的中途弃权判定（run 起步即撤——升级永远不该与发送链竞争）。 */
    readonly shouldBail?: () => boolean;
    /** 本轮轮次号：在途登记与 finally 清理都按它比对，切模型取消后旧轮不会误删新轮标记。 */
    readonly round: number;
    /** 本轮计数针对的模型身份（解析失败时为空串）：切模型判据。 */
    readonly savedModelId: string;
};

// nm-style: keep-public — 类型位置经 namespace 访问：useChatTabScope.ts:175 promptTokens.TokenLabelOptions
export type TokenLabelOptions = {
    /** 首帧估算档的后台精确升级回填。 */
    readonly onPreciseUpgrade?: (label: string) => void;
    readonly shouldBail?: BailCheck;
    /**
   * 精确升级轮的追加弃权判据（2026-10-01 侧滑退出被堵实锤）：升级是秒级
   * 后台重活，视图已切走（退出会话/切到别的会话）时继续跑纯属浪费，且它
   * 占着 JS 线程与原生模块队列，正是堵返回键的那只手。首帧轮不受此判据
   * 影响——首帧是 chip 显示的必要首拍且轻（估算档）。
   */
    readonly shouldBailPrecise?: BailCheck;
};

/**
 * 会话首帧/两阶段的 token 占用标签读口（load 家族：单发 / resilient / fallback）。
 */
export interface ChatPromptTokenLabel {
    /**
   * 兜底口径的 token 数：`forFamily("heuristic")`（驱动注册的 approximation
   * counter：rn 驱动注册后为原生 cl100k 优先 → JS cl100k → 字符折算）优先，
   * 无驱动注册（测试/未装配）回落 `registry.approximation`（core 字符折算地板）。
   */
    countFallback(rt: MobileNovelMasterRuntime, text: string): Promise<number>;

    /**
   * 占用标签（源记号 + =/≈ 连接符 + pct + 占比）由 core 的
   * `TokenFormat.sourceBadge` + `TokenFormat.contextUsageLabel` 统一给出。
   */
    format(r: TokenLabelResult): string;

    /**
   * 单发标签（完整口径：api 优先、miss 走家族计数器）。两阶段 UI 刷新用
   * {@link ChatPromptTokenLabel.loadResilient}；本函数留给单测与一次性取数场景。
   */
    load(runtime: MobileNovelMasterRuntime, scope: SessionPromptScope): Promise<Result<string, AppError>>;

    /**
   * chip 中途弃权的哨兵错误判定实现载体（见 impl module 注释）。
   */
    loadWithFlag(runtime: MobileNovelMasterRuntime, scope: SessionPromptScope, preferEstimate: boolean, shouldBail?: BailCheck): Promise<Result<TokenLabelFrame, AppError>>;

    loadResilient(runtime: MobileNovelMasterRuntime, scope: SessionPromptScope, options?: TokenLabelOptions): Promise<Result<string, AppError>>;

    /** Message-only heuristic when full prompt build fails (still useful in meta bar). */
    loadFallback(runtime: MobileNovelMasterRuntime, scope: SessionPromptScope): Promise<Result<string, AppError>>;
}

/**
 * 后台精确升级的生命周期收口（延迟计时 / 在途原生计数 / 轮次跑动）的窄口：
 * hook 与测试实际调用的三个成员；升级轮本体 start/run 是 impl 内部编排面，
 * 经补跑槽与在途登记被 loadResilient 间接驱动。
 */
export interface PreciseUpgrade {
    /**
   * 测试口：置 0 = 立即启动（不经 setTimeout，微任务节奏即可断言升级轮）；
   * 新增「延迟启动」用例还原默认值后用假计时器推进。
   */
    setDelayForTests(ms: number): void;

    /**
   * 收口某会话**仍挂起**的精确升级延迟计时（换会话 / hook 卸载时调用）。
   * ⚠ 语义硬约束（cr2-E-2）：必须连 inflight 与补跑槽一起清，否则该会话的
   * 精确升级被永久楔死在估算档。会话 id 传 null/undefined 同理无事可做。
   */
    cancelDelay(sessionId: string | null | undefined): void;

    /**
   * 收口某会话**在途**的原生精确计数（换会话 / hook 卸载时与 cancelDelay 并调，
   * tokenizer-native-cancel）。⚠ 只发指令、不碰生命周期（cr2-E-2 同族硬约束）。
   */
    cancel(runtime: MobileNovelMasterRuntime, sessionId: string | null | undefined): void;

    /**
   * 跑一轮后台精确升级；落定后若补跑槽里有排队的请求，按最新一次接着跑。
   * （loadResilient 与补跑槽的内部驱动面；延迟窗口内在途标记即生效。）
   */
    start(sessionId: string, request: UpgradeRequest): void;

    /**
   * 升级轮本体（延迟到期后跑）：起步先查弃权（延迟窗口里视图已切走/run 已
   * 起步的话，这轮重活一行都不跑），其余语义与原实现一致（新鲜度闸 + 补跑槽）。
   */
    run(sessionId: string, request: UpgradeRequest): Promise<void>;
}
