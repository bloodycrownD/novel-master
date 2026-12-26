import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { registerInternalRow } from "../helpers/fresh-core.js";
import { AgentTools } from "../../src/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import { AgentDefinitionValidator } from "../../src/internal/domain/component/agent/agent-definition-validator.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import { FileToolNames } from "../../src/internal/domain/model/tool/file-tool-names.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import type { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import { McpToolSlug } from "../../src/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import type { McpEnabledTool } from "../../src/api/model/mcp/mcp-tool-definition.js";
import type { McpServerDto } from "../../src/api/model/mcp/mcp-server.dto.js";
import { Completed, Failed } from "../../src/api/common/errors/outcome.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { ToolDefinitionsRegistry } from "../../src/internal/domain/component/tool/tool-definitions.registry.js";
import { Result } from "../../src/api/common/errors/result.js";
import { unwrap } from "../helpers/result-unwrap.js";

/** di 测试改道（对象装配方案「测试」节）：AgentTools 原对象字面量补成类（内部行 agentTools），静态调用改经一代实例。 */
const agentTools = new AgentTools();

/** 本文件只验装配与名单、不碰库：夹具的 before 钩子装一代核心条目并把登记表实例绑给 CoreContainer。 */
novelMasterTestFixture();

const BASE_DEF: AgentDefinition = {
    name: "test",
    prompts: { persist: [], dynamic: [] },
};

const mockToolCtx: BuiltinToolContext = {
    vfs: {} as never,
    projectId: "proj",
    sessionId: "sess",
    subagent: {
        agentManager: {} as never,
        messages: {} as never,
        sessions: {} as never,
        createChildSession: async () => Result.ok(""),
        runChildAgent: async () => Result.ok({} as never),
        resolveChildModelId: () => Result.ok({ savedModelId: "", workspaceModelId: "" }),
        depth: 0,
        parentSignal: new AbortController().signal,
        parentSessionId: "proj",
        isSessionRunActive: () => false,
        callableAgents: [{ name: "general" }],
    },
};

/** 调用参数记录：本组用例只关心 serverId、工具名与入参的透传。 */
interface RecordedCall {
    readonly serverId: string;
    readonly toolName: string;
    readonly args: unknown;
}

/** 服务器 DTO 假件：注册名与调用链路只触达编号、会话与启用状态。 */
const serverDto = (serverId: string): McpServerDto => ({ id: serverId, sessionId: null, enabled: true } as McpServerDto);

/** 已启用工具条目工厂：注册名经 McpToolSlug 归一，与生产装配点（manager.listEnabledTools）同源。 */
const enabledTools = (serverId: string, toolNames: readonly string[], toolDescription?: string): readonly McpEnabledTool[] => toolNames.map((toolName) => ({
    server: serverDto(serverId),
    toolName: McpToolSlug.toolName(serverId, toolName),
    name: toolName,
    ...(toolDescription === undefined ? {} : { description: toolDescription }),
}));

/**
 * 调用通道假件一代（生产在 run 时经行现取）：mcpManager 行按编号回服务器 DTO，
 * mcpProtocolRepository 行记录调用参数并回给定 content。
 */
const registerCallChannel = (content: readonly unknown[]): RecordedCall[] => {
    const calls: RecordedCall[] = [];
    registerInternalRow("mcpManager", {
        queryById: async (id: string) => Result.ok(serverDto(id)),
        saveSession: async () => Result.ok(undefined),
        clearSession: async () => Result.ok(undefined),
    } as never);
    registerInternalRow("mcpProtocolRepository", {
        callTool: (server: McpServerDto, toolName: string, args: unknown) => {
            calls.push({ serverId: server.id, toolName, args });
            return { result: Promise.resolve(new Completed({ value: { content, isError: false }, sessionId: null })), abort: () => undefined };
        },
    } as never);
    return calls;
};

/** 注册类用例的占位假件：服务器查无、callTool 误触即抛，防误用静默通过。 */
const registerStubChannel = (): void => {
    registerInternalRow("mcpManager", {
        queryById: async () => Result.ok(null),
        saveSession: async () => Result.ok(undefined),
        clearSession: async () => Result.ok(undefined),
    } as never);
    registerInternalRow("mcpProtocolRepository", {
        callTool: () => {
            throw new Error("stub: 注册测试不应触达 callTool");
        },
    } as never);
};

/** 生产装配点（run-agent-turn 的 assembleMcpTools）同款的回合名单展开：摘占位、并 mcp__ 注册名。 */
function expandMcpNames(toolNames: Set<string>, tools: readonly McpEnabledTool[]): void {
    if (!toolNames.has("mcp")) return;
    toolNames.delete("mcp");
    for (const name of BuiltinTools.registerMcpTools(tools)) toolNames.add(name);
}

