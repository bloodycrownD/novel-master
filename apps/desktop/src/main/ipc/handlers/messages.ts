/**
 * Messages IPC handlers — list, append, edit, hide, delete, rollback, composer
 * 零件端点（composerQuery/composerReplace/tokensFromPicker/partitionChips/
 * sendIntent/scanForSend/linkRoute/skillToolRefs/toolCardPath/rollbackConfirm/
 * bodyText，spec §2.3）。
 */
import { AppError, Guards, Result } from "@novel-master/core/common";
import { AbortError } from "@novel-master/core/common";
import { assert } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";
import { ToolSummary } from "@novel-master/core/model/chat/presentation/tool-summary";
import { TextBlocks, type ChatMessageData, type ContentBlock } from '@novel-master/core/model/message';
import type { RollbackConfirmDescriptor } from '@novel-master/core/model/message'
import type { ChatLinkRoute } from '@novel-master/core/model/chat';
import type {
    ChatMessageDto,
    ContentBlockDto,
    IpcResult,
    MessagesAppendRequest,
    MessagesBodyTextRequest,
    MessagesComposerQueryRequest,
    MessagesComposerReplaceRequest,
    MessagesDeleteRequest,
    MessagesEditRequest,
    MessagesFormatTokenRequest,
    MessagesForkRequest,
    MessagesHideRequest,
    MessagesHideRangeRequest,
    MessagesLinkRouteRequest,
    MessagesListRequest,
    MessagesPartitionChipsRequest,
    MessagesRollbackConfirmRequest,
    MessagesScanForSendRequest,
    MessagesScanForSendResult,
    MessagesSendIntentRequest,
    MessagesSetFloorPayload,
    MessagesSetFloorResult,
    MessagesShowRequest,
    MessagesShowRangeRequest,
    MessagesSkillToolRefsRequest,
    MessagesTokensFromPickerRequest,
    MessagesToolCardPathRequest,
    MessagesTruncateAfterRequest,
    SessionDto,
    SessionFsRollbackRequest,
    SkillRefDto,
} from '../../../../shared/ipc-types.js';
import { IpcResults } from "../ipc-result.js";
import { DesktopRuntimeSingleton } from '../../runtime/desktop-runtime-singleton.js';
import { ComposerStatusRefresh } from '../../services/notify-composer-status-after-kkv-clear.js';

// chat 零件与发送扫描服务（登记表常驻行 chatParts / chatAttachmentScan：与今天模块级单例同代同实例）。
const ChatParts = CoreServices.get("chatPartsService");
const ChatAttachmentScanService = CoreServices.get("chatAttachmentScanService");

