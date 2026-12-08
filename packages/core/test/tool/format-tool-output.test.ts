import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  ReplaceNotFoundError  } from "../../src/internal/domain/component/vfs/compute-replace-not-found-error.js";
import {  ToolOutput  } from "../../src/internal/domain/manager/tool/format-tool-output.manager.js";

// entry_id 化后 vfsError.path 已是纯逻辑路径，不再含物理前缀
// （统一路径模型退役了 formatErrorForLlm 的 vfsScope 参数与 VfsScope 类型）。
const physicalPath = "/missing.txt";

describe("ToolOutput.formatForLlm", () => {
    it("returns ok for version-only write result", () => {
        assert.equal(ToolOutput.formatForLlm({ version: 1 }), "ok");
    });

    it("T10: returns ok for edit result with one replacement", () => {
        assert.equal(
            ToolOutput.formatForLlm({ version: 2, replacements: 1 }),
            "ok",
        );
    });

    it("T10: multi replacement edit result returns ok", () => {
        assert.equal(
            ToolOutput.formatForLlm({ version: 2, replacements: 3 }),
            "ok",
        );
    });

    it("returns ok for { ok: true } fs mutating results", () => {
        assert.equal(ToolOutput.formatForLlm({ ok: true }), "ok");
    });

    it("MUT-01: skill write 变更回执渲染 ok（不再 JSON 展开）", () => {
        assert.equal(
            ToolOutput.formatForLlm({
                action: "write",
                domain: "project",
                name: "demo",
                path: "SKILL.md",
                version: 2,
            }),
            "ok",
        );
    });

    it("MUT-01: skill edit 变更回执（含 replacements）渲染 ok", () => {
        assert.equal(
            ToolOutput.formatForLlm({
                action: "edit",
                domain: "global",
                name: "demo",
                path: "SKILL.md",
                version: 3,
                replacements: 2,
            }),
            "ok",
        );
    });

    it("MUT-01: agent create/update 保存回执渲染 ok", () => {
        assert.equal(
            ToolOutput.formatForLlm({
                action: "create",
                name: "translator",
                agentId: "agent-abc123",
            }),
            "ok",
        );
        assert.equal(
            ToolOutput.formatForLlm({
                action: "update",
                name: "translator",
                agentId: "agent-abc123",
            }),
            "ok",
        );
    });

    it("MUT-02: 带 content 的输出不撞变更回执守卫（load 走正文格式）", () => {
        const out = ToolOutput.formatForLlm({
            action: "write",
            domain: "project",
            name: "demo",
            path: "SKILL.md",
            version: 1,
            content: "# 正文",
        }) as string;
        assert.ok(!out.startsWith("ok"));
        assert.ok(out.includes("# 正文"));
    });

    it("LOAD-01: skill load 正文带行号、附属文件清单作尾注", () => {
        const out = ToolOutput.formatForLlm({
            action: "load",
            domain: "project",
            name: "demo",
            path: "SKILL.md",
            content: "# 技能标题\n\n第一段。",
            version: 1,
            files: ["references/x.md", "assets/tpl.txt"],
            truncated: false,
        }) as string;
        assert.match(out, /1\|# 技能标题/);
        assert.match(out, /3\|第一段。/);
        assert.ok(out.includes("附属文件（相对技能目录）：references/x.md、assets/tpl.txt"));
        assert.ok(!out.startsWith("{") || !out.includes("\\n"));
    });

    it("LOAD-02: skill load 截断时提示续读走通用 read 工具（skill read 已随工具缩减退役）", () => {
        const out = ToolOutput.formatForLlm({
            action: "load",
            domain: "project",
            name: "demo",
            path: "SKILL.md",
            content: "line1\nline2",
            version: 1,
            files: [],
            truncated: true,
        }) as string;
        assert.ok(out.includes("续读请用 read 工具按技能文件的完整绝对路径与 offset/limit 读取"));
    });

    it("LOAD-03: alreadyReferenced 短提示直接返回文本，不加行号", () => {
        const out = ToolOutput.formatForLlm({
            action: "load",
            domain: "project",
            name: "demo",
            path: "SKILL.md",
            content: "本请求提示词已注入该技能全文，无需重复加载。",
            version: 1,
            files: [],
            truncated: false,
            alreadyReferenced: true,
        }) as string;
        assert.equal(out, "本请求提示词已注入该技能全文，无需重复加载。");
    });

    it("FMT-READ-03: formats truncated read with line numbers and nextOffset hint", () => {
        const out = ToolOutput.formatForLlm({
            path: "/a.md",
            content: "line-1",
            version: 1,
            mtimeMs: 0,
            offset: 1,
            limit: 2000,
            totalLines: 5000,
            returnedLines: 2000,
            truncated: true,
            nextOffset: 2001,
        });
        assert.equal(out.startsWith("     1|line-1"), true);
        assert.ok(!out.includes('"path"'));
        assert.ok(out.includes("Continue with offset=2001"));
        assert.ok(out.includes("Output truncated."));
    });

    it("FMT-READ-01: non-truncated read uses line numbers, not JSON", () => {
        const out = ToolOutput.formatForLlm({
            path: "/a.md",
            content: "alpha\nbeta",
            version: 1,
            mtimeMs: 0,
            offset: 1,
            limit: 2000,
            totalLines: 2,
            returnedLines: 2,
            truncated: false,
        });
        assert.equal(out, "     1|alpha\n     2|beta");
        assert.ok(!out.includes("{"));
    });

    it("FMT-READ-02: offset=10 starts line numbers at 10", () => {
        const out = ToolOutput.formatForLlm({
            path: "/a.md",
            content: "line-ten\nline-eleven",
            version: 1,
            mtimeMs: 0,
            offset: 10,
            limit: 2000,
            totalLines: 20,
            returnedLines: 2,
            truncated: false,
        });
        assert.equal(out, "    10|line-ten\n    11|line-eleven");
    });

    it("FMT-GREP-01: grep matches as path:line:column per line", () => {
        const out = ToolOutput.formatForLlm({
            matches: [
                { path: "/src/a.ts", line: 3, column: 5, excerpt: "const x = 1;" },
                { path: "/src/b.ts", line: 10, column: 1, excerpt: "export {}" },
            ],
            total: 2,
            truncated: false,
        });
        assert.equal(
            out,
            "/src/a.ts:3:5: const x = 1;\n/src/b.ts:10:1: export {}",
        );
        assert.ok(!out.includes('"matches"'));
    });

    it("FMT-GREP-01: truncated grep uses line format plus hint", () => {
        const out = ToolOutput.formatForLlm({
            matches: [{ path: "/a.ts", line: 1, column: 1, excerpt: "foo" }],
            total: 50,
            truncated: true,
        });
        assert.equal(out.startsWith("/a.ts:1:1: foo"), true);
        assert.ok(out.includes("Output truncated (49 more omitted; total 50)."));
        assert.ok(!out.includes('"total"'));
    });

    it("FMT-GLOB-01: glob paths one per line", () => {
        const out = ToolOutput.formatForLlm({
            paths: ["/src/a.ts", "/src/b.ts"],
            total: 2,
            truncated: false,
        });
        assert.equal(out, "/src/a.ts\n/src/b.ts");
        assert.ok(!out.includes('"paths"'));
    });

    it("FMT-GLOB-01: truncated glob uses line format plus hint", () => {
        const out = ToolOutput.formatForLlm({
            paths: ["/a.ts"],
            total: 10,
            truncated: true,
        });
        assert.equal(out.startsWith("/a.ts"), true);
        assert.ok(out.includes("Output truncated (9 more omitted; total 10)."));
        assert.ok(!out.includes('"total"'));
    });

    it("FMT-REG-01: edit/write still return ok", () => {
        assert.equal(ToolOutput.formatForLlm({ version: 1 }), "ok");
        assert.equal(
            ToolOutput.formatForLlm({ version: 2, replacements: 2 }),
            "ok",
        );
        assert.equal(ToolOutput.formatForLlm({ ok: true }), "ok");
    });

    it("FMT-REG-02: fs ls tab format unchanged", () => {
        const out = ToolOutput.formatForLlm({
            entries: [{ path: "/a", kind: "file" }],
            total: 100,
            truncated: true,
            omitted: 99,
        });
        assert.ok(out.includes("/a\tfile"));
        assert.ok(out.includes("truncated"));
    });

    it("FMT-REG-03: chat_grep output stays JSON, not grep formatter", () => {
        const input = {
            matches: [
                {
                    messageId: "msg-1",
                    seq: 2,
                    role: "user",
                    line: 1,
                    column: 3,
                    excerpt: "hello",
                    hidden: false,
                },
            ],
            total: 1,
            truncated: false,
        };
        const out = ToolOutput.formatForLlm(input);
        assert.ok(out.includes('"messageId"'));
        assert.ok(out.includes('"seq"'));
        assert.ok(!out.includes("msg-1:1:3:"));
    });

    it("T10: formats fs ls truncated output", () => {
        const out = ToolOutput.formatForLlm({
            entries: [{ path: "/a", kind: "file" }],
            total: 100,
            truncated: true,
            omitted: 99,
        });
        assert.ok(out.includes("/a\tfile"));
        assert.ok(out.includes("truncated"));
    });

    it("FMT-LIST-01: skill list 条目（name/description）不再拼出 undefined", () => {
        const out = ToolOutput.formatForLlm({
            action: "list",
            entries: [
                { name: "助手派遣", description: "派发任务的通用规范", mode: "primary" },
                { name: "审查派单" },
            ],
            total: 2,
        });
        // 真机实锤回归锁：修复前这里是 "undefined\tundefined" 满屏
        assert.ok(!out.includes("undefined"), `actual: ${out}`);
        assert.ok(out.includes("助手派遣\t派发任务的通用规范"));
        // 无 description 的条目只显示名字，不带悬空制表符
        assert.ok(out.includes("\n审查派单"));
    });

    it("FMT-LIST-02: agent list 条目（name/description/mode）同款字段自适应", () => {
        const out = ToolOutput.formatForLlm({
            action: "list",
            entries: [{ name: "理性助手", description: "理性分析", mode: "primary" }],
            total: 1,
        });
        assert.ok(!out.includes("undefined"), `actual: ${out}`);
        assert.ok(out.includes("理性助手\t理性分析"));
    });

    it("FMT-LIST-03: fs ls 条目（path/kind）不受自适应影响", () => {
        const out = ToolOutput.formatForLlm({
            entries: [
                { path: "/创作规则.md", kind: "file" },
                { path: "/原著", kind: "directory" },
            ],
            total: 2,
        });
        assert.equal(out, "/创作规则.md\tfile\n/原著\tdirectory");
    });
});

describe("ToolOutput.formatErrorForLlm", () => {
    it("unwraps VfsError cause from ToolError", () => {
        const cause = new AppError("VFS_NOT_FOUND", {path: "/missing", detail: "Path not found: /missing"});
        const err = new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "Tool failed: read"});
        assert.equal(
            ToolOutput.formatErrorForLlm(err),
            "Error: [NOT_FOUND] Path not found: /missing",
        );
    });

    it("T-ERR-01: session scope maps physical path to logical", () => {
        const cause = new AppError("VFS_NOT_FOUND", {path: physicalPath, detail: `Path not found: ${physicalPath}`});
        const err = new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "Tool failed: read"});
        const content = ToolOutput.formatErrorForLlm(err);
        assert.ok(content.includes("[NOT_FOUND]"));
        assert.ok(content.includes("/missing.txt"));
        assert.ok(!content.includes("/projects/"));
        assert.ok(!content.includes("/sessions/"));
    });

    it("T-ERR-02: REPLACE_NOT_FOUND includes category and LCS diagnostics", () => {
        // oldString 12 字符；文件里 "same" 出现 2 次 ⇒ lcsLength=4、lcsOccurrences=2。
        const cause = ReplaceNotFoundError.build(physicalPath, "aa same bb same cc", "sameXXXXXXXX");
        const content = ToolOutput.formatErrorForLlm(
            new AppError("TOOL_FAILED", {toolName: "edit", cause, detail: "Tool failed: edit"}),
        );
        assert.ok(content.includes("[REPLACE_NOT_FOUND]"));
        assert.ok(content.includes("length=4"));
        assert.ok(content.includes("2 times"));
    });

    it("T-ERR-03: NOT_FOUND category", () => {
        const cause = new AppError("VFS_NOT_FOUND", {path: physicalPath, detail: `Path not found: ${physicalPath}`});
        const content = ToolOutput.formatErrorForLlm(
            new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "x"}),
        );
        assert.ok(content.includes("[NOT_FOUND]"));
    });

    it("T-ERR-04: REPLACE_NOT_FOUND includes LCS snippet", () => {
        const cause = ReplaceNotFoundError.build(physicalPath, "prefix function hello() suffix", "function hello()tail");
        const content = ToolOutput.formatErrorForLlm(
            new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "x"}),
        );
        assert.ok(content.includes("[REPLACE_NOT_FOUND]"));
        assert.ok(content.includes("function hello()"));
        assert.ok(content.includes("occurrences=1"));
    });

    it("T-ERR-05: short LCS suggests re-read", () => {
        const cause = ReplaceNotFoundError.build(physicalPath, "xx ab yy", "abZZZZZZ");
        const content = ToolOutput.formatErrorForLlm(
            new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "x"}),
        );
        assert.ok(content.includes("Almost no matching text"));
    });

    it("T-ERR-06: REPLACE_NOT_FOUND 携带预览（JSON 转义）诊断", () => {
        // 模拟 bug 3：oldString 里是字面 entity，文件里是真正的中文引号。
        // 预览并列就能看出 `&ldquo;` vs `“` 的区别，且 LLM 可直接照抄修正。
        // 预览值是本用例的断言对象，无法由 LCS 计算复现，直接按生产形态构造 AppError。
        const cause = new AppError("VFS_REPLACE_NOT_FOUND", {path: physicalPath, oldStringLength: 20, longestCommonSubstring: "你好世界测试", lcsLength: 6, lcsOccurrences: 1, oldStringPreview: '&ldquo;你好', fileHintPreview: '“你好', detail: `Replace string not found in ${physicalPath}`});
        const content = ToolOutput.formatErrorForLlm(
            new AppError("TOOL_FAILED", {toolName: "read", cause, detail: "x"}),
        );
        assert.ok(content.includes("Preview (first 100 chars, JSON-escaped)"));
        assert.ok(content.includes('oldString: "&ldquo;你好"'));
        assert.ok(content.includes('fileHint:  "“你好"'));
        // 提示文案里要点名 &ldquo; 这个典型 entity。
        assert.ok(content.includes("&ldquo;"));
        // 提示语含不可见空白的显形指引（\n / \t 字面量）。
        assert.ok(content.includes("\\n / \\t"));
    });

    it("summarizes INVALID_ARGUMENT zod issues", () => {
        const err = new AppError("TOOL_INVALID_ARGUMENT", {toolName: "write", issues: [{ code: "custom", path: ["path"], message: "Required" }], detail: "Invalid input for tool: write"});
        assert.equal(ToolOutput.formatErrorForLlm(err), "Error: Required");
    });

    it("falls back to ToolError message without cause", () => {
        const err = new AppError("TOOL_NOT_FOUND", {toolName: "missing", detail: "Tool not registered: missing"});
        assert.equal(
            ToolOutput.formatErrorForLlm(err),
            "Error: Tool not registered: missing",
        );
    });
});

