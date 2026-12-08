/**
 * Chat 零件服务 port（layer-exports-plan §3.2 chat 行 H1 §4-24~30）：composer
 * `@路径` / chip、聊天链接、技能卡、消息值判定、元数据、附件 XML、工具卡
 * 路径的对外协议边界，方法体逐字转调 `domain/component` 零件本体——UTF-16
 * 偏移、i18n key、XML 形态不变。
 *
 * @module api/service/chat/port/chat-parts.port
 */

import type { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { ChatMessageData } from "@/internal/domain/model/chat/message.js";
import type { AnnotateDraft } from "@/internal/domain/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/internal/domain/model/chat/message-attachment.schema.js";
import type { MessageMetadata } from "@/internal/domain/model/chat/message-metadata.js";
import type { SkillToolRef } from "@/internal/domain/model/chat/content-block.js";
import type { CoreMessageDescriptor } from "@/internal/i18n/keys.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";

/** `@路径` 查询命中（start/query 的 UTF-16 偏移口径不变）。 */
export type AtPathQueryHit = {
    readonly start: number;
    readonly query: string;
};

/** `@路径` token 替换产物（text/cursor 的 UTF-16 偏移口径不变）。 */
export type AtPathTokenReplace = {
    readonly text: string;
    readonly cursor: number;
};

/** 状态 / attach chip 拆分结果（泛型透传入参元素形态）。 */
export interface ComposerChipPartition<T extends { readonly source: string; readonly action?: string }> {
    readonly status: T[];
    readonly attach: T[];
}

/** 消息值判定与规则方法的入参形态：幂等（领域实例或纯数据均可）。 */
export type ChatMessageLike = ChatMessageData | ChatMessage;

/** 元数据读取结果（类型随端口同居转出）。 */
export type { MessageMetadata };

/**
 * Chat 零件服务（无状态纯规则，单例经服务出口转出）。
 */
export interface ChatPartsService {
    /** 光标处未完成的 `@…` / `$…` 查询；无活跃 token 时返回 null。 */
    detectAtPathQuery(text: string, cursor: number, trigger?: "@" | "$"): AtPathQueryHit | null;

    /** 插入正文的 `@path`（目录带尾 `/`，落库扫描后带前导 `/`）。 */
    formatAtPathToken(path: string, isDir: boolean): Result<string, AppError>;

    /** 用完整 token 替换 `[start, cursor)`，并在末尾补空格（若尚无）。 */
    replaceAtPathToken(text: string, cursor: number, start: number, token: string): AtPathTokenReplace;

    /** 选择器多选 → 正文 token 列表（先 dir 后 file）。 */
    atPathTokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>): Result<string[], AppError>;

    /** 拆成状态 / attach（attach 仅兼容旧数据过滤，UI 不再渲染）。 */
    partitionComposerChips<T extends { readonly source: string; readonly action?: string }>(attachments: readonly T[]): ComposerChipPartition<T>;

    /** 判定 href 是否为 http(s) 外部链接。 */
    isHttpChatLink(href: string): boolean;

    /** 识别聊天链接 href 是否指向工作区文件（非工作区目标返回 null）。 */
    resolveChatLink(href: string): string | null;

    /** 聊天路径链接未命中的提示文案（descriptor，宿主 translator 渲染）。 */
    chatLinkNotFoundMessage(path: string): CoreMessageDescriptor;

    /** 从 tool_use 输入解析技能卡跳转三元组（UI「跳详情」门控）。 */
    parseSkillToolRef(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined;

    /** 是否为 plain text user Undo Send 锚点。 */
    isUndoSendEligible(message: ChatMessageLike): boolean;

    /** 是否为 plain user 文本（含「只有批注、无正文」）。 */
    isPlainUserText(message: ChatMessageLike): boolean;

    /** 提取可编辑正文（仅 text 块；多段以双换行拼接）。 */
    editableText(message: ChatMessageLike): string | null;

    /** 从 `raw` 对象读取消息 metadata（无则 undefined）。 */
    readMessageMetadata(raw: Record<string, unknown> | null | undefined): MessageMetadata | undefined;

    /** 从消息附件解码批注草稿 XML（形态与原 codec 逐位一致）。 */
    decodeAnnotateDrafts(attachments: readonly MessageAttachment[] | null | undefined): AnnotateDraft[];

    /** 解析工具调用输入中的 VFS 文件路径（工具卡「打开文件」门控）。 */
    resolveVfsToolFilePath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined;
}
