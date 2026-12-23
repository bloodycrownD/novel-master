/**
 * Session CRUD IPC handlers.
 */
import { GENERAL_AGENT_ID } from "@novel-master/core/model/agent";
import { AppError } from "@novel-master/core/common";
import { Result } from "@novel-master/core/common";
import type {
    IpcResult,
    MessageAttachmentDto,
    SessionAgentConfigDto,
    SessionCreateRequest,
    SessionDeleteRequest,
    SessionDto,
    SessionGetComposerDraftRequest,
    SessionListByProjectRequest,
    SessionProjectComposerStatusRequest,
    SessionPullTemplateRequest,
    SessionPushTemplateRequest,
    SessionRenameRequest,
    SessionSetAgentBindingRequest,
    SessionSetComposerDraftRequest,
    SessionSetModelOverrideRequest,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { VfsRoots } from "@novel-master/core/model/vfs";
import { WorkspaceMutatedForwarder } from "../forward-workspace-mutated.js";
import { IpcResults } from "../ipc-result.js";
import { ProjectComposerStatusService } from "../../services/project-composer-status.service.js";

function toDto(session: {
    id: string;
    projectId: string;
    title: string | null;
    parentSessionId: string | null;
    createdAtMs: number;
    updatedAtMs: number;
    deletedAtMs: number | null;
    copyStatus: "copying" | "failed" | null;
    copySourceSessionId: string | null;
    copySourceSeq: number | null;
}): SessionDto {
    return {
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
    };
}

/** 默认智能体是 general：先看项目层，项目层没有再看全局层；两层都没有返回 null。 */
async function defaultAgentId(rt: DesktopNovelMasterRuntime): Promise<string | null> {
    const fromProject = await rt.agentService.queryAgentFromProject("", GENERAL_AGENT_ID);
    if (!fromProject.ok) {
        return null;
    }
    if (fromProject.value != null) {
        return GENERAL_AGENT_ID;
    }
    const fromGlobal = await rt.agentService.queryAgentFromGlobal(GENERAL_AGENT_ID);
    return fromGlobal.ok && fromGlobal.value != null ? GENERAL_AGENT_ID : null;
}

export const Sessions = {
    listByProject(req: SessionListByProjectRequest): Promise<IpcResult<SessionDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return (await rt.sessions.queryByParams({ projectId: req.projectId, parentSessionId: null })).map((list) => list.map(toDto));
        });
    },

    create(req: SessionCreateRequest): Promise<IpcResult<SessionDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return (await rt.sessions.create(req.projectId, {title: req.title})).map(toDto);
        });
    },

    rename(req: SessionRenameRequest): Promise<IpcResult<SessionDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return (await rt.sessions.updateByParams({ id: req.id, title: req.title })).map(toDto);
        });
    },

    remove(req: SessionDeleteRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.sessions.deleteByParams({ ids: req.ids });
        });
    },

    pullTemplate(req: SessionPullTemplateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return rt.templateService.pullSessionTemplate(req.sessionId);
        });
    },

/**
 * 推送到项目工作区：用当前聊天工作区（文件 + workplace 规则）整树覆盖
 * project 模板（该项目所有会话的模板母本）。
 *
 * 成功后按 changedDirs 通知受影响的项目 workplace 子树刷新；sessionId 经
 * 会话查询取得（不改 Request 形状）；失败不 notify。
 */
    pushTemplate(req: SessionPushTemplateRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const pushed = await rt.templateService.pushSessionTemplate(req.sessionId);
            if (!pushed.ok) return pushed;
            const session = await rt.sessions.queryById(req.sessionId);
            if (!session.ok) return Result.err(session.error);
            if (session.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${req.sessionId}`, kind: "session", id: req.sessionId }));
            WorkspaceMutatedForwarder.notify({ changedDirs: [VfsRoots.projectWorkplace(session.value.projectId)] });
            return Result.ok(undefined);
        });
    },

    getComposerDraft(req: SessionGetComposerDraftRequest): Promise<IpcResult<string | null>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return (await rt.sessions.queryById(req.sessionId)).map((session) => session?.composerDraftJson ?? null);
        });
    },

    setComposerDraft(req: SessionSetComposerDraftRequest): Promise<IpcResult<boolean>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            return (await rt.sessions.updateByParams({ id: req.sessionId, composerDraftJson: req.draftJson })).map(() => true);
        });
    },

    projectComposerStatus(req: SessionProjectComposerStatusRequest): Promise<IpcResult<MessageAttachmentDto[]>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            // runtime 装配闸保留（与同文件其它 handler 同口径）；投影本身只读 core 的
            // annotate store，不再需要 runtime（十七期第2轮签名审计）。
            return Result.ok(await ProjectComposerStatusService.forSession(req.sessionId));
        });
    },

/**
 * 写会话级智能体绑定，整体覆盖：带上传入的 agentId 和会话当前的 modelId。
 *
 * `agentId: null` 表示将该会话的 agentId 同步为 workspace 当前 agent（作为该会话
 * 的新默认值）；会话始终持有 agentId，这不是解绑/回退，而是「同步到当前默认」。
 * 具体 id 直接写入。返回最新 config，UI 拿到后可直接刷新本地状态（无需重新 GET）。
 */
    setAgentBinding(req: SessionSetAgentBindingRequest): Promise<IpcResult<SessionAgentConfigDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const session = await rt.sessions.queryById(req.sessionId);
            if (!session.ok) return Result.err(session.error);
            if (session.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${req.sessionId}`, kind: "session", id: req.sessionId }));
            // null 表示同步到 workspace 当前 agent（state 优先，缺失用默认的 general）。
            // 会话始终持有 agentId，不存在「解绑」语义。
            let agentId = req.agentId;
            if (agentId == null) {
                const fromState = await rt.state.getCurrentAgentId();
                if (!fromState.ok) return Result.err(fromState.error);
                agentId = fromState.value && fromState.value !== "" ? fromState.value : await defaultAgentId(rt);
                if (agentId == null || agentId === "") {
                    return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "同步 workspace agent 失败：workspace 未配置 Agent，也没有默认的 general" }));
                }
            }
            // 只换 agent，会话当前的 modelId 原样带着。
            const binding = { agentId, modelId: session.value.agentConfig?.modelId };
            return (await rt.sessions.updateByParams({ id: req.sessionId, agentConfig: binding })).map(() => binding);
        });
    },

/**
 * 写会话级模型覆盖，整体覆盖：带上传入的 modelId 和会话当前的 agentId。
 *
 * `modelId: null` 清除覆盖；agentId 保持现状不动。返回最新 config，UI 拿到后
 * 可直接刷新本地状态（无需重新 GET）。
 */
    setModelOverride(req: SessionSetModelOverrideRequest): Promise<IpcResult<SessionAgentConfigDto>> {
        return IpcResults.from(async () => {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return Result.err(built.error);
            const rt = built.value;
            const session = await rt.sessions.queryById(req.sessionId);
            if (!session.ok) return Result.err(session.error);
            if (session.value == null) return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `session not found: ${req.sessionId}`, kind: "session", id: req.sessionId }));
            // modelId 为 null 是清除会话级覆盖。
            const binding = { agentId: session.value.agentConfig?.agentId ?? "", modelId: req.modelId ?? undefined };
            return (await rt.sessions.updateByParams({ id: req.sessionId, agentConfig: binding })).map(() => binding);
        });
    },
} as const;
