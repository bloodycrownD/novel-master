import {  NovelMasterBootstrap, createPersistentPreferences, PersistentStateFactory, TdbcOpen, type PersistentPreferences, type PersistentState, type TdbcConnection  } from "@novel-master/core";
// api/internal 重组：SerializationDecode 已随根面收窄退出公开面（plan §3），core 内部消费改从源模块取。
import {  SerializationDecode  } from "../../src/internal/common/serialization/decode.js";
import {  AgentServiceFactory, type AgentRegistryService  } from "@novel-master/core/agent";
// api/internal 重组：agentDefinitionSchema 已随 /agent 桶收窄退出公开面（plan §3），改从源模块取。
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import {  ChatServiceFactory, type MessageService, type ProjectService, type SessionService  } from "@novel-master/core/chat";
import {  SqliteProjectRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  SqliteSessionRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  DefaultProjectService  } from "../../src/api/service/chat/impl/project.service.js";
import {  DefaultSessionService  } from "../../src/api/service/chat/impl/session.service.js";
import {  MessageCheckpointFactory, type MessageCheckpointService  } from "@novel-master/core/message-checkpoint";
import {  SessionFsServiceFactory, type SessionFsService  } from "@novel-master/core/session-fs";
import {  SessionKkvServiceFactory, type SessionKkvService  } from "@novel-master/core/session-kkv";
import {  DefaultVfsService, RevisionAwareVfsService, type VfsService  } from "@novel-master/core/vfs";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";

export interface NovelMasterTestContext {
    readonly conn: TdbcConnection;
    readonly state: PersistentState;
    readonly preferences: PersistentPreferences;
    readonly agentRegistry: AgentRegistryService;
    readonly projects: ProjectService;
    readonly sessions: SessionService;
    readonly messages: MessageService;
    readonly sessionFs: SessionFsService;
    readonly sessionKkv: SessionKkvService;
    readonly messageCheckpoint: MessageCheckpointService;
    globalVfs(): VfsService;
    projectVfs(projectId: string): VfsService;
    sessionVfs(projectId: string, sessionId: string): VfsService;
    globalMetaVfs(): VfsService;
    projectMetaVfs(projectId: string): VfsService;
}

export async function openNovelMasterTestConnection(options?: { wrapConn?: (raw: TdbcConnection) => TdbcConnection }): Promise<NovelMasterTestContext> {
    BetterSqlite3Register.register();
    const rawConn = await TdbcOpen.open("tdbc:sqlite:file::memory:", {
        driver: BETTER_SQLITE3_DRIVER_NAME,
        filename: ":memory:",
    });
    // 装饰层（如 SQL 计数）必须在 bootstrap 与全部装配之前包上，之后每条语句才都被记到。
    const conn = options?.wrapConn ? options.wrapConn(rawConn) : rawConn;
    await NovelMasterBootstrap.bootstrap(conn);
    const state = PersistentStateFactory.create(conn);
    const agentRegistry = AgentServiceFactory.createRegistry(conn, state);
    // 种子化一个默认 agent + workspace 指针，让多数调用 ctx.sessions.create() 的测试
    // 无需手动设置 workspace agent 也能跑。
    await agentRegistry.upsert(
        "test-default-agent",
        SerializationDecode.decode(
            {
                schemaVersion: 1,
                name: "测试默认 Agent",
                prompts: { persist: {}, dynamic: {} },
            },
            agentDefinitionSchema,
        ),
    );
    await state.setCurrentAgentId("test-default-agent");
    const projectRepo = new SqliteProjectRepository(conn);
    const sessionRepo = new SqliteSessionRepository(conn);
    const messageRepo = new SqliteMessageRepository(conn);
    const vfsRepo = new SqliteVfsEntryRepository(conn);
    // 统一路径模型过渡形态（变更点 12）：VfsServiceFactory 五域工厂退役，五个
    // ctx 入口暂时都返回同一棵单树服务（生产同款装配）。域内相对路径坐标系已
    // 不存在，消费方测试随各语义 Step（5/6/12/14/15）翻修时逐步改绝对路径或去
    // fixture 化；ctx 五方法形态的收敛不在路径层 Step 内。
    const singleTreeVfs = (): VfsService => new RevisionAwareVfsService(conn, new DefaultVfsService(vfsRepo));
    return {
        conn,
        state,
        agentRegistry,
        preferences: createPersistentPreferences(conn),
        projects: new DefaultProjectService({ conn, projects: projectRepo, sessions: sessionRepo, messages: messageRepo, vfs: vfsRepo }),
        sessions: new DefaultSessionService({ conn, projects: projectRepo, sessions: sessionRepo, messages: messageRepo, vfs: vfsRepo, state, agentRegistry }),
        messages: ChatServiceFactory.createMessage(conn),
        sessionFs: SessionFsServiceFactory.create(conn),
        messageCheckpoint: MessageCheckpointFactory.create(conn),
        sessionKkv: SessionKkvServiceFactory.create(conn),
        // 统一路径模型过渡形态（变更点 12）：VfsServiceFactory 五域工厂退役，
        // 五个入口暂时都返回同一棵单树服务（生产同款装配）。域内相对路径坐标系
        // 已不存在，消费方测试随各语义 Step（5/6/12/14/15）翻修时逐步改绝对路径
        // 或去 fixture 化；ctx 形态的收敛不在路径层 Step 内。
        globalVfs: singleTreeVfs,
        projectVfs: (_projectId) => singleTreeVfs(),
        sessionVfs: (_projectId, _sessionId) => singleTreeVfs(),
        globalMetaVfs: singleTreeVfs,
        projectMetaVfs: (_projectId) => singleTreeVfs(),
    };
}