/** BuiltinTools.ensure（内置 11 件，含 mcp 占位）+ registerMcpTools 的公共装配：返回全局表与本回合名单；通道缺省占位假件，要执行的用例传 content 换调用通道假件。 */
const makeTurn = (tools: readonly McpEnabledTool[], channel?: { readonly content: readonly unknown[] }): { readonly registry: ToolRegistry; readonly turnNames: Set<string>; readonly calls: RecordedCall[] } => {
    let calls: RecordedCall[] = [];
    if (channel === undefined) registerStubChannel();
    else calls = registerCallChannel(channel.content);
    const registry = mountToolRegistry();
    BuiltinTools.ensure();
    const turnNames = agentTools.resolveNames(BASE_DEF);
    expandMcpNames(turnNames, tools);
    return { registry, turnNames, calls };
};

describe("BuiltinTools.registerMcpTools", () => {
    it("T-M20: 注册后表含 mcp__<server>__<tool> 复合名，占位 mcp 不进本回合名单，自带工具原样保留", () => {
        registerStubChannel();
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const builtinCount = registry.list().length;
        const turnNames = agentTools.resolveNames(BASE_DEF);
        expandMcpNames(turnNames, enabledTools("fs", ["read", "write"], "读一下"));
        assert.ok(registry.get("mcp__fs__read") != null);
        assert.ok(registry.get("mcp__fs__write") != null);
        // 占位不进本回合名单（有东西可替换时换掉，spec §D）；表里仍占一个已知名位。
        assert.ok(!turnNames.has("mcp"));
        assert.equal(turnNames.size, builtinCount - 1 + 2);
        assert.ok(turnNames.has("read"));
        // description 同步取快照（tool-definitions 装配期同步求值的前提），不依赖 ctx IO。
        assert.equal(registry.get("mcp__fs__read")?.description(mockToolCtx), "[MCP:fs] 读一下");
    });

    it("T-M20: MCP 工具与内置工具同名也不 throw（mcp__ 前缀命名空间保证）", () => {
        const { registry, turnNames } = makeTurn(enabledTools("srv", ["read"]));
        assert.ok(registry.get("read") != null);
        assert.ok(registry.get("mcp__srv__read") != null);
        assert.ok(!turnNames.has("mcp"));
    });

    it("T-P5: BuiltinTools.ensure 后注册表为 11 个，占位 mcp 在册", () => {
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        assert.equal(registry.list().length, 11);
        assert.ok(registry.get("mcp") != null);
    });

    it("T-P7: 没有可替换的工具（空快照）时占位同样不进本回合名单，无 mcp__ 工具，自带 10 件保留", () => {
        const { turnNames } = makeTurn([]);
        assert.ok(!turnNames.has("mcp"));
        assert.equal(turnNames.size, 10);
        assert.ok([...turnNames].every((name) => !name.startsWith("mcp__")));
        assert.ok(turnNames.has("read"));
    });

    it("registerMcpTools 收到含重复名的工具列表时同名只注册第一个，不抛（T-C25c 的注册侧最后防线）", () => {
        // 同一 server 声明两个归一后同名的工具（`.` 与 `-` 都归一成 `_`）。
        const { registry, turnNames } = makeTurn(enabledTools("a", ["a.b", "a-b"]));
        assert.ok(registry.get("mcp__a__a_b") != null);
        assert.equal(registry.list().filter((name) => name === "mcp__a__a_b").length, 1);
        assert.ok(!turnNames.has("mcp"));
    });

    it("注册的工具 run 经 mcpProtocolRepository 行调用（服务器 DTO 经 mcpManager 行按编号现取、原始工具名透传、通道调用时经行现取）", async () => {
        const { registry, calls } = makeTurn(enabledTools("fs", ["ping"]), { content: [{ type: "text", text: "pong" }] });
        const tool = registry.get("mcp__fs__ping");
        assert.ok(tool != null);
        const result = await tool.run({ x: 1 }, mockToolCtx);
        assert.ok(result.ok);
        assert.equal(result.value, "pong");
        assert.deepEqual(calls, [{ serverId: "fs", toolName: "ping", args: { x: 1 } }]);
    });

    it("持会话编号的调用遇 404 → 清会话后以新会话重发一次并落库新编号（原 T-C9 会话失效重连意图，后继在 registerMcpTools 的重发分支）", async () => {
        const cleared: string[] = [];
        const saved: Array<[string, string]> = [];
        const attempts: (string | null)[] = [];
        registerInternalRow("mcpManager", {
            queryById: async () => Result.ok({ id: "db", sessionId: "sess-1", enabled: true } as McpServerDto),
            saveSession: async (id: string, sessionId: string) => {
                saved.push([id, sessionId]);
                return Result.ok(undefined);
            },
            clearSession: async (id: string) => {
                cleared.push(id);
                return Result.ok(undefined);
            },
        } as never);
        registerInternalRow("mcpProtocolRepository", {
            callTool: (server: McpServerDto) => {
                attempts.push(server.sessionId ?? null);
                if (server.sessionId === "sess-1") {
                    // 会话失效：404 以 McpFailure（status 404）作 cause 上行，重发分支据此判定。
                    return { result: Promise.resolve(new Failed(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "session gone" }, { cause: { kind: "unknown", action: "retry", status: 404, detail: "session gone" } }))), abort: () => undefined };
                }
                return { result: Promise.resolve(new Completed({ value: { content: [{ type: "text", text: "重试成功" }], isError: false }, sessionId: "sess-2" })), abort: () => undefined };
            },
        } as never);
        const registry = mountToolRegistry();
        BuiltinTools.registerMcpTools(enabledTools("db", ["query"]));
        const tool = registry.get("mcp__db__query");
        assert.ok(tool != null);
        const output = unwrap(await tool.run({}, mockToolCtx));
        assert.equal(output, "重试成功");
        assert.deepEqual(attempts, ["sess-1", null], "首次带会话、重发不带会话");
        assert.deepEqual(cleared, ["db"], "重发前清掉失效会话");
        assert.deepEqual(saved, [["db", "sess-2"]], "重发拿到的新会话编号落库");
    });

    it("工具结果是 JSON 时整理成多行返回，非 JSON 文本原样", async () => {
        // 调用通道在 run 时经行现取（对象装配方案「测试」节）：两个假件各自装配完立刻调用，后注册的会覆盖前者。
        const json = makeTurn(enabledTools("kb", ["query"]), { content: [{ type: "text", text: '{"hits":[{"id":1798274923044444160,"title":"a"}]}' }] }).registry.get("mcp__kb__query");
        assert.ok(json != null);
        const jsonResult = await json.run({}, mockToolCtx);
        const plain = makeTurn(enabledTools("kb", ["query"]), { content: [{ type: "text", text: "第一行\n第二行 plain text" }] }).registry.get("mcp__kb__query");
        assert.ok(plain != null);
        const plainResult = await plain.run({}, mockToolCtx);
        assert.ok(jsonResult.ok && plainResult.ok);
        assert.equal(jsonResult.value, '{\n  "hits": [\n    {\n      "id": 1798274923044444160,\n      "title": "a"\n    }\n  ]\n}');
        assert.equal(plainResult.value, "第一行\n第二行 plain text");
    });

    it("两个回合各自装配不同的 MCP 快照时，各自回合名单互不串，先装配回合的实体仍可调用（全局同表、并回合）", async () => {
        // 「同时开着的项目或会话」场景：两个回合先后在同一张全局表上展开各自的
        // 快照；B 装配不换掉 A 的实体（不在 B 快照里的旧 mcp__ 条目不动），A 的
        // 调用通道照常经行现取走通——与改前每回合一张表、各自持有各自实体同口径。
        const calls = registerCallChannel([{ type: "text", text: "pong" }]);
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const turnA = agentTools.resolveNames(BASE_DEF);
        expandMcpNames(turnA, enabledTools("fs", ["read"], "读一下"));
        const turnB = agentTools.resolveNames(BASE_DEF);
        expandMcpNames(turnB, enabledTools("db", ["query"], "查一下"));
        // 各自名单是各自装配时的快照：互不串。
        assert.ok(turnA.has("mcp__fs__read"));
        assert.ok(!turnA.has("mcp__db__query"));
        assert.ok(turnB.has("mcp__db__query"));
        assert.ok(!turnB.has("mcp__fs__read"));
        // A 的实体仍在册，调用照常走通（serverId / 原始工具名按 A 的快照绑定）。
        const toolA = registry.get("mcp__fs__read");
        assert.ok(toolA != null);
        const runA = await toolA.run({}, mockToolCtx);
        assert.ok(runA.ok);
        assert.equal(runA.value, "pong");
        assert.deepEqual(calls, [{ serverId: "fs", toolName: "read", args: {} }]);
    });
});

