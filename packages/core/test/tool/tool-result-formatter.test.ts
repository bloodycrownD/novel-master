import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import { Completed } from "../../src/api/common/errors/outcome.js";
import type { Agent } from "../../src/api/model/agent/agent.js";
import type { AgentRunResult } from "../../src/api/model/agent/agent-run-result.js";
import type { ChatMessageData } from "../../src/api/model/message/message.js";
import { Skill } from "../../src/api/model/skills/skill.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";
import type { WebsiteSiteDto } from "../../src/api/model/website/website-site.dto.js";
import { ToolResultViews } from "../../src/api/model/chat/presentation/tool-result-view.js";
import type { ToolResultBlock } from "../../src/api/model/message/content-block.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { ToolResultFormatter } from "../../src/internal/domain/component/tool/tool-result.formatter.js";
import { ToolResultFormats } from "../../src/internal/domain/component/tool/tool-result-formats.registry.js";
import { BuiltinTools } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { BuiltinToolContext, BuiltinToolSubagentContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { FileTools } from "../../src/internal/domain/manager/tool/vfs/vfs-tools.manager.js";
import { curlTool } from "../../src/internal/domain/manager/tool/curl/curl-tool.manager.js";
import { skillTool } from "../../src/internal/domain/manager/tool/skill/skill-tool.manager.js";
import { subagentTool } from "../../src/internal/domain/manager/tool/subagent/subagent-tool.manager.js";
import { websiteTool } from "../../src/internal/domain/manager/tool/website/website-tool.manager.js";

/** 旧实现采样出的固定样本：forLlm 文本与 summary 逐字节锁定。 */
interface Sample {
    readonly name: string;
    readonly tool: string;
    readonly output: unknown;
    readonly forLlm: string;
    readonly summary: string | undefined;
}

const CURL_LARGE_BODY = "x".repeat(300_000);

const SAMPLES: readonly Sample[] = [
    {
        name: "read-normal",
        tool: "read",
        output: { path: "/poem.txt", content: "alpha\nbeta", version: 1, mtimeMs: 0, offset: 1, limit: 2000, totalLines: 2, returnedLines: 2, truncated: false },
        forLlm: "     1|alpha\n     2|beta",
        summary: "2 lines",
    },
    {
        name: "read-offset",
        tool: "read",
        output: { path: "/a.md", content: "line-ten\nline-eleven", version: 1, mtimeMs: 0, offset: 10, limit: 2000, totalLines: 20, returnedLines: 2, truncated: false },
        forLlm: "    10|line-ten\n    11|line-eleven",
        summary: "2 lines",
    },
    {
        name: "read-truncated",
        tool: "read",
        output: { path: "/a.md", content: "line-1\nline-2", version: 1, mtimeMs: 0, offset: 1, limit: 2000, totalLines: 5000, returnedLines: 2000, truncated: true, nextOffset: 2001 },
        forLlm: "     1|line-1\n     2|line-2\n\nOutput truncated. Total lines: 5000. Continue with offset=2001.",
        summary: "truncated · 2000/5000 lines",
    },
    {
        name: "read-lastline-truncated",
        tool: "read",
        output: { path: "/big.txt", content: "first\nvery-long-tail", version: 1, mtimeMs: 0, offset: 1, limit: 2000, totalLines: 2, returnedLines: 2, truncated: true, lastLineTruncated: true, nextOffset: 2 },
        forLlm: "     1|first\n     2|very-long-tail\n\nOutput truncated. Last line was cut at the 50KB byte budget; its tail is not resumable (continue from the next line). Total lines: 2. Continue with offset=2.",
        summary: "truncated · 2/2 lines",
    },
    { name: "write-empty", tool: "write", output: {}, forLlm: "{}", summary: undefined },
    { name: "write-version", tool: "write", output: { version: 1 }, forLlm: "ok", summary: "ok" },
    { name: "edit-one", tool: "edit", output: { replacements: 1 }, forLlm: "{\n  \"replacements\": 1\n}", summary: "ok" },
    { name: "edit-many", tool: "edit", output: { replacements: 3 }, forLlm: "{\n  \"replacements\": 3\n}", summary: "3 replacements" },
    { name: "edit-legacy", tool: "edit", output: { version: 2, replacements: 2 }, forLlm: "ok", summary: "2 replacements" },
    {
        name: "fs-ls",
        tool: "fs",
        output: { entries: [{ path: "/创作规则.md", kind: "file" }, { path: "/原著", kind: "directory" }], total: 2, truncated: false },
        forLlm: "/创作规则.md\tfile\n/原著\tdirectory",
        summary: "2 entries",
    },
    {
        name: "fs-ls-truncated",
        tool: "fs",
        output: { entries: [{ path: "/a", kind: "file" }], total: 100, truncated: true, omitted: 99 },
        forLlm: "/a\tfile\n\nOutput truncated (99 entries omitted; total 100).",
        summary: "1/100 entries",
    },
    { name: "fs-mutation", tool: "fs", output: { ok: true }, forLlm: "ok", summary: "ok" },
    {
        name: "fs-mv-batch",
        tool: "fs",
        output: { ok: true, moved: 1, skipped: 0, movedPaths: ["/b"] },
        forLlm: "{\n  \"ok\": true,\n  \"moved\": 1,\n  \"skipped\": 0,\n  \"movedPaths\": [\n    \"/b\"\n  ]\n}",
        summary: "ok",
    },
    { name: "glob-normal", tool: "glob", output: { paths: ["/src/a.ts", "/src/b.ts"], total: 2, truncated: false }, forLlm: "/src/a.ts\n/src/b.ts", summary: "2 paths" },
    { name: "glob-truncated", tool: "glob", output: { paths: ["/a.ts"], total: 10, truncated: true }, forLlm: "/a.ts\n\nOutput truncated (9 more omitted; total 10).", summary: "1/10 paths" },
    {
        name: "grep-normal",
        tool: "grep",
        output: { matches: [{ path: "/src/a.ts", line: 3, column: 5, excerpt: "const x = 1;" }, { path: "/src/b.ts", line: 10, column: 1, excerpt: "export {}" }], total: 2, truncated: false },
        forLlm: "/src/a.ts:3:5: const x = 1;\n/src/b.ts:10:1: export {}",
        summary: "2 matches",
    },
    {
        name: "grep-truncated",
        tool: "grep",
        output: { matches: [{ path: "/a.ts", line: 1, column: 1, excerpt: "foo" }], total: 50, truncated: true },
        forLlm: "/a.ts:1:1: foo\n\nOutput truncated (49 more omitted; total 50).",
        summary: "1/50 matches",
    },
    {
        name: "task-normal",
        tool: "task",
        output: { text: "子代理已完成：角色档案已生成。", subagentSessionId: "child-1" },
        forLlm: "{\n  \"text\": \"子代理已完成：角色档案已生成。\",\n  \"subagentSessionId\": \"child-1\"\n}",
        summary: undefined,
    },
    {
        name: "task-stopped",
        tool: "task",
        output: { text: "[用户停止，无已生成文本]", subagentSessionId: "child-2", stopped: true, failureReason: "用户停止" },
        forLlm: "{\n  \"text\": \"[用户停止，无已生成文本]\",\n  \"subagentSessionId\": \"child-2\",\n  \"stopped\": true,\n  \"failureReason\": \"用户停止\"\n}",
        summary: undefined,
    },
    {
        name: "skill-load",
        tool: "skill",
        output: { action: "load", domain: "project", name: "demo", path: "SKILL.md", content: "# 技能标题\n\n第一段。", version: 1, truncated: false },
        forLlm: "     1|# 技能标题\n     2|\n     3|第一段。",
        summary: "project:demo",
    },
    {
        name: "skill-load-truncated",
        tool: "skill",
        output: { action: "load", domain: "global", name: "demo", path: "SKILL.md", content: "line1\nline2", version: 1, truncated: true },
        forLlm: "     1|line1\n     2|line2\n\nOutput truncated.\n续读请用 read 工具按技能文件的完整绝对路径与 offset/limit 读取。",
        summary: "global:demo",
    },
    {
        name: "skill-load-seen",
        tool: "skill",
        output: { action: "load", domain: "project", name: "demo", path: "SKILL.md", content: "该技能 SKILL.md 全文已在本请求提示词中（$ 引用或先前 load），无需重复装载。", version: 1, truncated: false, alreadyReferenced: true },
        forLlm: "该技能 SKILL.md 全文已在本请求提示词中（$ 引用或先前 load），无需重复装载。",
        summary: "project:demo · 已在提示词中",
    },
    {
        name: "skill-load-files",
        tool: "skill",
        output: { action: "load", domain: "project", name: "demo", path: "SKILL.md", content: "# 演示", version: 1, files: ["references/x.md", "assets/tpl.txt"], truncated: false },
        forLlm: "     1|# 演示",
        summary: "project:demo · 2 files",
    },
    {
        name: "curl-normal",
        tool: "curl",
        output: { url: "https://example.com/page", finalUrl: "https://example.com/page", method: "GET", status: 200, contentType: "text/html", body: "<html></html>", truncated: false, originalBytes: 13 },
        forLlm: "curl GET https://example.com/page\nStatus: 200 · text/html\n\n<html></html>",
        summary: "200 · 13B",
    },
    {
        name: "curl-redirect",
        tool: "curl",
        output: { url: "https://example.com/a", finalUrl: "https://example.com/b", method: "POST", status: 301, contentType: "", body: "moved", truncated: false, originalBytes: 5 },
        forLlm: "curl POST https://example.com/a → https://example.com/b\nStatus: 301\n\nmoved",
        summary: "301 · 5B",
    },
    {
        name: "curl-truncated",
        tool: "curl",
        output: { url: "https://example.com", finalUrl: "https://example.com", method: "GET", status: 200, contentType: "text/html", body: CURL_LARGE_BODY, truncated: true, originalBytes: 1_258_291 },
        forLlm: `curl GET https://example.com\nStatus: 200 · text/html\n\n${CURL_LARGE_BODY}`,
        summary: "truncated · 50KB/1.2MB",
    },
    {
        name: "curl-saved",
        tool: "curl",
        output: { url: "https://example.com", finalUrl: "https://example.com", method: "GET", status: 200, contentType: "text/html", body: "", truncated: true, originalBytes: 1_258_291, savedPath: "/tmp/curl-20260906-1f2e.html", message: "输出超过 50KB 预算，全文已自动保存，可用 read 分页读取。" },
        forLlm: "curl GET https://example.com\nStatus: 200 · text/html\n\n已落盘 /tmp/curl-20260906-1f2e.html\n输出超过 50KB 预算，全文已自动保存，可用 read 分页读取。",
        summary: "已落盘 /tmp/curl-20260906-1f2e.html",
    },
    {
        name: "website-saved",
        tool: "website",
        output: { site: "ddg", savedPath: "/tmp/website-1.txt", message: "输出超过 50KB 预算，全文已自动保存，可用 read 分页读取。" },
        forLlm: "已落盘 /tmp/website-1.txt\n输出超过 50KB 预算，全文已自动保存，可用 read 分页读取。",
        summary: "已落盘 /tmp/website-1.txt",
    },
];

function sampleBlock(sample: Sample): ToolResultBlock {
    return { type: "tool_result", toolUseId: `tu-${sample.name}`, tool: sample.tool, result: Result.ok(sample.output) };
}

describe("T-TR2/T-TR3: 内置工具解析器与改动前文本逐字节一致", () => {
    it("样本覆盖 10 个内置工具", () => {
        assert.deepEqual([...new Set(SAMPLES.map((sample) => sample.tool))].sort(), ["curl", "edit", "fs", "glob", "grep", "read", "skill", "task", "website", "write"]);
    });

    for (const sample of SAMPLES) {
        it(`T-TR2: ${sample.name} forLlm`, () => {
            assert.equal(ToolResultFormatter.forLlm(sampleBlock(sample)), sample.forLlm);
        });
        it(`T-TR3: ${sample.name} summarize`, () => {
            assert.equal(ToolResultFormatter.summarize(sampleBlock(sample)), sample.summary);
        });
    }
});

describe("T-TR1: result.value 保存原始输出、格式化不改写", () => {
    for (const sample of SAMPLES) {
        it(`${sample.name}: 格式化前后 result.value 与 run() 原始输出一致`, () => {
            const block = sampleBlock(sample);
            assert.equal(block.result.ok, true);
            if (!block.result.ok) return;
            assert.equal(block.result.value, sample.output, "result.value 必须原样引用工具输出");
            ToolResultFormatter.forLlm(block);
            ToolResultFormatter.summarize(block);
            assert.deepEqual(block.result.value, sample.output);
        });
    }
});

describe("T-TR1: 真实 run() 输出原样进入 result.value", () => {
    function assertBlockKeepsRaw(tool: string, raw: unknown): void {
        const block: ToolResultBlock = { type: "tool_result", toolUseId: `tu-real-${tool}`, tool, result: Result.ok(raw) };
        assert.ok(block.result.ok);
        if (!block.result.ok) return;
        assert.equal(block.result.value, raw, `${tool}: result.value 原样引用 run() 输出`);
        assert.deepEqual(JSON.parse(JSON.stringify(block.result.value)), JSON.parse(JSON.stringify(raw)), `${tool}: JSON 往返逐字段相等`);
    }

    it("文件工具 read / write / edit / glob / grep", async () => {
        const vfs = {
            read: async (path: string) => Result.ok({ path, content: "alpha\nbeta", version: 1, mtimeMs: 0 }),
            write: async () => Result.ok({ version: 1 }),
            edit: async () => Result.ok({ replacements: 1 }),
            glob: async () => Result.ok(["/a.ts", "/b.ts"]),
            grep: async () => Result.ok([{ path: "/a.ts", line: 1, column: 1, excerpt: "hello" }]),
        } as unknown as BuiltinToolContext["vfs"];
        const ctx: BuiltinToolContext = { vfs, projectId: "proj-1", sessionId: "sess-1" };
        const tools = Object.fromEntries(FileTools.create().map((tool) => [tool.name, tool]));
        assertBlockKeepsRaw("read", unwrap(await tools.read!.run({ path: "/a.txt" }, ctx)));
        assertBlockKeepsRaw("write", unwrap(await tools.write!.run({ path: "/a.txt", content: "hi" }, ctx)));
        assertBlockKeepsRaw("edit", unwrap(await tools.edit!.run({ path: "/a.txt", oldString: "hi", newString: "bye" }, ctx)));
        assertBlockKeepsRaw("glob", unwrap(await tools.glob!.run({ pattern: "**/*.ts" }, ctx)));
        assertBlockKeepsRaw("grep", unwrap(await tools.grep!.run({ pattern: "hello" }, ctx)));
    });

    it("fs 工具（经登记行 fsCommandManager）", async () => {
        freshCore({} as never);
        const vfs = { ls: async () => Result.ok([{ path: "/a.txt", kind: "file" }]) } as unknown as BuiltinToolContext["vfs"];
        registerInternalRow("vfsManager", vfs as never);
        const fsTool = FileTools.create().find((tool) => tool.name === "fs")!;
        const raw = unwrap(await fsTool.run({ action: "ls", path: "/" }, { vfs, projectId: "proj-1", sessionId: "sess-1" }));
        assertBlockKeepsRaw("fs", raw);
    });

    it("skill 工具（输出带 projectId）", async () => {
        const source = "---\nname: demo\ndescription: 演示\n---\n技能正文";
        const skill = new Skill("demo", "project", "proj-1", 3, source, SkillFrontMatterParser.parse(source));
        const ctx: BuiltinToolContext = {
            vfs: {} as never,
            projectId: "proj-1",
            sessionId: "sess-1",
            skills: { service: { queryByLocation: async () => Result.ok([skill]) }, projectId: "proj-1", effective: [skill] },
        };
        const raw = unwrap(await skillTool.run({ name: "demo" }, ctx));
        assertBlockKeepsRaw("skill", raw);
        assert.equal((raw as { projectId: string }).projectId, "proj-1");
    });

    it("task 工具", async () => {
        const childMessages: ChatMessageData[] = [{
            id: "child-m1",
            sessionId: "child-1",
            seq: 1,
            role: "assistant",
            content: { blocks: [{ type: "text", text: "子代理结果" }] },
            provider: null,
            createdAtMs: 0,
            hidden: false,
        }];
        const child: Agent = { id: "a1", valid: true, definition: { name: "child", prompts: { persist: [], dynamic: [] } } } as unknown as Agent;
        const subagent: BuiltinToolSubagentContext = {
            agentManager: { queryMergedByProjectId: async () => Result.ok([child]) },
            messages: { queryByParams: () => ({ result: Promise.resolve(new Completed(childMessages)), abort: () => {} }) },
            sessions: { queryById: async () => Result.ok(null) },
            createChildSession: async () => Result.ok("child-1"),
            parentSessionId: "parent-1",
            isSessionRunActive: () => false,
            runChildAgent: async () => Result.ok({ stopReason: "completed" } as AgentRunResult),
            resolveChildModelId: () => Result.ok({ savedModelId: "model-1", workspaceModelId: "model-1" }),
            depth: 0,
            parentSignal: new AbortController().signal,
            callableAgents: [],
        };
        const ctx: BuiltinToolContext = { vfs: {} as never, projectId: "proj-1", sessionId: "sess-1", subagent };
        const raw = unwrap(await subagentTool.run({ description: "子任务", prompt: "干活", subagentName: "child" }, ctx));
        assertBlockKeepsRaw("task", raw);
        assert.equal((raw as { subagentSessionId: string }).subagentSessionId, "child-1");
    });

    it("website 工具", async () => {
        const site = { id: "ddg", runnable: true } as WebsiteSiteDto;
        const ctx: BuiltinToolContext = {
            vfs: {} as never,
            projectId: "proj-1",
            sessionId: "sess-1",
            website: {
                queryById: async () => Result.ok(site),
                run: () => ({ result: Promise.resolve(new Completed("html body")), abort: () => {} }),
                siteSnapshot: [],
            },
        };
        const raw = unwrap(await websiteTool.run({ site: "ddg" }, ctx));
        assertBlockKeepsRaw("website", raw);
    });

    it("curl run() 的原始输出放进块后引用不变、格式化不改写", async () => {
        const fetchFn = (async () => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } })) as unknown as typeof fetch;
        const raw = await curlTool.run({ url: "https://example.com/x" }, { vfs: {} as never, projectId: "p1", sessionId: "s1", fetchFn });
        assert.ok(raw.ok);
        const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-real-curl", tool: "curl", result: Result.ok(raw.value) };
        assert.ok(block.result.ok);
        if (!block.result.ok) return;
        assert.equal(block.result.value, raw.value);
        assert.match(ToolResultFormatter.forLlm(block), /curl GET https:\/\/example.com\/x/);
        assert.equal(block.result.value, raw.value);
    });
});

