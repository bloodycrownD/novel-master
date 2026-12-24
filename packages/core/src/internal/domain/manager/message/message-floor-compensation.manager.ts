/**
 * 消息置位（hide 前缀 + show 后缀）的补偿编排（message-transcript-effects
 * 的 setMessageFloorAtMessage 收口；原 createMessageFloorOps 闭包工厂补成类
 * MessageFloorOps，依赖改取值属性）。
 *
 * 四步跨资源写（updateHiddenRange×4 / clearDomain×2）底下没有真正的数据库
 * 事务可用（messages 与 kkv 各自独立），用 `CoordinatedWrite` 的补偿式回滚：
 * hide/show 的补偿是反向 range 操作，恢复可见性计数一致；file_cache 是纯缓存，
 * 清空后无法精确重建，按 best-effort no-op 处理。
 *
 * @module domain/manager/message/message-floor-compensation
 */

import { assert } from "@/api/common/util/assert.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SessionApiPromptTokenEntry } from "@/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/api/model/session-kkv/session-kkv-domains.js";

/** 消息置位操作结果。 */
export interface SetMessageFloorResult {
    readonly hiddenCount: number;
    readonly shownCount: number;
}

/** 置位 ops（消息端口 + session KKV 跨资源写通道；消息读口与 transcript 管理器同款注入管理器实例）。 */
export class MessageFloorOps {
    /** 消息读口窄切片（queryById/updateHiddenRange/queryByParams；经内部行 messageManager 取）。 */
    private get messages() { return CoreContainer.get("messageManager"); }

    private get sessionKkv() { return CoreContainer.get("sessionKkv"); }

    /** 置位楼层：锚点之前 hide、锚点起 show，随同清 file_cache，成功后失效 API prompt 占用。 */
    async apply(params: { readonly sessionId: string; readonly messageId: string }): Promise<Result<SetMessageFloorResult, AppError>> {
        const { sessionId, messageId } = params;
        const messages = this.messages;
        const sessionKkv = this.sessionKkv;
        // 读路径：不全量读（大会话连解压秒级）
        // ——锚点单行 queryById，MAX(seq) 用尾部一条（含
        // hidden、按 seq 取最大，与全量口径一致）。
        const anchorResult = await messages.queryById(messageId);
        if (!anchorResult.ok) {
            return Result.err(anchorResult.error);
        }
        const anchor = anchorResult.value;
        if (anchor == null) {
            // queryById 的 not-found 不带会话上下文，包回原错误形态（含 sessionId）。
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, sessionId, messageId }));
        }
        // 锚点必须归属本会话：queryById 全局按 id 查，跨会话传入他会话的合法消息 id
        // 会拿他会话的 seq 对本会话错误范围执行 hide/show，按旧实现的 404 口径拦下。
        if (anchor.sessionId !== sessionId) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${messageId}`, kind: "message", id: messageId, sessionId, messageId }));
        }
        if (anchor.role !== "user") {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: `set-floor anchor role must be user, got: ${anchor.role}` }));
        }

        const tailRead = await messages.queryByParams({ sessionId, limit: 1, descending: true }).result;
        if (tailRead.kind === "failed") { return Result.err(tailRead.error); }
        // 未发起 abort：中断分支不可达，命中即不变量破坏（断言而非取消语义）。
        assert(tailRead.kind === "completed", "setMessageFloorAtMessage 未发起 abort，tail 读取不应产生中断");
        const tail = tailRead.value;
        const sessionMaxSeq = tail.length > 0 ? tail[0]!.seq : 0;
        const hidePrefix = anchor.seq > 1 ? { fromSeq: 1 as const, toSeq: anchor.seq - 1 } : null;
        const showSuffix = anchor.seq <= sessionMaxSeq ? { fromSeq: anchor.seq, toSeq: sessionMaxSeq } : null;

        let hiddenCount = 0;
        let shownCount = 0;

        const write = CoreContainer.get("coordinatedWrite")();
        if (hidePrefix != null) {
            write.register({
                name: "hide-prefix",
                execute: async () => {
                    const r = await messages.updateHiddenRange(sessionId, hidePrefix.fromSeq, hidePrefix.toSeq, true);
                    // 步骤已知失败沿 Result 回传（四期门⑦），协调器触发逆序补偿。
                    if (!r.ok) { return Result.err(r.error); }
                    hiddenCount = r.value;
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    const r = await messages.updateHiddenRange(sessionId, hidePrefix.fromSeq, hidePrefix.toSeq, false);
                    if (!r.ok) { return Result.err(r.error); }
                    return Result.ok(undefined);
                },
            });
        }
        if (showSuffix != null) {
            write.register({
                name: "show-suffix",
                execute: async () => {
                    const r = await messages.updateHiddenRange(sessionId, showSuffix.fromSeq, showSuffix.toSeq, false);
                    if (!r.ok) { return Result.err(r.error); }
                    shownCount = r.value;
                    return Result.ok(undefined);
                },
                rollback: async () => {
                    const r = await messages.updateHiddenRange(sessionId, showSuffix.fromSeq, showSuffix.toSeq, true);
                    if (!r.ok) { return Result.err(r.error); }
                    return Result.ok(undefined);
                },
            });
        }
        write.register({
            name: "clear-file-cache",
            execute: async () => {
                const cleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
                if (!cleared.ok) { return Result.err(cleared.error); }
                return Result.ok(undefined);
            },
            rollback: async () => {
                // file_cache 同为缓存，best-effort 不补偿。
                return Result.ok(undefined);
            },
        });
        const ran = await write.run();
        if (!ran.ok) { return Result.err(ran.error); }
        // 置位后上下文范围变了：API 占用双删（进程内热层 + session KKV 行），
        // 否则重启后从 KKV 读回旧值，与置位后的可见 prompt 不符。
        await SessionApiPromptTokenEntry.invalidate(sessionKkv, sessionId);

        return Result.ok({ hiddenCount, shownCount });
    }
}
