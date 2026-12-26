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

import type { NovelMasterChatMessage, StoredNovelMasterChatMessage } from "@/api/model/message/message.js";
import type { MessageContent } from "@/api/model/message/content-block.js";
import type { Session } from "@/api/model/session/session.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { MessageQuery } from "@/api/model/message/message-query.js";
import type { MessageChanges } from "@/api/model/message/message-changes.js";
import type { MessageCompleteChanges } from "@/internal/domain/manager/message/message.manager.js";

/** run 时段消息读口：条件查询 / 点查 / 追加 / 流式插行与收口 / 改写 / 删除 / 分叉 / 区间隐藏 / 截断。 */
export interface MessageRuntimeService {
    /** 按条件查询会话消息（投影全列；降序取尾后由调用方自行 reverse）。立即返回在途请求，结果从 result 取，abort() 在最近检查点中断。 */
    queryByParams(params: MessageQuery): Promise<Result<StoredNovelMasterChatMessage[], AppError>>;

    /** 按 id 取消息；不存在返回 null。 */
    queryById(id: string): Promise<Result<StoredNovelMasterChatMessage | null, AppError>>;

    /** 追加一条消息（含发号与 touch 会话）。 */
    append(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>>;

    /** 流式 assistant 插行（同款校验、发号与 id；只 insert + touch 会话）。 */
    begin(sessionId: string, message: NovelMasterChatMessage): Promise<Result<StoredNovelMasterChatMessage, AppError>>;

    /** 一步步收口：写最终内容 / 用量 / 来源，返回是否改到行。 */
    complete(messageId: string, changes: MessageCompleteChanges): Promise<Result<boolean, AppError>>;

    /** 流式过程中的内容更新（直接转仓储，不失效缓存）。 */
    updateByParams(id: string, changes: MessageChanges): Promise<Result<boolean, AppError>>;

    /** 替换消息正文（用户编辑）。 */
    updateContent(messageId: string, content: MessageContent): Promise<Result<StoredNovelMasterChatMessage, AppError>>;

    /** 删除单条消息（连带检查点链）。 */
    delete(id: string): Promise<Result<void, AppError>>;

    /** 从指定消息分叉出新会话。 */
    fork(sessionId: string, upToMessageId: string): Promise<Result<Session, AppError>>;

    /** 按 seq 区间切换隐藏状态（CAS）；返回受影响行数。 */
    updateHiddenRange(sessionId: string, fromSeq: number, toSeq: number, hidden: boolean): Promise<Result<number, AppError>>;

    /** 截断指定消息之后的历史（物理删除 tail，连带检查点与缓存失效）。 */
    truncateAfter(sessionId: string, afterMessageId: string | null): Promise<Result<void, AppError>>;
}
