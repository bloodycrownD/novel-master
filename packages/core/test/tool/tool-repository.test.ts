import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Completed } from "../../src/api/common/errors/outcome.js";
import { Result } from "../../src/api/common/errors/result.js";
import { BUILTIN_TOOL_NAMES, MCP_GROUP_TOOL_NAME, type RegisteredTool } from "../../src/internal/domain/model/tool/tool.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";

/** 手搓一个在册工具：只有名字和描述要紧，run 交一个立刻完成的在途请求。 */
function tool(name: string, described = name): RegisteredTool {
    return {
        definition: { name, description: async () => described, inputSchema: { type: "object", properties: {} } },
        run: () => ({ result: Promise.resolve(new Completed(Result.ok(null))), abort: () => {} }),
    };
}

describe("ToolRepository（进程内的工具登记表）", () => {
    it("出生就带着十个内置工具（`mcp` 只是名单里的记号，不是表里的工具）", () => {
        const repository = mountToolRegistry();
        for (const name of BUILTIN_TOOL_NAMES.filter((name) => name !== MCP_GROUP_TOOL_NAME)) {
            assert.notEqual(repository.queryByName(name), undefined, name);
        }
        assert.equal(repository.queryByName(MCP_GROUP_TOOL_NAME), undefined);
    });

    it("登记后在册；同名再登记是覆盖", async () => {
        const repository = mountToolRegistry();
        repository.insertTool(tool("dup", "dup"));
        repository.insertTool(tool("dup", "dup2"));
        assert.equal(await repository.queryByName("dup")?.definition.description({} as never), "dup2");
    });

    it("按名单回表取实体：保持名单顺序，不在册的名字跳过（MCP 工具来了又走）", async () => {
        const repository = mountToolRegistry();
        repository.insertTool(tool("a"));
        repository.insertTool(tool("b"));
        assert.deepEqual(repository.queryByNames(["b", "gone", "a"]).map((registered) => registered.definition.name), ["b", "a"]);
        assert.deepEqual(repository.queryByNames([]), []);
        assert.equal(await repository.queryByName("a")?.definition.description({} as never), "a");
    });

    it("按名注销；没登记的注销什么都不做", () => {
        const repository = mountToolRegistry();
        repository.insertTool(tool("x"));
        repository.deleteByName("x");
        repository.deleteByName("never-registered");
        assert.equal(repository.queryByName("x"), undefined);
    });
});