describe("T-TR7: 内置工具名单与登记表对齐", () => {
    it("BuiltinTools.names() 里每个内置工具（mcp 占位除外）在登记表里都有一项", () => {
        // mcp 是装配期占位（真实 MCP 工具名带 mcp__ 前缀、结果为字符串），不在结果格式登记表范围内。
        const registered = BuiltinTools.names().filter((name) => name !== "mcp");
        assert.deepEqual(registered, ["read", "write", "edit", "fs", "glob", "grep", "task", "skill", "curl", "website"]);
        assert.deepEqual([...registered].sort(), Object.keys(ToolResultFormats).sort());
    });
});

describe("T-TR5: 字符串原样与未登记工具回落", () => {
    it("T-TR5: value 是字符串 → forLlm 原样返回，summarize 不出短话", () => {
        for (const tool of ["read", "website", "mcp__db__query", "mystery"]) {
            const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-str", tool, result: Result.ok("原始文本") };
            assert.equal(ToolResultFormatter.forLlm(block), "原始文本");
            assert.equal(ToolResultFormatter.summarize(block), undefined);
        }
    });

    it("未登记工具：forLlm 走 JSON.stringify，summarize 返回 undefined", () => {
        const value = { a: 1, nested: { b: "x" } };
        const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-unknown", tool: "mystery", result: Result.ok(value) };
        assert.equal(ToolResultFormatter.forLlm(block), JSON.stringify(value, null, 2));
        assert.equal(ToolResultFormatter.summarize(block), undefined);
    });

    it("已知工具收到非对象非字符串值时回落 JSON / undefined", () => {
        for (const value of [42, null]) {
            const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-read", tool: "read", result: Result.ok(value) };
            assert.equal(ToolResultFormatter.forLlm(block), String(value));
            assert.equal(ToolResultFormatter.summarize(block), undefined);
        }
    });

    it("数组等非记录形态同样回落", () => {
        const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-write", tool: "write", result: Result.ok([1, 2]) };
        assert.equal(ToolResultFormatter.forLlm(block), "[\n  1,\n  2\n]");
        assert.equal(ToolResultFormatter.summarize(block), undefined);
    });
});