describe("占位替换语义（T-M21，spec §D）", () => {
    it("T-M21: 占位名 mcp 不被 policy 归一改写（普通词，normalizeAgentToolPolicyName 原样返回）", () => {
        assert.equal(FileToolNames.normalizeAgentToolPolicyName("mcp"), "mcp");
    });

    it("T-M21: 名单筛选含占位 mcp（allow 含 mcp）→ 展开后含 mcp__ 工具与 allow 内自带工具，不再含占位", () => {
        registerStubChannel();
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const turnNames = agentTools.resolveNames({ ...BASE_DEF, tools: { allow: ["mcp", "read"] } });
        assert.ok(turnNames.has("mcp"));
        expandMcpNames(turnNames, enabledTools("fs", ["read", "query"]));
        assert.ok(!turnNames.has("mcp"));
        assert.ok(turnNames.has("mcp__fs__query"));
        assert.ok(turnNames.has("read"));
        assert.ok(!turnNames.has("write"));
        assert.ok(registry.get("mcp__fs__query") != null);
    });

    it("T-M21: 名单筛掉占位 mcp（deny 含 mcp）→ 无占位、无任何 mcp__ 工具", () => {
        const turnNames = agentTools.resolveNames({ ...BASE_DEF, tools: { deny: ["mcp"] } });
        assert.ok(!turnNames.has("mcp"));
        assert.ok([...turnNames].every((name) => !name.startsWith("mcp")));
        assert.ok(turnNames.has("read"));
    });
});

