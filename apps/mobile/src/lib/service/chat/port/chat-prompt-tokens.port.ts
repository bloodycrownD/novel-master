/**
 * 会话 token 占用标签读口（单相）的手机端端口：成员 = useChatTabScope、界面壳与
 * 测试实际调用过的方法并集（窄口镜像）。计算单源在核心
 * `PromptUsageService.estimateSession`（基线直接查消息表，服务商/启发式两档），
 * 本端口只剩读口转调、run 在途判定与实时估算权重预热三口。实现住
 * `../impl/chat-prompt-tokens.service.ts`。
 */
import type {Result, AppError} from '@novel-master/core/common';
import type {SessionPromptScope} from './session-prompt-input.port';

/** 弃权判据：真值即本轮读数让路（run 起步 / 视图切走）。 */
export type BailCheck = () => boolean;

/** 会话占用读数的可选参数。 */
export type TokenLabelOptions = {
    /** 读口中途弃权判定（刷新起跑后 run 才注册 / 视图切走时让路，保留旧标签）。 */
    readonly shouldBail?: BailCheck;
};

/**
 * 会话 token 占用标签读口（单相，一次返回；原两阶段升级链随分词器退役）。
 * loadWithFlag / format 是 impl 的模块级装配与私有函数（无 hook / 测试的外部消费），
 * 不在端口窄口上。
 */
export interface ChatPromptTokenLabel {
    /**
   * 会话占用标签（源记号 + =/≈ 连接符 + pct + 占比）：转调核心
   * `estimateSession`（返回类型随核心 SessionTokenStats），标签由 core
   * `TokenFormat` 两档（`服务商 =` / `启发式 ≈`）统一给出。
   */
    loadResilient(scope: SessionPromptScope, options?: TokenLabelOptions): Promise<Result<string, AppError>>;

    /** run 在途判定的薄委托：hook 的防抖冻结/弃权判据经这里读核心 run 服务（isRunActive）。 */
    isAgentRunInFlight(sessionId: string): boolean;

    /** 实时 token 估算的权重预热：界面壳会话切换时调用，转发 StreamTokenEstimator.primeModelHint。 */
    primeModelHint(sessionId: string): void;
}
