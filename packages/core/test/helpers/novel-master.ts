import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen, type TdbcConnection } from "@novel-master/core/driver/tdbc"
import { type PersistentPreferences } from "@novel-master/core/service/persistent-preferences"
import { type PersistentState } from "@novel-master/core/service/persistent-state";
import {  createPersistentPreferences, PersistentStateFactory  } from "@novel-master/core/factory";
// api/internal 重组：SerializationDecode 已随根面收窄退出公开面（plan §3），core 内部消费改从源模块取。
import {  SerializationDecode  } from "../../src/api/common/serialization/decode.js";
import { type AgentRegistryService } from "@novel-master/core/service/agent";
import {  AgentServiceFactory  } from "@novel-master/core/factory";
// api/internal 重组：agentDefinitionSchema 已随 /agent 桶收窄退出公开面（plan §3），改从源模块取。
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import { type ProjectService, type SessionService } from "@novel-master/core/service/chat";
import {  ChatServiceFactory  } from "@novel-master/core/factory";
import type { MessageService } from "../../src/api/service/chat/port/message.port.js";
import {  type MessageCheckpointService  } from "@novel-master/core/service/message-checkpoint";
import {  MessageCheckpointFactory  } from "@novel-master/core/factory";
import { type SessionFsService } from "@novel-master/core/service/session-fs";
import {  SessionFsServiceFactory  } from "@novel-master/core/factory";
import type { SessionKkvService } from "../../src/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import { createSessionKkvService } from "../../src/internal/domain/repo/session-kkv/create-session-kkv-service.js";
import { VfsRuntimeFactory } from "@novel-master/core/factory"
import { type VfsService } from "@novel-master/core/service/vfs";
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
    await NovelMasterBootstrap.init(conn);
    const state = PersistentStateFactory.create({ conn });
    const agentRegistry = AgentServiceFactory.createRegistry({conn, state});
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
    // 统一路径模型过渡形态（变更点 12）：VfsServiceFactory 五域工厂退役，五个
    // ctx 入口暂时都返回同一棵单树服务（生产同款装配）。域内相对路径坐标系已
    // 不存在，消费方测试随各语义 Step（5/6/12/14/15）翻修时逐步改绝对路径或去
    // fixture 化；ctx 五方法形态的收敛不在路径层 Step 内。
    // 阶段二：内层单树服务直接产出管理器（DefaultVfsService 门面只保留 8 个应用
    // 方法，不再满足 RevisionAware 包装要求的完整 VfsService）。
    const singleTreeVfs = (): VfsService => VfsRuntimeFactory.createTreeService({ conn });
    // 阶段二：sessions / messages 与生产同款走 run 时段读口（createBundle 产出，
    // SessionRuntimeService / MessageRuntimeService 端口切片）——run-compaction /
    // SessionSubsession 等用例要打切片上的独有方法（createSubSession、
    // listMessageHeadersBySession）。
    const { projects, sessions, messages } = ChatServiceFactory.createBundle({ conn, sessionDeps: { state, agentRegistry } });
    return {
        conn,
        state,
        agentRegistry,
        preferences: createPersistentPreferences({ conn }),
        projects,
        sessions,
        messages,
        sessionFs: SessionFsServiceFactory.create({ conn }),
        messageCheckpoint: MessageCheckpointFactory.create({ conn }),
        sessionKkv: createSessionKkvService(conn),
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