describe("智能体策略「MCP」项（T-P 单元级；run 级装配在 test/service/agent/）", () => {
    /** resolveNames 的公共前缀（无策略默认全量）。 */
    const resolve = (def: AgentDefinition): Set<string> => agentTools.resolveNames(def);

    it("T-P1: deny: [\"mcp\"] → 名单不含 mcp，自带工具不受影响", () => {
        const turnNames = resolve({ ...BASE_DEF, tools: { deny: ["mcp"] } });
        assert.ok(!turnNames.has("mcp"));
        assert.ok(turnNames.has("read"));
        assert.ok(turnNames.has("task"));
        assert.ok(turnNames.has("skill"));
    });

    it("T-P2: allow: [\"read\"] → 不含 mcp，也没有任何 mcp__ 工具", () => {
        const turnNames = resolve({ ...BASE_DEF, tools: { allow: ["read"] } });
        assert.ok(!turnNames.has("mcp"));
        assert.ok([...turnNames].every((name) => !name.startsWith("mcp__")));
        assert.deepEqual([...turnNames], ["read"]);
    });

    it("T-P3: allow: [\"mcp\", \"read\"] → 展开后含全部 mcp__ 工具与 read，不再含占位 mcp", () => {
        registerStubChannel();
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const turnNames = resolve({ ...BASE_DEF, tools: { allow: ["mcp", "read"] } });
        expandMcpNames(turnNames, enabledTools("fs", ["read", "write"]));
        assert.ok(!turnNames.has("mcp"));
        assert.ok(turnNames.has("mcp__fs__read"));
        assert.ok(turnNames.has("mcp__fs__write"));
        assert.ok(turnNames.has("read"));
        assert.ok(!turnNames.has("task"));
        assert.ok(registry.get("mcp__fs__write") != null);
    });

    it("T-P4: 无策略 → 展开后含全部工具（自带 10 + mcp__ 全部），不再含占位 mcp", () => {
        registerStubChannel();
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const turnNames = resolve(BASE_DEF);
        assert.ok(turnNames.has("mcp"));
        expandMcpNames(turnNames, enabledTools("fs", ["query"]));
        assert.ok(!turnNames.has("mcp"));
        assert.ok(turnNames.has("mcp__fs__query"));
        assert.ok(turnNames.has("task"));
        assert.equal(turnNames.size, 11);
        assert.ok(registry.get("mcp__fs__query") != null);
    });

    it("T-P5: 保存校验对 mcp 通过：allow [\"mcp\", \"read\"] 与 deny [\"mcp\"] 都在 11 件已知名单内", async () => {
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        const allowOk = await AgentDefinitionValidator.validate({ ...BASE_DEF, tools: { allow: ["mcp", "read"] } }, new Set(registry.list()));
        assert.ok(unwrap(allowOk) === undefined);
        const denyOk = await AgentDefinitionValidator.validate({ ...BASE_DEF, tools: { deny: ["mcp"] } }, new Set(registry.list()));
        assert.ok(unwrap(denyOk) === undefined);
    });

    it("T-P6: 模型侧工具定义里从不出现名为 mcp 的占位工具（展开后的回合名单）", () => {
        const { registry, turnNames } = makeTurn(enabledTools("fs", ["query"]));
        const defs = ToolDefinitionsRegistry.fromRegistry(registry.resolveTools(turnNames), mockToolCtx);
        assert.ok(defs.length >= 11);
        assert.ok(defs.every((def) => def.name !== "mcp"));
        assert.ok(defs.some((def) => def.name === "mcp__fs__query"));
    });
});