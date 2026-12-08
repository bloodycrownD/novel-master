/**
 * Chat service factory（bootstrap 组装根）。
 *
 * @module bootstrap/chat/chat-service-factory
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import { ToolRunner } from "@/internal/domain/manager/tool/tool-runner.manager.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { MessageCheckpointFactory } from "@/api/factory/message-checkpoint/message-checkpoint-factory.js";
import { SessionKkvServiceFactory } from "@/api/factory/session-kkv/create-session-kkv-service.js";
import { WorkplaceServiceFactory } from "@/api/factory/workplace/create-workplace-service.js";
import { createSessionRepoDeps } from "@/internal/domain/manager/chat/session-repo-deps.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { DefaultProjectService } from "@/api/service/chat/impl/project.service.js";
import { DefaultMessageService } from "@/api/service/chat/impl/message.service.js";
import { DefaultMessageManager } from "@/internal/domain/manager/chat/message.manager.js";
import { DefaultSessionManager } from "@/internal/domain/manager/chat/session.manager.js";
import { DefaultUsageStatsService } from "@/api/service/chat/impl/usage-stats.service.js";
import { DefaultMessageTranscriptEffectsService } from "@/api/service/chat/impl/message-transcript-effects.service.js";
import { DefaultUserVfsTurnService } from "@/api/service/chat/impl/user-vfs-turn.service.js";
import type { MessageService } from "@/api/service/chat/port/message.port.js";
import type { ProjectService } from "@/api/service/chat/port/project.port.js";
import type { UsageStatsService } from "@/api/service/chat/port/usage-stats.port.js";
import type { MessageTranscriptEffectsService } from "@/api/service/chat/port/message-transcript-effects.port.js";
import type { UserVfsTurnService } from "@/api/service/chat/port/user-vfs-turn.port.js";

/** Shared chat services wired from one connection. */
interface ChatServiceBundle {
    readonly projects: ProjectService;
    /** 会话管理器（实现宿主）：agent 链建子会话（createSubSession）走管理器独有方法。 */
    readonly sessions: DefaultSessionManager;
    /** 消息管理器（实现宿主）：agent-runner / run-compaction 走管理器独有方法（listMessageHeadersBySession 等）。 */
    readonly messages: DefaultMessageManager;
    readonly usageStats: UsageStatsService;
}

/**
 * Session service 创建所需的额外依赖：读 workspace 当前 agentId/modelId
 * 以及 registry 首项回落。
 */
export interface ChatServicesSessionDeps {
    readonly state: {
        getCurrentAgentId(): Promise<Result<string | undefined, AppError>>;
        getCurrentModelId(): Promise<Result<string | undefined, AppError>>;
    };
    readonly agentRegistry: {
        listAgentIds(projectId?: string): Promise<readonly string[]>;
    };
}

/**
 * {@link ChatServiceFactory.createBundle} 可选装配项（rollback-large-jank Step 2）。
 *
 * @remarks yieldFn 注入 messageRepo 列表行解析的片间让步（runtime.messages
 * 链——token 标签、prompt input 等全量 listBySession 的消费方自动受益）；
 * 缺省不传 → repository 直通同步 map，与现状逐字节等价（desktop/cli 零影响）。
 */
interface ChatServicesOptions {
    readonly yieldFn?: () => Promise<void>;
}

/** `ChatServiceFactory.createUserVfsTurnBundle` 杩斿洖鍊笺€?*/
interface UserVfsTurnServiceBundle {
    readonly userVfsTurn: UserVfsTurnService;
}

