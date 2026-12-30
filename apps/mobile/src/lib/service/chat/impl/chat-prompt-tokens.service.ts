/**
 * 会话 token 占用标签读口（单相）。
 *
 * 计算单源在核心 `PromptUsageService.estimateSession`（基线取自用量账本、增量按
 * 当前权重估，来源两档：真实 `=` / 估算 `≈`）；本文件只剩读口转调、标签加工
 * 与两个薄委托。原两阶段链（后台精确升级、延迟计时、在途登记、补跑槽、消息级
 * 兜底、原生计数取消）随分词器整体退役——读数公式无 IO 重活，一次返回。
 *
 * @module lib/service/chat/impl/chat-prompt-tokens.service
 */

import type {SessionScope} from '@novel-master/core/model/session';
import {Result, AppError, AppErrorOps, Outcome} from '@novel-master/core/common';
import type {InFlightRequest} from '@novel-master/core/common';
import type {SessionTokenStats} from '@novel-master/core/model/tokenizer';
// badge/label 走 common 入口取真身实现（token-source-label 单源；本套件的
// jest 会整体 mock `@novel-master/core/service/provider`，经 common 直取可让
// 对拍用例对上 core 真实现而非 mock 行为）。
import {TokenFormat} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {AppLog} from '@/lib/utils/app-log';
import {StreamTokenEstimator} from '../../../logic/chat/stream-token-estimator';
import type {ChatPromptTokenLabel} from '../port/chat-prompt-token-label.port';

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
    // primeModelHint 的两件依赖：会话当前模型读口走条目行，权重读口直取核心行。
    private get models() {
        return Container.get('models');
    }

    // nm-style: keep-public — ChatPromptTokenLabel 端口实现（hook 经 Container 取件按名调用），不是可内联的单点函数。
    loadResilient(scope: SessionScope): InFlightRequest<Result<string, AppError>> {
        const read = this.promptUsageRepository.estimateSession({projectId: scope.projectId, sessionId: scope.sessionId});
        // 在途请求原样透出：调用方按停时核心侧落 Replaced（没有新读数）；这里只把完成分支的读数加工成标签。
        return {
            result: read.result.then(outcome => Outcome.map(outcome, stats => this.toLabel(scope.sessionId, stats))),
            abort: () => read.abort(),
        };
    }

    // 读数加工成标签；核心读口的已知失败在这里收口：没配模型不告警，其余留一拍 warn 后沿 Result 上行。
    // nm-style: keep-public — 承载读口收口状态机（告警分支 + 权重回填），内联会让在途请求的 result 映射跨行。
    private toLabel(sessionId: string, read: Result<SessionTokenStats, AppError>): Result<string, AppError> {
        if (!read.ok) {
            // 会话没配模型是正常状态（新会话还没选模型）：没有窗口就没有占用可显示，
            // 清标签即可，不算读数失败。其余已知失败沿 Result 通道上行（hook 清标签；留一拍 warn 便于排查）。
            if (!AppErrorOps.is(read.error, 'AGENT_MODEL_NOT_SET')) {
                labelLog.warn('prompt token read failed', {sessionId, error: read.error});
            }
            return Result.err(read.error);
        }
        // 权重随读数带出（estimateSession 返回值自带 savedModelId 与 rates）：回填
        // StreamTokenEstimator 的会话估算落点，流式指标条的实时估算经它取权重。
        StreamTokenEstimator.noteSessionRates(read.value.savedModelId, read.value.rates);
        // 占用标签（📖 + =/≈ 连接符 + pct + 占比）由 core 的
        // `TokenFormat.sourceBadge`（两档）+ `TokenFormat.contextUsageLabel` 统一给出。
        return Result.ok(TokenFormat.contextUsageLabel(read.value.tokenCount, read.value.contextWindow, TokenFormat.sourceBadge(read.value.source)));
    }

    // run 在途判定的薄委托：hook 的冻结闸经这里读核心 run 服务。
    readonly isAgentRunInFlight: ChatPromptTokenLabel['isAgentRunInFlight'] = sessionId => this.runRepository.isRunActive(sessionId);

    // 实时 token 估算的权重预热薄委托：界面壳会话切换时调用，转发 StreamTokenEstimator，
    // 依赖两件现取（权重读口走会话估算落点，取值属性懒解析，重建后读到新代条目）。
    readonly primeModelHint: ChatPromptTokenLabel['primeModelHint'] = sessionId => {
        StreamTokenEstimator.primeModelHint({models: this.models, rates: {rates: savedModelId => StreamTokenEstimator.ratesFromSessionStats(savedModelId)}}, sessionId);
    };
}
