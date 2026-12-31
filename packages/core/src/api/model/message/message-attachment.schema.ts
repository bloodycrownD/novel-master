/**
 * 消息附件 wire 类型与手写校验（`attachments_json`）。
 * 只读认识的键，其余键一律忽略；结构不符与业务规则失败沿 `Result.err` 返回，不抛。
 *
 * @module domain/model/message/message-attachment.schema
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { Guards } from "@/api/common/util/guards.js";

/** 空 path 时落库 `name` 占位。 */
const NO_PATH_ATTACHMENT_NAME = "__no_path__";

/** 附件 action 枚举（提示词 `<action name>` / 落库真源）。 */
const MESSAGE_ATTACHMENT_ACTIONS = [
    "delete",
    "write",
    "edit",
    "mkdir",
    "rename",
    /** 跨目录移动；同目录换名仍用 `rename`。旧跨目录 `rename` 只读兼容。 */
    "move",
    "workplaceChange",
    "userAttach",
    "annotate",
    /** `$技能名` 引用：无 path，专用字段 `skillName` 为解析与展示唯一依据。 */
    "skillAttach",
] as const;

export type MessageAttachmentAction = (typeof MESSAGE_ATTACHMENT_ACTIONS)[number];

const MESSAGE_ATTACHMENT_ACTIONS_EXPECTED = MESSAGE_ATTACHMENT_ACTIONS.map((action) => `"${action}"`).join(" | ");

/** 展示 tag 形态：`write:/x`、`edit:/a→/b` 等（禁止写入新附件 `name`）。 */
const DISPLAY_TAG_NAME_RE = /^\w+:\//;

/** 单条消息附件。 */
export interface MessageAttachment {
    name: string;
    source: "workplace" | "attach" | "user_ops";
    type: "text" | "image" | "dir";
    /** workplace/attach 落库可长期为 null；发送后均为 action XML。workplace 为历史只读兼容，新数据不再产生。 */
    content: string | null;
    /** workplace/attach/user_ops 的逻辑 path。workplace 为历史只读兼容，新数据不再产生。 */
    path?: string;
    /** skillAttach 专用：引用的技能名（该形态无 path，chip 文案以此为准）。 */
    skillName?: string;
    /** 结构化 action；新写入应必填；历史可缺省。 */
    action?: MessageAttachmentAction;
}

/** 嵌套字段路径：根前缀为空时直接给字段名，否则点号分级。 */
function childPath(prefix: string, key: string): string {
    return prefix === "" ? key : `${prefix}.${key}`;
}

export const MessageAttachmentSchema = {
    /** 单条附件解码；`prefix` 是外层容器里的路径前缀（根上为空串）。 */
    decode(raw: unknown, prefix = ""): Result<MessageAttachment, AppError> {
        if (!Guards.isRecord(raw)) {
            return Result.err(SerializationDecode.invalid(prefix, "object"));
        }
        if (!Guards.isNonEmptyString(raw.name)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "name"), "non-empty string"));
        }
        if (raw.source !== "workplace" && raw.source !== "attach" && raw.source !== "user_ops") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "source"), '"workplace" | "attach" | "user_ops"'));
        }
        if (raw.type !== "text" && raw.type !== "image" && raw.type !== "dir") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "type"), '"text" | "image" | "dir"'));
        }
        if (raw.content !== null && typeof raw.content !== "string") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "content"), "string | null"));
        }
        if (raw.path !== undefined && typeof raw.path !== "string") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "path"), "string"));
        }
        if (raw.skillName !== undefined && typeof raw.skillName !== "string") {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "skillName"), "string"));
        }
        if (raw.action !== undefined && !MESSAGE_ATTACHMENT_ACTIONS.some((known) => known === raw.action)) {
            return Result.err(SerializationDecode.invalid(childPath(prefix, "action"), MESSAGE_ATTACHMENT_ACTIONS_EXPECTED));
        }
        // skillAttach：无 path，跳过 path/name 规则；skillName 必填校验在本分支内做
        if (raw.action === "skillAttach" && !Guards.isNonEmptyString(raw.skillName)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.attachment_skill_name_required" } }));
        }
        // 新写入（带 action）禁止把展示 tag 写入 name
        if (raw.action !== undefined && raw.action !== "skillAttach" && DISPLAY_TAG_NAME_RE.test(raw.name)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.attachment_name_display_tag_forbidden" } }));
        }
        if (raw.action !== undefined && raw.action !== "skillAttach" && raw.name !== MessageAttachmentSchema.storageName(raw.path)) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { descriptor: { key: "error.chat.attachment_name_storage_mismatch", params: { expected: MessageAttachmentSchema.storageName(raw.path) } } }));
        }
        const name = raw.name;
        const source = raw.source;
        const type = raw.type;
        const content = raw.content;
        const path = raw.path;
        const skillName = raw.skillName;
        const action = MESSAGE_ATTACHMENT_ACTIONS.find((known) => known === raw.action);
        const attachment: MessageAttachment = {
            name,
            source,
            type,
            content,
            ...(path !== undefined ? { path } : {}),
            ...(skillName !== undefined ? { skillName } : {}),
            ...(action !== undefined ? { action } : {}),
        };
        return Result.ok(attachment);
    },

    /**
     * 落库 `name`：有非空 path 时与 path 逐字相同；否则 `__no_path__`。
     * UI 永不把 `name` 当 chip 文案真源。
     */
    storageName(path: string | null | undefined): string {
        if (path == null || path === "") {
            return NO_PATH_ATTACHMENT_NAME;
        }
        return path;
    },
} as const;