export const ChatServiceFactory = {
    /**
   * Creates project, session, and message services sharing repositories.
   *
   * sessions / messages 产出管理器实例（实现宿主）：agent 链（run-agent-turn 的
   * runtime 端口声明 `Pick<DefaultSessionManager, …>` 与 `DefaultMessageManager`）
   * 建子会话与压缩执行走管理器独有方法，结构化赋值兼容 `SessionService` /
   * `MessageService` 端口，消费方零改动；project / usageStats 仍是保留服务。
   *
   * @param conn - Open connection after {@link NovelMasterBootstrap.init}
   * @param sessionDeps - Session service 创建会话时读 workspace 当前指针所需；
   *   projects/messages 不消费此参数。
   * @param options - 可选装配项（yieldFn 列表解析让步）；缺省 = 现状行为。
   */
    createBundle(conn: TdbcConnection, sessionDeps: ChatServicesSessionDeps, options?: ChatServicesOptions): ChatServiceBundle {
        const projectRepo = new SqliteProjectRepository(conn);
        const sessionRepo = new SqliteSessionRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn, options?.yieldFn);
        const vfsRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);

        const projects = new DefaultProjectService({
            conn,
            projects: projectRepo,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
        });

        const sessions = new DefaultSessionManager({
            conn,
            projects: projectRepo,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            state: sessionDeps.state,
            agentRegistry: sessionDeps.agentRegistry,
        });

        const messages = new DefaultMessageManager({
            conn,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            checkpoints: checkpointRepo,
        });

        const usageStats = new DefaultUsageStatsService(conn);

        return { projects, sessions, messages, usageStats };
    },

    /**
   * Creates a {@link MessageService} instance.
   *
   * yieldFn 只由 desktop/mobile 主 runtime 经 ChatServiceFactory.createBundle
   * bundle 注入；若未来需经本工厂注入再加可选参。
   */
    createMessage(conn: TdbcConnection): MessageService {
        const sessionRepo = new SqliteSessionRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn);
        const vfsRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
        return new DefaultMessageService({ conn, sessions: sessionRepo, messages: messageRepo, vfs: vfsRepo, checkpoints: checkpointRepo });
    },

    /**
   * 装配 chat 基础四仓储（projects / sessions / messages / vfs）；conn 或事务 tx 均可。
   *
   * 本体落 session-repo-deps.manager（manager 不能引 api/factory），session.manager
   * 事务块直调落点。
   */
    createRepoDeps(conn: TdbcConnection) {
        return createSessionRepoDeps(conn);
    },

    /**
   * 创建消息 transcript 副作用服务（置位成功时 clear session kkv）。
   *
   * @param conn - 已 bootstrap 的数据库连接
   */
    createMessageTranscriptEffects(conn: TdbcConnection): MessageTranscriptEffectsService {
        return new DefaultMessageTranscriptEffectsService({
            conn,
            // 裁定五：置位补偿消费的是消息管理器读口（get/hideRange/showRange/listBySessionTail），
            // 直接注入管理器实例——不再经 MessageService 门面。
            messages: new DefaultMessageManager({
                conn,
                sessions: new SqliteSessionRepository(conn),
                messages: new SqliteMessageRepository(conn),
                vfs: new SqliteVfsEntryRepository(conn),
                checkpoints: new SqliteMessageCheckpointRepository(conn),
            }),
            sessionKkv: SessionKkvServiceFactory.create(conn),
        });
    },

    /**
   * 鍒涘缓鐢ㄦ埛 VFS turn 鏈嶅姟涓庢鎺?append 闂寘锛堝叡浜繛鎺ヤ笌 repo锛夈€?
   */
    createUserVfsTurnBundle(conn: TdbcConnection): UserVfsTurnServiceBundle {
        const sessionRepo = new SqliteSessionRepository(conn);
        const messageRepo = new SqliteMessageRepository(conn);
        const vfsRepo = new SqliteVfsEntryRepository(conn);
        const checkpointRepo = new SqliteMessageCheckpointRepository(conn);
        const revisionRepo = new SqliteVfsRevisionRepository(conn);

        const messages = new DefaultMessageService({
            conn,
            sessions: sessionRepo,
            messages: messageRepo,
            vfs: vfsRepo,
            checkpoints: checkpointRepo,
        });

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const toolRunner = new ToolRunner(registry);
        const sessionKkv = SessionKkvServiceFactory.create(conn);

        const userVfsTurn = new DefaultUserVfsTurnService({
            conn,
            sessions: sessionRepo,
            sessionKkv,
            messages,
            chatMessages: messageRepo,
            checkpoints: checkpointRepo,
            entries: vfsRepo,
            revisions: revisionRepo,
            toolRunner,
            resolveToolCtx: (sessionId: string, projectId: string): BuiltinToolContext => ({
                // 统一路径模型：单树服务 + 全部绝对路径（变更点 12 收编 scoped 壳）
                vfs: new RevisionAwareVfsService(conn, new VfsManager(new SqliteVfsEntryRepository(conn))),
                projectId,
                sessionId,
                sessionKkv,
                // 目录规则默认启用：与 agent 链路（runAgentTurn）同款注入本会话 workplace
                // 服务，保证 write / mkdir 的补规则行为在两条链路一致。
                workplace: WorkplaceServiceFactory.create(conn, VfsRoots.sessionWorkplace(projectId, sessionId)),
                // A-14 path policy：用户 VFS turn 是用户界面编辑走工具链的通道，**有意不接**
                // FilteringVfsService / allowedPaths（变更点 26：allowedPaths 保持 undefined、
                // ctx.vfs 注入 raw 单树服务）——访问规则只约束智能体链路（runAgentTurn）。
                allowedPaths: undefined,
            }),
            messageCheckpoint: MessageCheckpointFactory.create(conn),
        });

        return {
            userVfsTurn,
        };
    },
} as const;
