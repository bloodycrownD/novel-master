/**
 * 聊天实体（project / session）改名共享规则。
 *
 * project.service.rename 与 session.manager.rename 的逐字同构骨架收敛为一份：
 * trim 非空校验（CHAT_INVALID_ARGUMENT）→ 读现有实体 → 事务外单语句改名写
 * （两成员均不在事务回调里，helper 保持事务外单语句写，事务边界不变）→
 * 写失败报 CHAT_NOT_FOUND → 组装改名后的实体。错误文案与 kind 由调用方
 * 逐字透传，两端的错误契约一个字符都不变。
 *
 * @module domain/component/chat/rename-chat-entity
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

/** {@link ChatEntity.rename} 的入参；文案与 kind 由调用方逐字传入。 */
interface ChatEntityRenameArgs<T extends { id: string }> {
    /** 实体 id：改名写与 CHAT_NOT_FOUND 载荷共用。 */
    id: string;
    /** 原始名字（未 trim，trim 在本函数内做）。 */
    rawName: string;
    /** 改名落点字段：project 用 name，session 用 title。 */
    field: "name" | "title";
    /** 空名 CHAT_INVALID_ARGUMENT 的 detail 文案（逐字透传）。 */
    emptyDetail: string;
    /** CHAT_NOT_FOUND 的 kind：project 传 "project"，session 传 "session"。 */
    kind: "project" | "session";
    /** CHAT_NOT_FOUND 的 detail 文案（逐字透传）。 */
    notFoundDetail: string;
    /** 读现有实体（含不存在/已删的 CHAT_NOT_FOUND，失败原样透传）。 */
    getExisting: () => Promise<Result<T, AppError>>;
    /** 事务外单语句改名写；false = 实体不存在（→ CHAT_NOT_FOUND）。 */
    update: (id: string, name: string, updatedAtMs: number) => Promise<boolean>;
}

/** 聊天实体改名规则（project / session 两成员逐字同构骨架的唯一实现）。 */
export const ChatEntity = {
    async rename<T extends { id: string }>(args: ChatEntityRenameArgs<T>): Promise<Result<T, AppError>> {
        const trimmed = args.rawName.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: args.emptyDetail }));
        }
        const existing = await args.getExisting();
        if (!existing.ok) return existing;
        const updatedAtMs = Date.now();
        const updated = await args.update(args.id, trimmed, updatedAtMs);
        if (!updated) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: args.notFoundDetail, kind: args.kind, id: args.id }));
        }
        if (args.field === "name") {
            return Result.ok({ ...existing.value, name: trimmed, updatedAtMs });
        }
        return Result.ok({ ...existing.value, title: trimmed, updatedAtMs });
    },
} as const;
