import { NovelMasterBootstrap } from "@novel-master/core"
import { TdbcOpen } from "@novel-master/core/common"
import type { TdbcConnection } from "@novel-master/core/driver/tdbc"
import type { CoreRows } from "@novel-master/core/registry";
type PersistentPreferences = CoreRows["persistentPreferences"];
import type { PersistentStateService } from "@novel-master/core/service/persistent-state";
// api/internal 重组：SerializationDecode 已随根面收窄退出公开面（plan §3），core 内部消费改从源模块取。
import {  SerializationDecode  } from "../../src/api/common/serialization/serialization-decode.js";
import { type AgentService } from "@novel-master/core/service/agent";
// api/internal 重组：agentDefinitionSchema 已随 /agent 桶收窄退出公开面（plan §3），改从源模块取。
import {  agentDefinitionSchema  } from "../../src/api/model/agent/agent-definition.schema.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { SessionService } from "@novel-master/core/service/session";
import type { ProjectService } from "@novel-master/core/service/project";
import type { MessageRuntimeService } from "../../src/api/service/message/port/message-runtime.port.js";
import {  type MessageCheckpointService  } from "@novel-master/core/service/message";
import { type SessionFsService } from "@novel-master/core/service/session-fs";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import { BUILTIN_PROVIDER_UUID_OPENAI } from "../../src/internal/domain/model/provider/builtin-providers.js";
import type { Model } from "../../src/api/model/provider/model.js";
import assert from "node:assert/strict";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { unwrap } from "./result-unwrap.js";
import { freshCore, getInternalRow } from "./fresh-core.js";

export interface NovelMasterTestContext {
    readonly conn: TdbcConnection;
    readonly state: PersistentStateService;
    readonly preferences: PersistentPreferences;
    readonly agentService: AgentService;
    readonly projects: ProjectService;
    readonly sessions: SessionService;
    readonly messages: MessageRuntimeService;
    readonly sessionFs: SessionFsService;
    readonly sessionKkv: SessionKkvPort;
    /** 夹具种入的模型行（内置 openai provider 下 vendorModelId="gpt-test"），默认智能体 pin 它。 */
    readonly seededModel: Model;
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
    // 装一代测试条目先于 bootstrap（生产组装根同序：先 install 条目再 init）：bootstrap
    // 的可选种子段（内置技能 / general.yaml）与启动维护段经登记表行取连接（对象装配
    // 拍板②取值属性行间取），条目晚装会让这些段全部「未登记：conn」失败——技能目录
    // 缺失会连累依赖 bootstrap 种入的用例（T-AS2 删除内置名）。
    const core = freshCore(conn);
    await NovelMasterBootstrap.init(conn);
    const state = core.get("persistentStateService");
    const agentService = core.get("agentService");
    // 模型行按生产运行时的形态补齐：bootstrap 已 seed 内置 provider（openai 等），
    // 用户在 provider 下建模型行，agent 定义以 savedModelId（UUID）pin 模型。夹具把
    // 这两步补上，会话才能解析出模型——MessageManager.append 的 assistant 分支经
    // ModelManager.queryBySession 取 vendorModelId，definition.model 与模型行缺一
    // 即报 AGENT_MODEL_NOT_SET（101015）。
    // 幂等播种：同一进程可能开多条连接（是否共享同一内存库随 tdbc 池实现而定），
    // 直接 insert、撞 PROVIDER_MODEL_NAME_DUPLICATE 即查询复用已有行——两种拓扑下都幂等。
    const insertedModel = await core.get("modelService").insert({
        providerId: BUILTIN_PROVIDER_UUID_OPENAI,
        vendorModelId: "gpt-test",
    });
    let seededModel: Model;
    if (insertedModel.ok) {
        seededModel = insertedModel.value;
    } else {
        assert.ok(AppErrorOps.is(insertedModel.error, "PROVIDER_MODEL_NAME_DUPLICATE"), `夹具播种模型行失败：${insertedModel.error.message}`);
        const reused = unwrap(await core.get("modelService").queryByParams({ providerId: BUILTIN_PROVIDER_UUID_OPENAI }));
        seededModel = reused.find((m) => m.vendorModelId === "gpt-test")!;
    }
    // 种子化一个默认 agent + workspace 指针，让多数调用 ctx.sessions.create() 的测试
    // 无需手动设置 workspace agent 也能跑。decode 已 Result 化（safeParse 边界），
    // 夹具是测试边界：unwrap 解包，Err 即 throw（result-unwrap 语义）。
    const seedDefinition = unwrap(SerializationDecode.decode(
        { schemaVersion: 1, name: "测试默认 Agent", model: seededModel.id, prompts: { persist: {}, dynamic: {} } },
        agentDefinitionSchema,
    ));
    const insertedAgent = await agentService.insert(new Agent("test-default-agent", "global", null, 0, "", Result.ok(seedDefinition)));
    assert.ok(insertedAgent.ok || AppErrorOps.is(insertedAgent.error, "AGENT_DUPLICATE_NAME"), `夹具播种默认 agent 失败：${insertedAgent.ok ? "" : insertedAgent.error.message}`);
    await state.setCurrentAgentId("test-default-agent");
    // 统一路径模型过渡形态（变更点 12）：VfsServiceFactory 五域工厂退役，五个
    // ctx 入口暂时都返回同一棵单树服务（生产同款装配）。域内相对路径坐标系已
    // 不存在，消费方测试随各语义 Step（5/6/12/14/15）翻修时逐步改绝对路径或去
    // fixture 化；ctx 五方法形态的收敛不在路径层 Step 内。
    // 阶段二：内层单树服务直接产出管理器（VfsManager 是全 14 方法的本体；原旧门面
    // 类随构造参数整改线删除，不再有独立门面类）。
    // vfs 现在是服务行 vfsService（常驻名单，不是函数行），按行名现取。
    const singleTreeVfs = (): VfsService => core.get("vfsService");
    // 阶段二：sessions / messages 与生产同款走 run 时段读口（chatBundle 行已删除，
    // 消费方按对象装配拍板⑦改取 projects / sessions / messages 三个短名真行；
    // SessionRuntimeService / MessageRuntimeService 端口切片）——run-compaction /
    // SessionSubsession 等用例要打切片上的独有方法（createSubSession、
    // listMessageHeadersBySession）。
    const projects = core.get("projectService");
    const sessions = core.get("sessionRuntimeService");
    const messages = core.get("messageRuntimeService");
    return {
        conn,
        state,
        agentService,
        seededModel,
        preferences: core.get("persistentPreferences"),
        projects,
        sessions,
        messages,
        sessionFs: core.get("sessionFsService"),
        messageCheckpoint: core.get("messageCheckpointManager"),
        // 内部行（CoreContainerRows）不在 CoreServices 对外取件口的键集里，经夹具内部入口取（与生产 CoreContainer 同一实例同一通道）。
        sessionKkv: getInternalRow("sessionKkv"),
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