describe("ToolOutput.formatContentForDisplay", () => {
    it("prettifies legacy JSON version payloads", () => {
        assert.equal(ToolOutput.formatContentForDisplay('{\n  "version": 1\n}'), "ok");
    });

    it("preserves error strings", () => {
        assert.equal(
            ToolOutput.formatContentForDisplay("Error: not found"),
            "Error: not found",
        );
    });
});

describe("curl 输出形状回归", () => {
    it("T-CT10: curl 输出经专属 formatter，不误撞 read/grep/glob/fs 形状", () => {
        const curlOut = {
            url: "https://example.com/page",
            finalUrl: "https://example.com/page",
            method: "GET",
            status: 200,
            contentType: "text/html",
            body: "<html></html>",
            truncated: false,
            originalBytes: 13,
        };
        assert.equal(ToolOutput.isCurl(curlOut), true);

        const out = ToolOutput.formatForLlm(curlOut);
        // 可读文本而非 JSON 串：不以 { 开头、无 JSON 键名、含 curl 请求行/Status 头。
        assert.ok(!out.trimStart().startsWith("{"));
        assert.ok(!out.includes('"contentType"'));
        assert.equal(
            out,
            "curl GET https://example.com/page\nStatus: 200 · text/html\n\n<html></html>",
        );
    });
});
