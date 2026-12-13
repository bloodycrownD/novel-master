/**
 * 聊天实体（project / session）改名共享纯规则。
 *
 * 读现有实体与写改名两步留在管理器（ProjectManager.rename / SessionManager.rename
 * 各自直写，仓储自己取）；本文件只收同步、只收值的零件：trim 非空校验
 * （CHAT_INVALID_ARGUMENT）与写未命中的 CHAT_NOT_FOUND 载荷。错误文案与 kind 由
 * 调用方逐字透传，两端的错误契约一个字符都不变。
 *
 * @module domain/component/chat/rename-chat-entity
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** 聊天实体改名纯规则（project / session 两管理器共用；读实体与写改名两步在管理器）。 */
export const ChatEntity = {
    /** 原始名字 trim 并校验非空：空名返回 CHAT_INVALID_ARGUMENT（detail 文案由调用方逐字传入）。 */
    trim(rawName: string, emptyDetail: string): Result<string, AppError> {
        const trimmed = rawName.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: emptyDetail }));
        }
        return Result.ok(trimmed);
    },

    /** 改名写未命中（实体不存在/已删）的 CHAT_NOT_FOUND 载荷（kind 与 detail 文案由调用方逐字传入）。 */
    notFound(kind: "project" | "session", id: string, notFoundDetail: string): AppError {
        return new AppError("CHAT_NOT_FOUND", { detail: notFoundDetail, kind, id });
    },
} as const;
