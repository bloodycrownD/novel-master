/**
 * 会话提示词输入组装（实现）：可见会话消息 + worktree/VFS 上下文 → 当前
 * Agent 的 LLM 输入（real prompt / token count 共用）。端口与随迁类型见
 * `../port/session-prompt-input.port.ts`。
 */
import {AbortScopeFactory} from '@novel-master/core/common';
import {type AgentDefinition} from '@novel-master/core/model/agent';
import {agentRulesService} from '@novel-master/core/service/agent';
import {PromptAssemble, PromptService} from '@novel-master/core/service/prompt';
import {type PromptRenderContext} from '@novel-master/core/model/prompt';
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import {Result, AppError, type Interrupt} from '@novel-master/core/common';
import type {BuildSessionPromptInputOptions, SessionPromptInputBundle, SessionPromptInputService as SessionPromptInputServicePort, SessionPromptInputServiceDeps, SessionPromptScope} from '../port/session-prompt-input.port';

/** build 的返回别名（弃权返回 null 哨兵，见 port 注释）。 */
type SessionPromptInputResult = Promise<Result<SessionPromptInputBundle | null, AppError>>;

// nm-style: keep-public — 登记行 sessionPromptInput 的工厂（registry.ts 唯一消费，spec §3.2）
export function createSessionPromptInput(deps: SessionPromptInputServiceDeps): SessionPromptInputServicePort {
    return {
        build: async (scope: SessionPromptScope, definition?: AgentDefinition, options?: BuildSessionPromptInputOptions): SessionPromptInputResult => {
            // 分段弃权（每个 await 边界拦「run 起步后的过期刷新」，判据 shouldBail）。
            const shouldBail = options?.shouldBail;

            // 未预传入 definition 时才走 resolver（与 desktop 同款的短路逻辑），
            // 透传 scope.sessionId 让 core 解析链读到会话级绑定。
            let resolved: AgentDefinition;
            if (definition != null) {
                resolved = definition;
            } else {
                const r = await agentRulesService.resolveForProject({state: deps.state, agentRegistry: deps.agentRegistry, sessions: deps.sessions}, scope.projectId, scope.sessionId);
                if (!r.ok) return Result.err(r.error);
                resolved = r.value.definition;
            }
            if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);

            // 只拉可见消息（SQL 层滤 hidden）：chip 的 prompt 组装只消费可见历史，
            // 大会话里 hidden（压缩/置位产物）往往占多数，全量拉回并逐条解压正文
            // 曾实测 700+ 条会话秒级卡顿。
            // 分片判停复用 build 的弃权判据（shouldBail）：run 起步后读口在第一个分片
            // 边界就死；中断返回 null 哨兵（与下方 assemble 同款收口）。
            const readOptions = shouldBail == null ? undefined : {checkpoint: (): Interrupt | null => (shouldBail() === true ? {kind: 'replaced'} : null)};
            const visibleRead = await deps.messages.listBySession(scope.sessionId, {includeHidden: false}, readOptions);
            if (visibleRead.kind === 'failed') return Result.err(visibleRead.error);
            if (visibleRead.kind !== 'completed') return Result.ok(null);
            const visibleMessages = visibleRead.value;
            if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
            const wt = deps.workplace.forSession(scope.projectId, scope.sessionId);
            const vfs = deps.vfs();
            // assemble → prepare(S0)，与 agent-runner 同源。workplace 段内部按文件粒度
            // 挂分段弃权判据（2026-09-30「16s 原子组装段」治本的同款下沉）：run 起步后
            // 本刷新在第一个文件边界就死；错误通道迁移二期起中止沿 Outcome.cancelled/
            // replaced 返回，此处映射 null 哨兵，读口判 null 的口径不变。
            // fingerprint 透传给 ctx——token 估算读数的记忆缓存靠它免掉重复序列化/计数。
            const workplaceContext = {sessionKkv: deps.sessionKkv, workplace: wt, vfs, layout: resolved.prompts};
            const stopOptions = {checkpoint: (): Interrupt | null => AbortScopeFactory.bailedInterrupt(shouldBail)};
            const assembled = await WorkplaceOpsService.assembleDisplay(scope.sessionId, workplaceContext, stopOptions);
            if (assembled.kind === 'failed') {
                // 组装内的已知失败（如路径解析）：沿 Result 通道接力，不吞成弃权。
                return Result.err(assembled.error);
            }
            if (assembled.kind !== 'completed') {
                return Result.ok(null);
            }
            const {workplaceDisplay, files: workplaceFiles, prefixPaths, visiblePaths, fingerprint} = assembled.value;
            if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
            const prepareRuntime = {
                sessionId: scope.sessionId,
                sessionKkv: deps.sessionKkv,
                vfs,
                seenPaths: prefixPaths,
                // S0 双读（v1.5.30）：attach 去重只吃 full 档，workplace 省略判定吃全量可见档。
                workplaceSeenPaths: visiblePaths,
                extraInfo: resolved.prompts.customAttach,
                now: new Date(),
                workplace: wt,
                // skillAttach hydrate（`$技能` 首次引用附全文），与 agent-runner 同源。
                skills: deps.coreSkills(),
                projectId: scope.projectId,
            };
            const prepared = await PromptAssemble.assemble(visibleMessages, prepareRuntime);
            if (!prepared.ok) return Result.err(prepared.error);
            const messages = prepared.value;
            if (AbortScopeFactory.bailedInterrupt(shouldBail) != null) return Result.ok(null);
            const ctx: PromptRenderContext = {
                workplaceDisplay,
                messages,
                workplace: wt,
                vfs,
                // 结构化文件清单（预览侧 workplace 二级卡数据源）：组装顺产直通。
                workplaceFiles,
                workplaceFingerprint: fingerprint,
            };
            const inputResult = await PromptService.llmInput(resolved.prompts, ctx);
            if (!inputResult.ok) return Result.err(inputResult.error);
            return Result.ok({
                definition: resolved,
                layout: resolved.prompts,
                ctx,
                input: inputResult.value,
            });
        },
    };
}
