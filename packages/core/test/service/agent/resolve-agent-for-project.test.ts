import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Result } from "../../../src/api/common/errors/result.js";
import { AppError, AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import type { AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import { AgentResolveManager } from "../../../src/internal/domain/manager/agent/agent-resolve.manager.js";
import { bindCoreContainer } from "../../../src/api/registry/core-container.js";
import { rejectsErr, unwrap } from "../../helpers/result-unwrap.js";

/**
 * resolveDefinitionForSession 的解析语义测试：AgentProjectResolver（项目智能体 v1）
 * 已随「项目智能体下线」裁定退役，「按项目 + 会话解析运行时定义」的语义迁入共享
 * 管理器，且只剩会话分支——会话持有的 agentId 走全局层解析，旧库残留的项目 custom
 * 配置（agentConfigJson）从结构上不再被读取，无需种子即可验证忽略语义。
 * resolveCurrentId / definition / modelId 家族由 agent-resolve 主测试钉，不在此重复。
 */

/** 本文件的假登记表：makeRuntime 逐用例覆盖同名行，其余名字误取即断言红。 */
const fakeRows = new Map<string, unknown>();
bindCoreContainer({
    get: (name: string) => {
        assert.ok(fakeRows.has(name), `本文件登记表只供 ${[...fakeRows.keys()].join("/")}，误取行：${name}`);
        return fakeRows.get(name);
    },
} as never);

/** 被测实例（无内存状态，依赖经取值属性从上面的假登记表取）。 */
const shared = new AgentResolveManager();

function definition(name: string): AgentDefinition {
    return { name, prompts: { persist: [], dynamic: [] } };
}

/**
 * 接三行：当前智能体指针在本语义族不参与解析；全局层定义按用例给出
 * （缺省给「全局助手」）；会话配置按用例给出（null = 会话不存在）。
 */
function makeRuntime(options: {
    readonly globalAgent?: (agentId: string) => Result<AgentDefinition | null, AppError>;
    /** 会话实体的智能体绑定（摊平字段），null = 会话不存在。 */
    readonly sessionConfig?: { readonly agentId?: string } | null;
}): void {
    fakeRows.set("persistentStateRepository", {
        getCurrentAgentId: async () => Result.ok(undefined),
        getCurrentModelId: async () => Result.ok(undefined),
    });
    fakeRows.set("agentManager", {
        // 项目层在项目智能体下线后不再有定义：会话分支只读全局层。
        queryAgentFromProject: async () => Result.ok(null),
        queryAgentFromGlobal: options.globalAgent ?? (async (agentId: string) =>
            agentId === "global-agent" ? Result.ok(definition("全局助手")) : Result.ok(null)),
    });
    fakeRows.set("sessionManager", {
        // Session 实体上智能体绑定已摊平成 agentId/modelId 字段（agentConfig 读口退役）。
        queryById: async () => Result.ok(options.sessionConfig == null ? null : options.sessionConfig),
    });
}

describe("resolveDefinitionForSession（AgentProjectResolver 退役后的承接口）", () => {
    it("会话持有 agentId：取全局层定义，source 恒为 session", async () => {
        makeRuntime({ sessionConfig: { agentId: "global-agent" } });
        const resolved = unwrap(await shared.resolveDefinitionForSession("p-1", "s-1"));
        assert.equal(resolved.source, "session");
        assert.equal(resolved.agentId, "global-agent");
        assert.equal(resolved.definition.name, "全局助手");
    });

    it("session.agentId 在注册表不存在：归一 AGENT_REFERENCED_NOT_FOUND，携带 agent_id 与诊断 detail", async () => {
        makeRuntime({
            globalAgent: async (agentId: string) =>
                Result.err(new AppError("AGENT_NOT_FOUND", { agentId, detail: `agent not found: ${agentId}` })),
            sessionConfig: { agentId: "ghost-agent" },
        });
        await rejectsErr(shared.resolveDefinitionForSession("p-1", "s-1"), (error: unknown) =>
            assert.ok(
                AppErrorOps.is(error, "AGENT_REFERENCED_NOT_FOUND") &&
                error.messageKey === "error.agent.referenced_not_found" &&
                error.messageParams?.agent_id === "ghost-agent" &&
                error.messageParams?.detail != null,
            ));
    });

    it("会话无智能体配置：CHAT_NOT_FOUND（会话分支是唯一解析路径）", async () => {
        makeRuntime({ sessionConfig: null });
        await rejectsErr(shared.resolveDefinitionForSession("p-1", "s-1"), (error: unknown) =>
            assert.ok(
                AppErrorOps.is(error, "CHAT_NOT_FOUND") &&
                error.messageKey === "error.chat.not_found" &&
                error.messageParams?.kind === "session" &&
                error.messageParams?.id === "s-1",
            ));
    });

    it("T-R3：注册表里同 agentId 改 definition 后，下次 resolve 拿最新版；先前取到的不受影响（引用语义）", async () => {
        let current = definition("v1");
        makeRuntime({
            globalAgent: async () => Result.ok(current),
            sessionConfig: { agentId: "session-agent" },
        });

        const first = unwrap(await shared.resolveDefinitionForSession("p-1", "s-1"));
        assert.equal(first.source, "session");
        assert.equal(first.agentId, "session-agent");
        assert.equal(first.definition.name, "v1");

        // 会话引用的 agentId 不变，但注册表里的 definition 内容更新了。
        current = definition("v2-after-update");

        const second = unwrap(await shared.resolveDefinitionForSession("p-1", "s-1"));
        // 每次 resolve 都从注册表现取，拿到的是最新 definition（引用语义）。
        assert.equal(second.source, "session");
        assert.equal(second.agentId, "session-agent");
        assert.equal(second.definition.name, "v2-after-update");
        // 之前那次拿到的 v1 引用不受影响（不是共享可变 slot）。
        assert.equal(first.definition.name, "v1");
    });
});