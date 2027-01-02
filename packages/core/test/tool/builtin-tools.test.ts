import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import type { McpEnabledTool } from "../../src/api/model/mcp/mcp-tool-definition.js";
import { BUILTIN_TOOL_NAMES, MCP_GROUP_TOOL_NAME } from "../../src/internal/domain/model/tool/tool.js";
import { Session } from "../../src/api/model/session/session.js";
import type { ParallelToolOutcome } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

/** 适配器只读 `server.id`，这里给一个只带 id 的最小服务器对象。 */
function enabled(serverId: string, toolName: string, name = toolName): McpEnabledTool {
    return { server: { id: serverId }, toolName, name } as unknown as McpEnabledTool;
}

const settledValue = async <T>(request: { result: Promise<{ kind: string; value?: T }> }): Promise<T> => {
    const settled = await request.result;
    assert.equal(settled.kind, "completed");
    return settled.value as T;
};

describe("内置工具表", () => {
    it("内置名单是注册序：六个文件工具、task、skill、curl、website、mcp 记号", TIMEOUT, () => {
        assert.deepEqual(BUILTIN_TOOL_NAMES, ["read", "write", "edit", "fs", "glob", "grep", "task", "skill", "curl", "website", "mcp"]);
    });

    it("工具表一出生就带着十个内置工具；`mcp` 只是名单里的记号，不是表里的工具", TIMEOUT, () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        for (const name of BUILTIN_TOOL_NAMES.filter((name) => name !== MCP_GROUP_TOOL_NAME)) {
            assert.notEqual(core.get("toolRepository").queryByName(name), undefined, name);
        }
        assert.equal(core.get("toolRepository").queryByName(MCP_GROUP_TOOL_NAME), undefined);
    });

    it("每个在册工具的声明面都有名字、描述和入参定义，描述按会话求值", TIMEOUT, async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const session = new Session("p", null, null, null, null);
        for (const tool of core.get("toolRepository").queryByNames(BUILTIN_TOOL_NAMES)) {
            const description = await tool.definition.description(session);
            assert.ok(description.length > 0, tool.definition.name);
            assert.equal(tool.definition.inputSchema.type, "object", tool.definition.name);
        }
    });

    it("类形态的文件工具经运行器调用：write 落盘、read 读回、入参不合法被声明拦下", TIMEOUT, async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const file = `/projects/${project.id}/sessions/${session.id}/workplace/a.txt`;
        const core = freshCore(ctx.conn);
        const runner = core.get("toolRunner");
        const toolCtx = { session: { projectId: project.id, sessionId: session.id } };
        // 工具实体 = 登记表里的声明 + 绑好上下文的 run（生产上由 TurnToolManager.resolve 造，这里只造 write / read 两个）。
        const tools = core.get("toolRepository").queryByNames(["write", "read"]).map((tool) => ({ name: tool.definition.name, description: "", inputSchema: tool.definition.inputSchema, run: (input: unknown) => tool.run(input, toolCtx) }));
        const run = async (name: string, input: unknown): Promise<ParallelToolOutcome> => (await settledValue<ParallelToolOutcome[]>(runner.runParallel([{ name, input }], tools)))[0]!;

        assert.equal((await run("write", { path: file, content: "hello" })).ok, true);
        const read = await run("read", { path: file });
        assert.equal(read.ok, true);
        if (read.ok) {
            assert.equal((read.output as { content: string }).content, "hello");
        }

        const rejected = await run("read", { content: 1 });
        assert.equal(rejected.ok, false);
        if (!rejected.ok) {
            assert.equal((rejected.error as AppError).key, "TOOL_INVALID_ARGUMENT");
        }
    });
});

describe("McpToolAdapter.register", () => {
    it("把启用的条目登记成工具，声明面的名字、描述、入参定义来自条目", TIMEOUT, async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const session = new Session("p", null, null, null, null);
        const registered = core.get("mcpToolAdapter").register([enabled("srv-1", "mcp__srv1__query", "query")]);

        assert.deepEqual(registered, ["mcp__srv1__query"]);
        const tool = core.get("toolRepository").queryByName("mcp__srv1__query");
        assert.ok(tool != null);
        assert.equal(await tool.definition.description(session), "[MCP:srv-1] query");
        assert.deepEqual(tool.definition.inputSchema, { type: "object", properties: {} });
    });

    it("同名条目后者覆盖前者，返回的本批名字去重", TIMEOUT, async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const session = new Session("p", null, null, null, null);
        const registered = core.get("mcpToolAdapter").register([enabled("srv-1", "mcp__srv1__dup", "first"), enabled("srv-2", "mcp__srv1__dup", "second")]);

        assert.deepEqual(registered, ["mcp__srv1__dup"]);
        assert.equal(await core.get("toolRepository").queryByName("mcp__srv1__dup")!.definition.description(session), "[MCP:srv-2] second");
    });

    it("再次登记同名条目会换成新实体，清单位置不变，本批之外的旧条目不动", TIMEOUT, async () => {
        const core = freshCore(getNovelMasterTestContext().conn);
        const session = new Session("p", null, null, null, null);
        // 工具登记表是常驻行（freshCore 换代不换表），这里用本用例独占的服务器前缀隔离出自己的条目。
        core.get("mcpToolAdapter").register([enabled("srv-1", "mcp__rereg__a", "a"), enabled("srv-1", "mcp__rereg__b", "b")]);

        core.get("mcpToolAdapter").register([enabled("srv-9", "mcp__rereg__a", "a-again")]);

        assert.notEqual(core.get("toolRepository").queryByName("mcp__rereg__b"), undefined);
        assert.equal(await core.get("toolRepository").queryByName("mcp__rereg__a")!.definition.description(session), "[MCP:srv-9] a-again");
    });
});
