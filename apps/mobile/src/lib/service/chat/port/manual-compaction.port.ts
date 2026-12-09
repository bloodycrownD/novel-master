/**
 * 手动压缩编排服务的手机端端口：runCompaction → UI 尾巴（与置位同口径，
 * 2026-10-07）的唯一编排入口，UI 侧只提供尾巴钩子。实现住
 * `../impl/manual-compaction.service.ts`。
 *
 * 存在的理由（r3-orc-1）：手动压缩此前有两份手工副本——聊天页
 * `useChatTabMessageActions.handleCompactSession` 与详情页
 * `SessionDetailScreen.handleCompact`，两份在「失败出口补哪些 UI 尾巴、抛错
 * 出口补哪些 UI 尾巴」上已漂移五处。本入口把编排收成唯一一份。
 */
import type {Outcome} from '@novel-master/core/common';
import type {AbortRegistry} from '@novel-master/core/model/abort';
import type {MessageRuntimeService} from '@novel-master/core/service/chat';
import type {CompactionConditionEvaluator} from '@novel-master/core/service/compaction-conditions';
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';

/** createManualCompaction 的声明式依赖（成员名 = 登记表条目名，spec §2.2）。 */
export interface ManualCompactionServiceDeps {
    readonly abortRegistry: AbortRegistry;
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;
    readonly sessionKkv: SessionKkvService;
    readonly messages: MessageRuntimeService;
}

/**
 * 一次手动压缩的结果（供 `onFinally` 判别该补哪些尾巴）。
 *
 * `ok` 为真即表示这一轮手动压缩成功（core 侧已清 `rule_snapshot` +
 * `file_cache` 两域），调用方据此刷新预览/workplace。
 */
type ManualCompactionOutcome = {
    /** 压缩本体是否成功。 */
    readonly ok: boolean;
    /**
   * `undefined` 表示「压缩本体明确返回失败」（`runCompaction` 的 `ok: false`）；
   * 非 `undefined` 表示「压缩链抛错」。两种失败出口的 UI 收场不同（详情页的
   * `load()` 只在前者之后跑），故必须能分辨，故原样透传。
   */
    readonly error: unknown;
};

/** 手动压缩的 UI 尾巴钩子（全部可选）。 */
export type ManualCompactionHooks = {
    /** 压缩失败（明确失败或抛错）时的尾巴。 */
    readonly onFailed?: (error: unknown) => void | Promise<void>;
    /** 压缩成功后的尾巴。 */
    readonly onSucceeded?: () => void | Promise<void>;
    /** 成功与失败都会跑的尾巴。 */
    readonly onFinally?: (outcome: ManualCompactionOutcome) => void | Promise<void>;
};

export interface ManualCompactionService {
    /**
   * 手动压缩的单一编排入口：runCompaction → UI 尾巴。
   *
   * ⚠️ 本编排是**手动压缩专属**入口：两处调用方均为 UI「压缩上下文」按钮，故
   * `trigger` 硬写 "manual"。接自动压缩前必须先给本函数加 trigger 透传参数，
   * 不得沿用这一行——自动压缩清两域会打破回合内前缀冻结。
   *
   * 出口：业务失败与尾巴抛错仍在内部收口（不外抛）；取消以 `Outcome` 返回值
   * 给出（`cancelled`/`replaced`），不再以 AbortError reject——编排内部的
   * `Outcome.cancelled`/`replaced` 原样作为返回值透出，调用方按 kind 判断。
   * 取消只跑 `onFinally`（清理尾巴），不触发 `onFailed`（取消不是失败）。
   */
    run(scope: {readonly projectId: string; readonly sessionId: string}, hooks?: ManualCompactionHooks): Promise<Outcome<void>>;
}
