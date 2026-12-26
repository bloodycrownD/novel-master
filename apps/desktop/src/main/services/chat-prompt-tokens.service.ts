/**
 * Chat meta bar token labels（单相读口，对齐 CLI `prompt render --tokens`）。
 *
 * 计算段单源在核心 `PromptUsageService.estimateSession`（服务商基线 + 之后可见
 * 消息的启发式增量，或全量启发式估算；九桶公式无重活，两阶段/暖机/防抖/
 * 兜底链均已随分词器退役）。本文件只剩端上职责：
 * ① 统计响应装配——main 产出时把完整 label 拼好（core `TokenFormat` 单源），
 *   renderer 纯渲染 `stats.label`（X1：renderer 不能 import core）；
 * ② IPC 读口一跳——弃权 null 沿核心读口原样到达（null 是数据不是错误，
 *   renderer 收到必须保留旧标签）；
 * ③ run 终态后补推一拍（token-updated 通道，T-DS3「运行结束后仍推一拍」）。
 *
 * @module services/chat-prompt-tokens
 */
import { app } from "electron";
import { AppError, LogFactory, Result, TokenFormat } from "@novel-master/core/common";
import type { SessionTokenStats } from "@novel-master/core/model/tokenizer";
import type { PromptChatTokenStatsResponse, PromptScopeRequest } from "../../../shared/ipc-types.js";
import { PromptChatTokenUpdatedForwarder } from "../ipc/forward-prompt-chat-token-updated.js";
import { Agent } from "../ipc/handlers/agent.js";
import { DesktopRuntimeSingleton } from "../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../runtime/desktop-runtime-singleton.js";

const log = LogFactory.create("desktop.chat-prompt-tokens");

export const ChatPromptTokensService = {

    /**
   * 统计响应装配：main 在产出时把完整 label 拼好（core 的
   * {@link TokenFormat.sourceBadge} + {@link TokenFormat.contextUsageLabel} 单源），
   * renderer 纯渲染 `stats.label`，不再本地拼装（X1：renderer 不能 import core）；
   * 九桶权重原样随响应下发，renderer 的流式增量估算经
   * `@shared/logic/token-estimate` 消费。
   */
    buildTokenStats(p: SessionTokenStats): PromptChatTokenStatsResponse {
        const { tokenCount, contextWindow, source, rates } = p;
        const pct = contextWindow != null && contextWindow > 0 ? Math.min(999, Math.round((tokenCount / contextWindow) * 100)) : undefined;
        const label = TokenFormat.contextUsageLabel(tokenCount, contextWindow, TokenFormat.sourceBadge(source));
        return { tokenCount, contextWindow, pct, source, rates, label };
    },

    /**
   * token 统计读口：单相直转调核心 `estimateSession`，一次读口一次返回。
   *
   * run 在途判活沿核心 build 分段检查点透传（组装与发送链共享同一 SQLite 连接，
   * 在途读数也只会是半程数据）：命中沿 **null** 返回——null 是数据不是错误，
   * caller 必须按「保留旧标签」收场（不清空、不显示占位）；已知失败沿
   * `Result.err` 上行，由 IPC handler 转码。
   */
    async load(runtime: DesktopNovelMasterRuntime, scope: PromptScopeRequest): Promise<Result<PromptChatTokenStatsResponse | null, AppError>> {
        const stats = await runtime.promptUsage.estimateSession({ projectId: scope.projectId, sessionId: scope.sessionId, shouldBail: () => Agent.isDesktopSessionRunInFlight(runtime, scope.sessionId) });
        if (!stats.ok) return Result.err(stats.error);
        if (stats.value == null) return Result.ok(null);
        return Result.ok(ChatPromptTokensService.buildTokenStats(stats.value));
    },
} as const;

// 模块加载期注册（读口 service → agent.ts 单向注入槽）：run 终态后补推一拍。
//
// 这里直调核心读口且**绝不带 shouldBail**：终态事件回调在 core 反注册判活源
// 之前同步发起（runner 的 finally 在 run 返回后才跑），带判活会把补推自己掐掉、
// chip 永停旧读数。与 SessionDetailDrawer 在 FINISHED 时自发的那次读口 IPC
// 各算一次，九桶公式无重活竞争。
//
// 失败只丢这一拍：绝不让 chip 补刷的异常变成终态事件的噪声（agent.ts 侧还有
// 一层 try/catch 兜底）；runtime 尚未 bootstrap（极早期窗口）时没有读口可补，
// 如实跳过。
Agent.setRunFinishedTokenStatsRefresh((payload) => {
    let pending: Promise<Result<SessionTokenStats | null, AppError>>;
    try {
        const runtime = DesktopRuntimeSingleton.getOrThrow();
        pending = runtime.promptUsage.estimateSession({ projectId: payload.projectId, sessionId: payload.sessionId });
    } catch {
        return;
    }
    void pending.then(
        (r) => {
            if (!r.ok) {
                // 已知失败沿 Result 到达（错误通道迁移四期）：开发期留痕即可。
                if (!app.isPackaged) {
                    log.warn("prompt token post-run refresh failed", { error: r.error });
                }
                return;
            }
            if (r.value != null) {
                PromptChatTokenUpdatedForwarder.notify({ sessionId: payload.sessionId, stats: ChatPromptTokensService.buildTokenStats(r.value) });
            }
        },
        (error: unknown) => {
            // 弃权已沿 null 返回值到达，rejection 只剩未知异常；开发期留痕。
            if (!app.isPackaged) {
                log.warn("prompt token post-run refresh failed", { error });
            }
        }
    );
});
