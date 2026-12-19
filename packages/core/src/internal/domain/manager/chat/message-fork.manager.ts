/**
 * 会话分叉（fork）状态机（message.service.fork 收口；原 createMessageForkOps
 * 闭包工厂补成类 MessageForkOps，依赖改取值属性）。
 *
 * 顺序钉死：VFS → prepareTarget(REV + RULE) → seedMessages(MSG ids + CK)。
 * 统一路径模型：workplace 子树前缀复制 …/sessions/{src}/workplace → …/{fork}/workplace
 * （会话 meta/ 不复制、不进 record）。
 *
 * @module domain/manager/chat/message-fork
 */

import { Random } from "@/api/common/util/random.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import { Session } from "@/api/model/session/session.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { LongTaskHooks } from "@/api/common/cancel/abort-scope.js";
import { SessionRepository } from "@/internal/domain/repository/session/impl/session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repository/chat/impl/sqlite-message.repository.js";
import { SessionFiles } from "@/internal/domain/manager/message-checkpoint/list-session-files.manager.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";
import {Outcome, Completed, Failed} from "@/api/common/errors/outcome.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

/** fork 状态机（repos 行 + 事务外仓储：校验与上界读在事务外，依赖经取值属性取）。 */
export class MessageForkOps extends BaseManager {
    protected readonly row = "messageForkOps";

    private get repos() { return this.container.get("repositoryManager"); }

    /**
     * Creates a new session with source session VFS and messages up to `upToMessageId`.
     *
     * `hooks` 透传给上界读口与 `batchInsert`：中断写 cancelled / replaced 分支，
     * execute 整体回滚并原样交还（不留半写 fork）。
     */
    async fork(params: { readonly sessionId: string; readonly upToMessageId: string; readonly hooks?: LongTaskHooks }): Promise<Outcome<Session>> {
        const { sessionId, upToMessageId, hooks } = params;
        const sessions = this.repos.get(SessionRepository);
        const messages = this.repos.get(SqliteMessageRepository, this.container.get("yieldFn"));
        const sourceResult = await sessions.queryById(sessionId);
        if (!sourceResult.ok) {
            return new Failed(sourceResult.error);
        }
        const source = sourceResult.value;
        if (source == null) {
            return new Failed(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${sessionId}`, kind: "session", id: sessionId }));
        }
        // 复制中 / 复制失败的会话不能作为 fork 来源（含半批数据）。
        if (source.copyStatus != null) {
            return new Failed(new AppError("SESSION_COPYING", { detail: `session is being copied: ${sessionId}` }));
        }
        const foundUpTo = await messages.findById(upToMessageId);
        if (!foundUpTo.ok) {
            return new Failed(foundUpTo.error);
        }
        const upTo = foundUpTo.value;
        if (upTo == null || upTo.sessionId !== sessionId) {
            return new Failed(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${upToMessageId}`, kind: "message", id: upToMessageId, sessionId, messageId: upToMessageId }));
        }
        // 上界收窄读口：fork 的全部消费都落在「锚点及更早」方向，锚点之后的
        // 整条尾巴是纯浪费。旧形态是 listBySession 全量读 + 事务内 filter 丢弃。
        const allRead = await messages.listBySessionUpToSeq(sessionId, upTo.seq, hooks);
        if (allRead.kind === "failed") { return new Failed(allRead.error); }
        // 中断沿返回值上行（Outcome 通道）：cancelled/replaced 原样透传，事务回调内的
        // 中断写对应分支，execute 整体回滚并原样交还。
        if (allRead.kind !== "completed") { return allRead; }
        const all = allRead.value;
        if (all.length === 0) {
            // 空集合守卫**必须在开事务之前**：上界读口在事务外，锚点之前的消息一条都
            // 没有时直接拒绝，不为一个必然回滚的动作开事务。
            return new Failed(new AppError("CHAT_INVALID_ARGUMENT", { detail: "No messages to fork up to the given id" }));
        }
        // 标题编号走不过滤语句（含已删、含子会话）：已标记未 purge 的行在下面内存里
        // 跳过，编号不受它们影响；含子会话则让子会话的 ckpt 标题也参与去重。
        const projectSessions = await sessions.queryByParams({ projectIds: [source.projectId] });
        if (!projectSessions.ok) {
            return new Failed(projectSessions.error);
        }
        const forkBaseTitle = source.title?.trim() || "会话";
        const forkTitle = NumberedTitle.next(projectSessions.value.filter((session) => session.deletedAtMs == null && session.title != null && session.title !== "").map((session) => session.title), forkBaseTitle, "分叉");
        const forkTransaction = this.transactionalOutcome(async (self) => {
            const txSessions = self.container.get("repositoryManager").get(SessionRepository);
            // 上界读口的返回集合与旧的 all.filter(m => m.seq <= upTo.seq) 逐条等价，
            // 零新增过滤语义（含 hidden 行——fork 要 Preserve hidden state）。
            const toCopy: ChatMessageData[] = all;
            const forked = new Session(source.projectId, forkTitle, null);
            // 刻意不复制 session_kkv（SPEC：fork/copy 不复制 kkv）
            // 刻意不复制 composer_draft_json（维持现状）
            // agent_config_json：继承源会话配置（与 copy 一致）。必须走 repo 层——
            // NULL 静默跳过；service 层 getSessionAgentConfig 对 NULL 会抛且不在本事务上。
            const sourceRow = await txSessions.queryById(source.id);
            if (!sourceRow.ok) {
                return new Failed(sourceRow.error);
            }
            const agentConfigJson = sourceRow.value?.agentConfig == null ? null : JSON.stringify(sourceRow.value.agentConfig);
            const inserted = await txSessions.insert(forked, agentConfigJson);
            if (!inserted.ok) {
                return new Failed(inserted.error);
            }
            // 回调内已知失败/中断写 Outcome 分支：execute 对非 completed 分支整体回滚
            // 并原样交还（不再借抛错驱动回滚）。树拷贝取内部行 vfsTreeManager，仓储在方法体内经取件口取。
            const vfsCopied = await self.container.get("vfsTreeManager").copy({ from: SessionFiles.workplaceRoot(source.projectId, source.id), to: SessionFiles.workplaceRoot(source.projectId, forked.id) });
            // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
            if (!vfsCopied.ok) { return new Failed(vfsCopied.error); }

            // seed 的 Err 分支写成 failed Outcome 整体回滚；seedMessages 的 failed 与
            // 中断分支原样透传（execute 对非 completed 分支整体回滚并原样交还）。
            const prepared = await self.container.get("forkCopySeeder").prepareTarget({ projectId: source.projectId, sourceSessionId: source.id, targetSessionId: forked.id });
            // nm-style: keep-branch — 纯传错判断（上一步错误原样交还），按 3.6 例外保留提前返回。
            if (!prepared.ok) { return new Failed(prepared.error); }

            let seq = 1;
            // 逐条 INSERT 改成先构造数组再一次 batchInsert，把 M 次 round-trip 收敛成 1 次。
            // Preserve hidden state when forking。
            const forkedMessages: ChatMessageData[] = toCopy.map((msg) => ({ ...msg, id: Random.uuid(), sessionId: forked.id, seq: seq++ }));
            const seeded = await self.container.get("forkCopySeeder").seedMessages({ projectId: source.projectId, targetSessionId: forked.id, messages: forkedMessages, hooks });
            if (seeded.kind === "failed") { return new Failed(seeded.error); }
            if (seeded.kind !== "completed") { return seeded; }
            return new Completed(forked);
        });
        return await forkTransaction;
    }
}
