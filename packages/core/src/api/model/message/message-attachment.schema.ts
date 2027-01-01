/**
 * 消息附件 wire 类型与解码（`attachments_json`）。
 *
 * 附件是按 `kind` 判别的联合，每种附件只带自己的字段：文本文件、图片、目录、技能引用、批注。
 * 解码同时认旧格式（`source` / `action` / `content` 的扁平袋），读成对应的新形态；
 * 旧格式里的操作记录（write / edit / rename 等）没有对应形态，解码得到 null，由调用方丢弃。
 * 只读认识的键，其余键一律忽略；结构不符沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/message/message-attachment.schema
 */

import {AppError} from "@/api/common/errors/app-error.js";
import {Result} from "@/api/common/errors/result.js";
import {Coerce} from "@/api/common/util/coerce.js";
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
     * 旧格式里没有对应形态的附件（操作记录、没有路径的空壳）得到 null。
     */
    decode(raw: unknown, prefix = ""): Result<MessageAttachment | null, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [prefix, `expected object`].filter(Boolean).join(": ")}));
        }
        if (raw.kind === "annotate") {
            return AnnotateDraftSchema.decode(raw, prefix);
        }
        if (raw.kind === "skill") {
            if (!Guards.isNonEmptyString(raw.name)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "name" : `${prefix}.name`), `expected non-empty string`].filter(Boolean).join(": ")}));
            }
            return Result.ok({kind: "skill", name: raw.name});
        }
        if (typeof raw.kind === "string") {
            const kind = PATH_KINDS.find((known) => known === raw.kind);
            if (kind === undefined) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "kind" : `${prefix}.kind`), `expected ${'"file" | "image" | "dir" | "skill" | "annotate"'}`].filter(Boolean).join(": ")}));
            }
            if (!Guards.isNonEmptyString(raw.path)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "path" : `${prefix}.path`), `expected non-empty string`].filter(Boolean).join(": ")}));
            }
            return Result.ok({kind, path: raw.path});
        }

        // 旧格式：`source` / `action` / `content` 扁平袋。
        if (raw.action === "skillAttach" || (raw.path == null && typeof raw.skillName === "string" && raw.skillName !== "")) {
            if (!Guards.isNonEmptyString(raw.skillName)) {
                return Result.err(new AppError("CONFIG_DECODE_INVALID_SCHEMA", {detail: [(prefix === "" ? "skillName" : `${prefix}.skillName`), `expected non-empty string`].filter(Boolean).join(": ")}));
            }
            return Result.ok({kind: "skill", name: raw.skillName});
        }
        const path = Coerce.nullableText(raw.path) ?? "";
        if (path !== "") {
            if (raw.action !== "annotate") {
                if (raw.type === "dir") {
                    return Result.ok({kind: "dir", path});
                }
                if (Guards.isImageFilePath(path)) {
                    return Result.ok({kind: "image", path});
                }
                return Result.ok({kind: "file", path});
            }
            // 旧批注的划词原文与说明只在 content 的 action XML 里，正文是一段 JSON。
            let params: unknown = null;
            const body = /\{[\s\S]*\}/.exec(Coerce.string(raw.content))?.[0];
            if (body != null) {
                try {
                    params = JSON.parse(body);
                } catch {
                    params = null;
                }
            }
            const source: Record<string, unknown> = Guards.isRecord(params) ? params : {};
            const draft: Record<string, unknown> = {id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, path: Coerce.nullableText(source.path) ?? path, originalText: Coerce.string(source.originalText), userAnnotation: Coerce.string(source.userAnnotation)};
            for (const key of ["renderStart", "renderEnd", "startLine", "endLine"]) {
                if (source[key] !== undefined) {
                    draft[key] = source[key];
                }
            }
            return AnnotateDraftSchema.decode(draft, prefix);
        }
        return Result.ok(null);
    },

} as const;