function toDto(msg: ChatMessageData): ChatMessageDto {
    return {
        id: msg.id,
        sessionId: msg.sessionId,
        role: msg.role,
        hidden: msg.hidden,
        seq: msg.seq,
        createdAtMs: msg.createdAtMs,
        bodyText: ChatParts.fromBlocks(msg.content.blocks),
        contentBlocks: (msg.content.blocks ?? []).map((block): ContentBlockDto | null => {
            switch (block.type) {
                case 'text':
                    return { type: 'text', text: block.text };
                case 'thinking':
                    return { type: 'thinking', text: block.text };
                case 'redacted_thinking':
                    return { type: 'redacted_thinking' };
                case 'tool_use':
                    return { type: 'tool_use', id: block.id, name: block.name, input: block.input };
                case 'tool_result': {
                    const view = ToolSummary.resultView(block);
                    const value = block.result.ok ? block.result.value : undefined;
                    const subagentSessionId = Guards.isRecord(value) && typeof value.subagentSessionId === "string" ? value.subagentSessionId : undefined;
                    return {
                        type: 'tool_result',
                        toolUseId: block.toolUseId,
                        tool: block.tool,
                        ok: block.result.ok,
                        text: view.text,
                        ...(view.summary !== undefined ? { summary: view.summary } : {}),
                        ...(subagentSessionId !== undefined ? { subagentSessionId } : {}),
                    };
                }
                default:
                    return null;
            }
        }).filter((b): b is ContentBlockDto => b != null),
        ...(msg.attachments != null && msg.attachments.length > 0 ? { attachments: msg.attachments } : {}),
    };
}
export const Messages = {
    list(req: MessagesListRequest): Promise<IpcResult<ChatMessageDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const messagesRead = await rt.messages.queryByParams({ sessionId: req.sessionId });
            if (messagesRead.kind === "failed") return Result.err(messagesRead.error);
            // IPC handler 未注入 hooks（中断分支不可达）；命中即不变量破坏，断言收口。
            assert(messagesRead.kind === "completed", "Messages.list 未注入 hooks，queryByParams 不应产生中断");
            return Result.ok(messagesRead.value.map(toDto));
        });
    },

    append(req: MessagesAppendRequest): Promise<IpcResult<ChatMessageDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const msg = await rt.messages.append(req.sessionId, req.role, TextBlocks.of(req.text));
            return msg.map(toDto);
        });
    },

    edit(req: MessagesEditRequest): Promise<IpcResult<ChatMessageDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const existing = await rt.messages.queryById(req.messageId);
            if (!existing.ok) return Result.err(existing.error);
            if (existing.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${req.messageId}`, kind: "message", id: req.messageId, messageId: req.messageId }));
            // 在首个 text 块处合并编辑文本；thinking / tool_use 顺序原样保留（首个之后的 text 块丢弃）。
            const merged: ContentBlock[] = [];
            let textReplaced = false;
            for (const block of existing.value.content.blocks ?? []) {
                if (block.type === 'text') {
                    if (!textReplaced) {
                        merged.push({ type: 'text', text: req.text });
                        textReplaced = true;
                    }
                } else {
                    merged.push(block);
                }
            }
            return (await rt.messages.updateContent(req.messageId, { blocks: merged })).map(toDto);
        });
    },

    hide(req: MessagesHideRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const msg = await rt.messages.queryById(req.messageId);
            if (!msg.ok) return Result.err(msg.error);
            if (msg.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${req.messageId}`, kind: "message", id: req.messageId, messageId: req.messageId }));
            const hidden = await rt.messages.updateHiddenRange(msg.value.sessionId, msg.value.seq, msg.value.seq, true);
            return hidden.map(() => undefined);
        });
    },

    show(req: MessagesShowRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const msg = await rt.messages.queryById(req.messageId);
            if (!msg.ok) return Result.err(msg.error);
            if (msg.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `message not found: ${req.messageId}`, kind: "message", id: req.messageId, messageId: req.messageId }));
            const shown = await rt.messages.updateHiddenRange(msg.value.sessionId, msg.value.seq, msg.value.seq, false);
            return shown.map(() => undefined);
        });
    },

    hideRange(req: MessagesHideRangeRequest): Promise<IpcResult<{ count: number }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const count = await rt.messages.updateHiddenRange(req.sessionId, req.fromSeq, req.toSeq, true);
            return count.map((n) => ({ count: n }));
        });
    },

    showRange(req: MessagesShowRangeRequest): Promise<IpcResult<{ count: number }>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const count = await rt.messages.updateHiddenRange(req.sessionId, req.fromSeq, req.toSeq, false);
            return count.map((n) => ({ count: n }));
        });
    },

    truncateAfter(req: MessagesTruncateAfterRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            await rt.messageTranscriptEffects.truncateMessagesAfter(req.sessionId, req.afterSeq);
            return Result.ok(undefined);
        });
    },

    remove(req: MessagesDeleteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.messages.delete(req.messageId);
        });
    },

    setFloor(req: MessagesSetFloorPayload): Promise<IpcResult<MessagesSetFloorResult>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            // clear rule_snapshot + file_cache 由 Core setMessageFloorAtMessage 完成
            const result = await rt.messageTranscriptEffects.setMessageFloorAtMessage(req.projectId, req.sessionId, req.messageId);
            // 置位：project∪annotate；禁止终态强制 []
            if (!result.ok) return Result.err(result.error);
            await ComposerStatusRefresh.afterFloorOrCompaction({ projectId: req.projectId, sessionId: req.sessionId });
            return Result.ok(result.value);
        });
    },

    fork(req: MessagesForkRequest): Promise<IpcResult<SessionDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const forked = await rt.messages.fork(req.sessionId, req.messageId);
            // nm-throw: keep — 本项目 IPC 取消约定（P4 协议）——IpcResult 线格式没有「取消」表达，中断分支转 AbortError，依赖方 formatIpcError 映射 IPC_ABORTED（run-scope.ts 边界同款）。
            if (forked.kind === "cancelled" || forked.kind === "replaced") throw AbortError.create();
            // nm-throw: keep — 本项目边界转码约定——core Result 失败解包上抛，依赖方 IpcResults.from 的 catch 统一收编转 IpcResult（五期 handler 既有形态）。
            if (forked.kind === "failed") throw forked.error;
            const session = forked.value;
            return Result.ok({
                id: session.id,
                projectId: session.projectId,
                title: session.title,
                parentSessionId: session.parentSessionId,
                createdAtMs: session.createdAtMs,
                updatedAtMs: session.updatedAtMs,
                deletedAtMs: session.deletedAtMs,
                copyStatus: session.copyStatus,
                copySourceSessionId: session.copySourceSessionId,
                copySourceSeq: session.copySourceSeq,
            });
        });
    },

    rollback(req: SessionFsRollbackRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            // 实现侧只读 options?.field（message-rollback.service.ts:158-226），空对象与 undefined 等价，恒传对象免去空判。
            const rollbackOptions = {
                ...(req.skipVfsReconcile ? { skipVfsReconcile: true as const } : {}),
            };
            // R20：回滚与批注草稿处理合并成员（mode=锚点角色：rewind 清空该会话草稿、
            // undo-send 从附件恢复），main 侧不再自打 annotateDraftService.clear；
            // composer 状态条刷新是端上投影，留端（CR-5）。
            const rolled = await rt.sessionFs.rollbackWithDraft({
                sessionId: req.sessionId,
                projectId: req.projectId,
                messageId: req.messageId,
                mode: req.mode,
                options: rollbackOptions,
            });
            if (!rolled.ok) return Result.err(rolled.error);
            await ComposerStatusRefresh.afterSessionKkvCleared({ projectId: req.projectId, sessionId: req.sessionId });
            return Result.ok(undefined);
        });
    },

    /** 光标处未完成的 `@…`/`$…` 查询；无活跃 token 时 data 为 null。 */
    composerQuery(req: MessagesComposerQueryRequest): Promise<IpcResult<{ readonly start: number; readonly query: string } | null>> {
        return IpcResults.from(async () => Result.ok(ChatParts.detectQuery(req.text, req.cursor, req.trigger)));
    },

    /** 用完整 token 替换 `[start, cursor)`，末尾补空格（若尚无）。 */
    composerReplace(req: MessagesComposerReplaceRequest): Promise<IpcResult<{ readonly text: string; readonly cursor: number }>> {
        return IpcResults.from(async () => Result.ok(ChatParts.replaceToken(req.text, req.cursor, req.start, req.token)));
    },

    /** 选择器多选 → 正文 token 列表（先 dir 后 file）。 */
    tokensFromPicker(req: MessagesTokensFromPickerRequest): Promise<IpcResult<string[]>> {
        return IpcResults.from(async () => ChatParts.tokensFromPickerSelection(req.selectedDirs, req.selectedFiles));
    },

    /** 拆成状态 / attach（attach 仅兼容旧数据过滤，UI 不再渲染）。 */
    partitionChips(req: MessagesPartitionChipsRequest): Promise<IpcResult<{ readonly status: readonly (typeof req.attachments)[number][]; readonly attach: readonly (typeof req.attachments)[number][] }>> {
        return IpcResults.from(async () => Result.ok(ChatParts.partition(req.attachments)));
    },

    /** 发送门闩判定（hasSendable 三通道 + resume 放行 + sendDisabled 组合）。 */
    sendIntent(req: MessagesSendIntentRequest): Promise<IpcResult<{ readonly hasSendable: boolean; readonly allowResumeWithoutInput: boolean; readonly attachOnly: readonly []; readonly sendDisabled: boolean }>> {
        return IpcResults.from(async () => Result.ok(ChatAttachmentScanService.evaluateSendIntent(req)));
    },

    /** 发送链区间扫描编排（区间扫描 ∪ 掩码全量 → mergeByPath；DTO 直接引用 core 形状）。 */
    scanForSend(req: MessagesScanForSendRequest): Promise<IpcResult<MessagesScanForSendResult>> {
        return IpcResults.from(async () => ChatAttachmentScanService.scanForSend({ sessionId: req.sessionId, text: req.text, confirmedRanges: req.confirmedRanges }));
    },

    /** R9 链接点击意图三步（http 判定 → 识别 → 候选根探测经核心 VFS）。 */
    linkRoute(req: MessagesLinkRouteRequest): Promise<IpcResult<(ChatLinkRoute & { readonly notFoundDescriptor?: unknown }) | null>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            // 根推导与探测都在核心管理器内部（spec R9 定案）；desktop 现行层级
            // 序列 = 会话 → 项目 → 全局（缺编号层级由核心按前置条件跳过）。
            const routed = await ChatParts.chatLinkRoute({
                target: req.target,
                projectId: req.projectId,
                sessionId: req.sessionId,
                levels: ["session", "project", "global"],
            });
            if (!routed.ok) return routed;
            // not-found 时随路带未命中提示文案（descriptor，宿主 translator 渲染；
            // renderer 不引 core——ChatLinkResolver.notFoundMessage 的 IPC 替身；
            // path 缺失时不带 descriptor，renderer 沿自有 trimmed 文案兜底）。
            const value = routed.value;
            if (value.kind !== "not-found") return Result.ok(value);
            return Result.ok({ ...value, ...(value.path == null ? {} : { notFoundDescriptor: ChatParts.notFoundMessage(value.path) }) });
        });
    },

    /** 插入正文的 `@path`（目录带尾 `/`，落库扫描后带前导 `/`）。 */
    formatToken(req: MessagesFormatTokenRequest): Promise<IpcResult<string>> {
        return IpcResults.from(async () => ChatParts.formatToken(req.path, req.isDir));
    },

    /** skill 工具跳转三元组批量解析（与入参 tools 对位，无 ref 槽位为 null）。 */
    skillToolRefs(req: MessagesSkillToolRefsRequest): Promise<IpcResult<readonly (SkillRefDto | null)[]>> {
        return IpcResults.from(async () => {
            const { projectId } = req;
            return Result.ok(req.tools.map((tool) => (projectId == null ? ChatParts.fromInput(tool.name, tool.input) : ChatParts.fromInput(tool.name, tool.input, projectId)) ?? null));
        });
    },

    /** 工具卡片 VFS 文件路径解析（read/write/edit 及 vfs.* 别名；无路径 data 为 null）。 */
    toolCardPath(req: MessagesToolCardPathRequest): Promise<IpcResult<string | null>> {
        return IpcResults.from(async () => Result.ok(ChatParts.toolCardPath(req.toolName, req.input) ?? null));
    },

    /** 回滚确认 Alert 的 descriptor（primary / degraded / backfill）。 */
    rollbackConfirm(req: MessagesRollbackConfirmRequest): Promise<IpcResult<RollbackConfirmDescriptor>> {
        return IpcResults.from(async () => Result.ok(ChatParts.descriptor(req.mode, req.kind, req.missingPaths == null ? undefined : { missingPaths: req.missingPaths })));
    },

    /** 从 content blocks 提取可读正文（跳过 thinking 块）。 */
    bodyText(req: MessagesBodyTextRequest): Promise<IpcResult<string>> {
        return IpcResults.from(async () => {
            // DTO 的 text 已是核心算好的最终文本，直接当成功值送 fromBlocks（失败文本已带 `Error:` 前缀，再走 error 侧会被重复加前缀）。
            const blocks = req.blocks.map((block): ContentBlock | null => {
                switch (block.type) {
                    case "text":
                        return { type: "text", text: block.text };
                    case "thinking":
                        return { type: "thinking", text: block.text };
                    case "tool_use":
                        return { type: "tool_use", id: block.id, name: block.name, input: block.input };
                    case "tool_result":
                        return { type: "tool_result", toolUseId: block.toolUseId, tool: block.tool, result: { ok: true, value: block.text } };
                    default:
                        return null;
                }
            }).filter((b): b is ContentBlock => b != null);
            return Result.ok(ChatParts.fromBlocks(blocks));
        });
    },
} as const;
