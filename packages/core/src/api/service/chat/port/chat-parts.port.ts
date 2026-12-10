/**
 * Chat 零件服务 port（服务规则整改 §一表 6-16）：消息值判定、composer
 * `@路径`/chip、聊天链接、技能卡、元数据、回滚确认、正文提取、工具卡路径、
 * R9 链接路由、R18 消息编辑合并——零件本体全部收回
 * `internal/domain/component/chat`，方法体逐字转调（成员名逐字保留）。
 *
 * @module api/service/chat/port/chat-parts
 */

import type { ChatMessage } from "@/internal/domain/component/chat/message/chat-message.js";
import type { ChatMessageData } from "@/api/model/chat/message.js";
import type { AnnotateDraft } from "@/api/model/chat/annotate-draft.schema.js";
import type { MessageAttachment } from "@/api/model/chat/message-attachment.schema.js";
import type { MessageMetadata } from "@/api/model/chat/message-metadata.js";
import type { ContentBlock, SkillToolRef } from "@/api/model/chat/content-block.js";
import type { RollbackConfirmDescriptor } from "@/api/model/chat/rollback-confirm.js";
import type { RollbackMode } from "@/api/model/chat/rollback-mode.js";
import type { ChatLinkRoute, ChatLinkTarget } from "@/api/model/chat/chat-link-route.js";
import type { ChatLinkRouteVfsProbe } from "@/internal/domain/manager/chat/chat-link-route.manager.js";
import type { CoreMessageDescriptor } from "@/api/common/i18n/keys.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/** 消息值判定与规则方法的入参形态：幂等（领域实例或纯数据均可）。 */
export type ChatMessageLike = ChatMessageData | ChatMessage;

/** 元数据读取结果（类型住公开类型层 api/model/chat）。 */
export type { MessageMetadata };

/** R9 链接路由入参：目标原文 + 候选根序列（两端差异由根列表承载）+ 探测通道。 */
export type ChatLinkRouteParams = {
    readonly target: ChatLinkTarget;
    /** 候选根序列（按探测顺序：desktop 会话→项目→全局三根；mobile 会话→项目两根）。 */
    readonly roots: readonly string[];
    readonly vfs: ChatLinkRouteVfsProbe;
};

/**
 * Chat 零件服务（无状态纯规则 + R9 编排，单例经服务出口转出）。
 */
export interface ChatPartsService {
    /** 是否为 plain text user Undo Send 锚点。 */
    isUndoSendEligible(message: ChatMessageLike): boolean;

    /** 是否为 plain user 文本（含「只有批注、无正文」）。 */
    isPlainUserText(message: ChatMessageLike): boolean;

    /** 提取可编辑正文（仅 text 块；多段以双换行拼接）。 */
    editableText(message: ChatMessageLike): string | null;

    /** 从消息附件解码批注草稿 XML（形态与原 codec 逐位一致）。 */
    decodeAnnotateDrafts(attachments: readonly MessageAttachment[] | null | undefined): AnnotateDraft[];

    /** R18 消息编辑合并：替换进首个 text 块、非文本块保序。 */
    applyTextEdit(message: ChatMessageLike, editedText: string): Result<ChatMessageData, AppError>;

    /** 插入正文的 `@path`（目录带尾 `/`，落库扫描后带前导 `/`）。 */
    formatToken(path: string, isDir: boolean): Result<string, AppError>;

    /** 选择器多选 → 正文 token 列表（先 dir 后 file）。 */
    tokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>): Result<string[], AppError>;

    /** 光标处未完成的 `@…` / `$…` 查询；无活跃 token 时返回 null。 */
    detectQuery(text: string, cursor: number, trigger?: "@" | "$"): { readonly start: number; readonly query: string } | null;

    /** 用完整 token 替换 `[start, cursor)`，并在末尾补空格（若尚无）。 */
    replaceToken(text: string, cursor: number, start: number, token: string): { readonly text: string; readonly cursor: number };

    /** 拆成状态 / attach（attach 仅兼容旧数据过滤，UI 不再渲染）。 */
    partition<T extends { readonly source: string; readonly action?: string }>(attachments: readonly T[]): { readonly status: T[]; readonly attach: T[] };

    /** 识别聊天链接 href 是否指向工作区文件（归一化逻辑路径；非工作区目标 null）。 */
    resolve(href: string): string | null;

    /** http(s) 外跳判定（R9 纯展示判定成员，桌面窗口导航策略消费）。 */
    isHttpLink(url: string): boolean;

    /** 聊天路径链接未命中的提示文案（descriptor，宿主 translator 渲染）。 */
    notFoundMessage(path: string): CoreMessageDescriptor;

    /** R9 链接点击意图三步：http 判定 → resolve → 候选根探测（经核心 VFS）。 */
    chatLinkRoute(params: ChatLinkRouteParams): Promise<Result<ChatLinkRoute, AppError>>;

    /** 从 tool_use 输入解析技能跳转三元组（供 UI 卡片「跳详情」门控使用）。 */
    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined;

    /** 从 skill 工具输出解析跳转三元组（供 `ToolResultBlock.build` 自动检测透传）。 */
    fromOutput(toolName: string, output: unknown, projectId?: string): SkillToolRef | undefined;

    /** 从 `raw` 对象读取 metadata（无则 undefined）。 */
    read(raw: Record<string, unknown> | null | undefined): MessageMetadata | undefined;

    /** 解析回滚确认 Alert 的 descriptor（primary / degraded / backfill）。 */
    descriptor(mode: RollbackMode, kind: "primary" | "degraded" | "backfill", ctx?: { missingPaths?: readonly string[] }): RollbackConfirmDescriptor;

    /** Extract readable plain text from content blocks (skips thinking blocks). */
    fromBlocks(blocks: readonly ContentBlock[]): string;

    /** 工具卡片 VFS 文件路径解析（read/write/edit 及 vfs.* 别名；非法或空路径 undefined）。 */
    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined;
}
