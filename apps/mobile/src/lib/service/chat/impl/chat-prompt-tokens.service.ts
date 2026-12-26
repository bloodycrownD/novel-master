/**
 * 会话 token 占用标签读口（单相）。
 *
 * 计算单源在核心 `PromptUsageService.estimateSession`（基线直接查消息表、增量按
 * 当前权重估，来源两档：`服务商 =` / `启发式 ≈`）；本文件只剩读口转调、标签加工
 * 与两个薄委托。原两阶段链（后台精确升级、延迟计时、在途登记、补跑槽、消息级
 * 兜底、原生计数取消）随分词器整体退役——读数公式无 IO 重活，一次返回。
 *
 * @module lib/service/chat/impl/chat-prompt-tokens.service
 */

import {Result, AppError} from '@novel-master/core/common';
// badge/label 走 common 入口取真身实现（token-source-label 单源；本套件的
// jest 会整体 mock `@novel-master/core/service/provider`，经 common 直取可让
// 对拍用例对上 core 真实现而非 mock 行为）。
import {TokenFormat} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {AppLog} from '@/lib/utils/app-log';
import {StreamTokenEstimator} from '../../../logic/chat/stream-token-estimator';
import type {SessionPromptScope} from '../port/session-prompt-input.port';
import type {BailCheck, ChatPromptTokenLabel, TokenLabelOptions} from '../port/chat-prompt-token-label.port';

/** 读数链路留痕（读口已知失败时 warn 一拍，chip 会清空、排查有迹可循）。 */
const labelLog = AppLog.create('chat.prompt-tokens');

/**
 * 会话 token 占用标签读口（单相）：读口转调 + run 在途判定 + 权重预热三口。
 */
export class ChatPromptTokensService implements ChatPromptTokenLabel {
    // token 读口仓储行（promptUsageRepository）：取值属性，调用时才查登记表。
    private get promptUsageRepository() {
        return Container.get('promptUsageRepository');
    }
    private get runRepository() {
        return Container.get('runRepository');
    }
    // primeModelHint 的三件依赖：会话与智能体两读口走条目行，权重读口直取核心行。
    private get sessions() {
        return Container.get('sessions');
    }
    private get agentService() {
        return Container.get('agentService');
    }

    async loadResilient(scope: SessionPromptScope, options?: TokenLabelOptions): Promise<Result<string, AppError>> {
        const opt: {shouldBail: BailCheck} | undefined = options?.shouldBail != null ? {shouldBail: options.shouldBail} : undefined;
        const read = await this.promptUsageRepository.estimateSession({projectId: scope.projectId, sessionId: scope.sessionId, ...(opt ?? {})});
        if (!read.ok) {
            // 读口已知失败沿 Result 通道上行（hook 清标签；这里留一拍 warn 便于排查）。
            labelLog.warn('prompt token read failed', {sessionId: scope.sessionId, error: read.error});
            return Result.err(read.error);
        }
        if (read.value != null) {
            // 权重随读数带出（estimateSession 返回值自带 savedModelId 与 rates）：回填
            // StreamTokenEstimator 的会话估算落点，流式指标条的实时估算经它取权重。
            if (read.value.savedModelId != null) {
                StreamTokenEstimator.noteSessionRates(read.value.savedModelId, read.value.rates);
            }
            // 占用标签（源记号 + =/≈ 连接符 + pct + 占比）由 core 的
            // `TokenFormat.sourceBadge`（两档）+ `TokenFormat.contextUsageLabel` 统一给出。
            return Result.ok(TokenFormat.contextUsageLabel(read.value.tokenCount, read.value.contextWindow, TokenFormat.sourceBadge(read.value.source)));
        }
        // build 分段弃权（刷新起跑后 run 才注册，run 在途）：没有新读数可回调——
        // 空串是「保留旧标签」哨兵（hook 侧对空串不写 meta），不重算。
        return Result.ok('');
    }

    // run 在途判定的薄委托：hook 的防抖冻结/弃权判据经这里读核心 run 服务。
    readonly isAgentRunInFlight: ChatPromptTokenLabel['isAgentRunInFlight'] = sessionId => this.runRepository.isRunActive(sessionId);

    // 实时 token 估算的权重预热薄委托：界面壳会话切换时调用，转发 StreamTokenEstimator，
    // 依赖三件现取（权重读口走会话估算落点，取值属性懒解析，重建后读到新代条目）。
    readonly primeModelHint: ChatPromptTokenLabel['primeModelHint'] = sessionId => {
        StreamTokenEstimator.primeModelHint({sessions: this.sessions, agentService: this.agentService, rates: {rates: StreamTokenEstimator.ratesFromSessionStats}}, sessionId);
    };
}
