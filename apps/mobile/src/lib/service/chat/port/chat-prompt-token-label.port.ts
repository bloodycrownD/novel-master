/**
 * 会话 token 占用标签读口（单相）的手机端端口：成员 = useChatTabScope、界面壳与
 * 测试实际调用过的方法并集（窄口镜像）。计算单源在核心
 * `PromptUsageService.estimateSession`（基线取自用量账本，真实 / 估算两档），
 * 本端口只剩读口转调、run 在途判定与实时估算权重预热三口。实现住
 * `../impl/chat-prompt-tokens.service.ts`。
 */
import type {SessionScope} from '@novel-master/core/model/session';
import type {Result, AppError, InFlightRequest} from '@novel-master/core/common';

/**
 * 会话 token 占用标签读口（单相，一次返回；原两阶段升级链随分词器退役）。
 * 读口是在途请求：调用方不要这次读数时按停，结果落 `Replaced`、旧标签由调用方保留。
 * loadWithFlag / format 是 impl 的模块级装配与私有函数（无 hook / 测试的外部消费），
 * 不在端口窄口上。
 */
export interface ChatPromptTokenLabel {
    /**
     * 会话占用标签（📖 + =/≈ 连接符 + pct + 占比）：转调核心
     * `estimateSession`（返回类型随核心 SessionTokenStats），标签由 core
     * `TokenFormat` 两档（真实 `=` / 估算 `≈`）统一给出。
     */
    loadResilient(scope: SessionScope): InFlightRequest<Result<string, AppError>>;

    /** run 在途判定的薄委托：hook 的冻结闸经这里读核心 run 服务（isRunActive）。 */
    isAgentRunInFlight(sessionId: string): boolean;

    /** 实时 token 估算的权重预热：界面壳会话切换时调用，转发 StreamTokenEstimator.primeModelHint。 */
    primeModelHint(sessionId: string): void;
}
