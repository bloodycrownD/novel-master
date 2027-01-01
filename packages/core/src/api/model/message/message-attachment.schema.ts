/**
 * 消息附件 wire 类型与解码（`attachments_json`）。
 *
 * 附件是按 `kind` 判别的联合，每种附件只带自己的字段：文本文件、图片、目录、技能引用、批注。
 * 只读认识的键，其余键一律忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/message/message-attachment.schema
 */

import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {Guards} from "@/api/common/util/guards.js";
import {AnnotateDraftSchema, type AnnotateDraft} from "@/api/model/chat/annotate-draft.schema.js";

/** 文本文件；二进制文件也是这一种，取水时只给文件名。 */
export interface FileAttachment {
    readonly kind: "file";
    readonly path: string;
}

/** 图片文件；取水时只给文件名。 */
export interface ImageAttachment {
    readonly kind: "image";
    readonly path: string;
}

/** 目录；取水时给目录树。 */
export interface DirAttachment {
    readonly kind: "dir";
    readonly path: string;
}

/** `$技能名` 引用；没有路径，技能名是解析与展示的唯一依据。 */
export interface SkillAttachment {
    readonly kind: "skill";
    readonly name: string;
}

/** 消息上的一条附件。 */
export type MessageAttachment = FileAttachment | ImageAttachment | DirAttachment | SkillAttachment | AnnotateDraft;

/** 引用类附件（文件 / 图片 / 目录 / 技能）：引用的是工作区里的东西，取水时才知道给模型什么。 */
export type RefAttachment = FileAttachment | ImageAttachment | DirAttachment | SkillAttachment;

/** 路径类附件（文件 / 图片 / 目录）。 */
export type PathAttachment = FileAttachment | ImageAttachment | DirAttachment;

const PATH_KINDS = ["file", "image", "dir"] as const;

export const MessageAttachmentSchema = {
    /**
     * 单条附件解码；`prefix` 是外层容器里的路径前缀（根上为空串）。
     * 不认识的条目（含打平之前写入的旧格式）沿 Result.err 返回，由调用方丢弃。
     */
    decode(raw: unknown, prefix = ""): Result<MessageAttachment, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, "expected object"].filter(Boolean).join(": ")}));
        }
        if (raw.kind === "annotate") {
            return AnnotateDraftSchema.decode(raw, prefix);
        }
        if (raw.kind === "skill") {
            if (!Guards.isNonEmptyString(raw.name)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, "name: expected non-empty string"].filter(Boolean).join(": ")}));
            }
            return Result.ok({kind: "skill", name: raw.name});
        }
        const kind = PATH_KINDS.find((known) => known === raw.kind);
        if (kind === undefined) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, `kind: expected "file" | "image" | "dir" | "skill" | "annotate"`].filter(Boolean).join(": ")}));
        }
        if (!Guards.isNonEmptyString(raw.path)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, "path: expected non-empty string"].filter(Boolean).join(": ")}));
        }
        return Result.ok({kind, path: raw.path});
    },
} as const;
