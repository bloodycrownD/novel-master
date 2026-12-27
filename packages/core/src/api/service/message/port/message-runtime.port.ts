/**
 * run 时段消息读口（`@novel-master/core/service/message`）：条件查询 / 点查 /
 * 追加 / 流式插行与收口 / 改写 / 删除 / 分叉 / 区间隐藏 / 截断。
 *
 * 消息的门面读口归 message 域（nm-tmp-rule §1.2 一个功能的东西住一个目录）；
 * 值由登记表 messages 行交付的门面服务实例承担（DefaultMessageRuntimeService，
 * 行体 `new`，类内持管理器实例）；实现类名留在 internal，应用只认本端口。
 *
 * @module api/service/message/port/message-runtime.port
 */

import type { NovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import type { Session } from "@/api/model/session/session.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";

/** run 时段消息读口：条件查询 / 点查 / 追加 / 流式插行与收口 / 改写 / 删除 / 分叉 / 区间隐藏 / 截断。 */
export interface MessageRuntimeService {
    /** 按条件查询会话消息（投影全列；降序取尾后由调用方自行 reverse）。立即返回在途请求，结果从 result 取，abort() 在最近检查点中断。 */
    queryByParams(params: MessageQuery): Promise<Result<NovelMasterChatMessage[], AppError>>;

    /** 按 id 取消息；不存在返回 null。 */
    queryById(id: string): Promise<Result<NovelMasterChatMessage | null, AppError>>;

    /** 追加一条消息（含发号与 touch 会话）。 */
    append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<NovelMasterChatMessage, AppError>>;

    /** 更新一条消息（给了的字段才改），改到行之后刷新会话的更新时间。 */
    updateByParams(sessionId: string, id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;

    /** 替换消息正文（用户编辑）。 */
    updateContent(messageId: string, content: MessageContent): Promise<Result<NovelMasterChatMessage, AppError>>;

    /** 删除单条消息（连带检查点链）。 */
    delete(id: string): Promise<Result<void, AppError>>;

    /** 从指定消息分叉出新会话。 */
    fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>>;

    /** 按 seq 区间切换隐藏状态（CAS）；返回受影响行数。 */
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;

    /** 截断指定消息之后的历史（物理删除 tail，连带检查点与缓存失效）。 */
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
}