describe("ToolResultFormatter.error / T-TR4", () => {
    it("TOOL_FAILED 带 details.cause：短话是去掉前缀与首尾空白的原因文本", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-fail-cause",
            tool: "read",
            result: Result.err(new AppError("TOOL_FAILED", { toolName: "read", cause: new Error("  磁盘读取失败  "), detail: "Tool failed: read" })),
        };
        assert.equal(ToolResultFormatter.summarize(block), "磁盘读取失败");
        assert.ok(ToolResultFormatter.forLlm(block).includes("磁盘读取失败"));
    });

    it("TOOL_CANCELLED：无短话（undefined）", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-cancel-summary",
            tool: "read",
            result: Result.err(new AppError("TOOL_CANCELLED", { toolName: "read" })),
        };
        assert.equal(ToolResultFormatter.summarize(block), undefined);
    });

    it("task 被用户停掉：ToolResultViews.from.ok=false、短话是 failureReason、给模型看的文本不变", () => {
        const value = { text: "[用户停止，无已生成文本]", subagentSessionId: "child-2", stopped: true, failureReason: "用户停止" };
        const block: ToolResultBlock = { type: "tool_result", toolUseId: "tu-task-stop", tool: "task", result: Result.ok(value) };
        const view = ToolResultViews.from(block);
        assert.equal(view.ok, false);
        assert.equal(view.summary, "用户停止");
        assert.equal(view.subagentSessionId, "child-2");
        assert.equal(view.text, JSON.stringify(value, null, 2));
    });

    it("取消是控制流：不带 Error: 前缀", () => {
        assert.equal(ToolResultFormatter.error(new AppError("TOOL_CANCELLED", { toolName: "read" })), "工具调用已取消");
    });

    it("失败块 result.ok=false，给模型看的文本带 Error: 前缀", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-fail",
            tool: "read",
            result: Result.err(new AppError("TOOL_FAILED", { toolName: "read", detail: "Tool failed: read" })),
        };
        assert.equal(block.result.ok, false);
        assert.equal(ToolResultFormatter.forLlm(block), "Error: Tool failed: read");
        assert.equal(ToolResultFormatter.summarize(block), "Tool failed: read");
    });

    it("取消块 result.ok=false，文本为「工具调用已取消」", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-cancel",
            tool: "read",
            result: Result.err(new AppError("TOOL_CANCELLED", { toolName: "read" })),
        };
        assert.equal(block.result.ok, false);
        assert.equal(ToolResultFormatter.forLlm(block), "工具调用已取消");
    });

    it("TOOL_FAILED 解包 VFS cause", () => {
        const cause = new AppError("VFS_NOT_FOUND", { path: "/missing", detail: "Path not found: /missing" });
        const error = new AppError("TOOL_FAILED", { toolName: "read", cause, detail: "Tool failed: read" });
        assert.equal(ToolResultFormatter.error(error), "Error: [NOT_FOUND] Path not found: /missing");
    });

    it("TOOL_INVALID_ARGUMENT 汇总 zod issues", () => {
        const error = new AppError("TOOL_INVALID_ARGUMENT", { toolName: "write", issues: [{ code: "custom", path: ["path"], message: "Required" }], detail: "Invalid input for tool: write" });
        assert.equal(ToolResultFormatter.error(error), "Error: Required");
    });

    it("普通 Error 与裸值回落", () => {
        assert.equal(ToolResultFormatter.error(new Error("boom")), "Error: boom");
        assert.equal(ToolResultFormatter.error("boom"), "Error: boom");
    });
});
