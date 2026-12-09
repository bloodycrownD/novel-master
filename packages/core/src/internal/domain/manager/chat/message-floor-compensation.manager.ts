/**
 * 消息置位（hide 前缀 + show 后缀）的补偿编排（message-transcript-effects
 * 的 setMessageFloorAtMessage 收口）。
 *
 * 四步跨资源写（hideRange / showRange / clearDomain×2）底下没有真正的数据库
 * 事务可用（messages 与 kkv 各自独立），用 `CoordinatedWrite` 的补偿式回滚：
 * hide/show 的补偿是反向 range 操作，恢复可见性计数一致；rule_snapshot /
 * file_cache 是纯缓存，清空后无法精确重建，按 best-effort no-op 处理。
 *
 * @module domain/manager/chat/message-floor-compensation
 */

import { assert } from "@/api/common/assert.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repo/tokenizer/session-api-prompt-token-store.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import { CoordinatedWrite } from "@/internal/domain/component/common/coordinated-write.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import type { Outcome } from "@/api/common/errors/outcome.js";

/** 置位补偿消费的消息窄切片（MessageService 四成员；接口本体在 api/service/chat/port）。 */
interface FloorCompensationMessagesSlice {
    get(id: string): Promise<Result<ChatMessageData, AppError>>;
    hideRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;
    showRange(sessionId: string, fromSeq: number, toSeq: number): Promise<Result<number, AppError>>;
    listBySessionTail(sessionId: string, options: { limit: number }, hooks?: LongTaskHooks): Promise<Outcome<ChatMessageData[]>>;
}

/** 消息置位操作结果。 */
export interface SetMessageFloorResult {
    readonly hiddenCount: number;
    readonly shownCount: number;
}

/** {@link MessageFloorOps} 依赖：消息端口 + session KKV（均为跨资源写通道）。 */
interface MessageFloorDeps {
    readonly messages: FloorCompensationMessagesSlice;
    readonly sessionKkv: SessionKkvService;
}

/** deps 绑死后的置位 ops（持有者 DefaultMessageTranscriptEffectsService 构造期绑定，规格 §8.2 B3）。 */
export interface MessageFloorOps {
    /** 置位楼层：锚点之前 hide、锚点起 show，随同清 rule_snapshot / file_cache，成功后失效 API prompt 占用。 */
    apply(params: { readonly sessionId: string; readonly messageId: string }): Promise<Result<SetMessageFloorResult, AppError>>;
}

// nm-style: keep-public — 唯一生产消费方 DefaultMessageTranscriptEffectsService 构造期绑定（message-transcript-effects.service.ts:34，规格 §8.2 B3；nm-style prod 口径不计 api/ 内部互调，调用实存），工厂闭包绑死消息端口与 kkv 通道，实现体不能内联进调用方。
// nm-style: keep-bare — 规格 §8.2 B3 指名的 ops 工厂，与 createCheckpointRepoDeps / createTruncateTailDeps 同款裸函数形态。
export function createMessageFloorOps(deps: MessageFloorDeps): MessageFloorOps {
    const { messages, sessionKkv } = deps;
    return {
        apply: async ({ sessionId, messageId }) => {
            // 读路径：不全量 listBySession（大会话连解压秒级）
            // ——锚点单行 get，MAX(seq) 用尾部一条（含
            // hidden、按 seq 取最大，与全量口径一致）。
            const anchorResult = await messages.get(messageId);
            if (!anchorResult.ok) {
                // get 的 not-found 不带会话上下文，包回原错误形态（含 sessionId）。
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, sessionId, messageId }));
            }
            const anchor = anchorResult.value;
            // 锚点必须归属本会话：get 全局按 id 查，跨会话传入他会话的合法消息 id
            // 会拿他会话的 seq 对本会话错误范围执行 hide/show，按旧实现的 404 口径拦下。
            if (anchor.sessionId !== sessionId) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, sessionId, messageId }));
            }
            if (anchor.role !== "user") {
                return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `set-floor anchor role must be user, got: ${anchor.role}` }));
            }

            const tailRead = await messages.listBySessionTail(sessionId, { limit: 1 });
            if (tailRead.kind === "failed") return Result.err(tailRead.error);
            // 未注入 hooks：中断分支不可达，命中即不变量破坏（断言而非取消语义）。
            assert(tailRead.kind === "completed", "setMessageFloorAtMessage 未注入 hooks，tail 读取不应产生中断");
            const tail = tailRead.value;
            const sessionMaxSeq = tail.length > 0 ? tail[0]!.seq : 0;
            const hidePrefix = anchor.seq > 1 ? { fromSeq: 1 as const, toSeq: anchor.seq - 1 } : null;
            const showSuffix = anchor.seq <= sessionMaxSeq ? { fromSeq: anchor.seq, toSeq: sessionMaxSeq } : null;

            let hiddenCount = 0;
            let shownCount = 0;

            const write = new CoordinatedWrite();
            if (hidePrefix != null) {
                write.register({
                    name: "hide-prefix",
                    execute: async () => {
                        const r = await messages.hideRange(sessionId, hidePrefix.fromSeq, hidePrefix.toSeq);
                        // 步骤已知失败沿 Result 回传（四期门⑦），协调器触发逆序补偿。
                        if (!r.ok) return Result.err(r.error);
                        hiddenCount = r.value;
                        return Result.ok(undefined);
                    },
                    rollback: async () => {
                        const r = await messages.showRange(sessionId, hidePrefix.fromSeq, hidePrefix.toSeq);
                        if (!r.ok) return Result.err(r.error);
                        return Result.ok(undefined);
                    },
                });
            }
            if (showSuffix != null) {
                write.register({
                    name: "show-suffix",
                    execute: async () => {
                        const r = await messages.showRange(sessionId, showSuffix.fromSeq, showSuffix.toSeq);
                        if (!r.ok) return Result.err(r.error);
                        shownCount = r.value;
                        return Result.ok(undefined);
                    },
                    rollback: async () => {
                        const r = await messages.hideRange(sessionId, showSuffix.fromSeq, showSuffix.toSeq);
                        if (!r.ok) return Result.err(r.error);
                        return Result.ok(undefined);
                    },
                });
            }
            write.register({
                name: "clear-rule-snapshot",
                execute: async () => {
                    await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT);
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    // rule_snapshot 是缓存快照，清空后无法重建原值；丢失只触发下次重算，不影响一致性。
                    return Result.ok(undefined);
                },
            });
            write.register({
                name: "clear-file-cache",
                execute: async () => {
                    await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    // file_cache 同为缓存，best-effort 不补偿。
                    return Result.ok(undefined);
                },
            });
            const ran = await write.run();
            if (!ran.ok) return Result.err(ran.error);
            // 置位后上下文范围变了：API 占用双删（进程内热层 + session KKV 行），
            // 否则重启后从 KKV 读回旧值，与置位后的可见 prompt 不符。
            await SessionApiPromptTokenEntry.invalidate(sessionKkv, sessionId);

            return Result.ok({ hiddenCount, shownCount });
        },
    };
}
