import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  FileTools  } from "../../src/internal/domain/manager/tool/vfs/vfs-tools.manager.js";
import {  MUTATING_FILE_TOOL_NAMES  } from "../../src/internal/domain/model/tool/file-tool-names.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import type { VfsService } from "../../src/api/service/vfs/port/vfs.port.js";
import {  Result  } from "../../src/api/common/errors/result.js";

import {  TOOL_OUTPUT_MAX_BYTES, TOOL_OUTPUT_MAX_LINES, TOOL_OUTPUT_MAX_MATCHES  } from "../../src/internal/domain/model/tool/tool-output-limits.js";
import { ToolResultFormatter } from "../../src/internal/domain/component/tool/tool-result.formatter.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

function toolCtx(
    vfs: VfsService,
    projectId: string,
    sessionId: string,
): BuiltinToolContext {
    return {
        vfs: vfs as unknown as BuiltinToolContext["vfs"],
        projectId,
        sessionId,
    };
}

describe("Builtin file tools V2 (unit)", () => {
    it("legacy replace tool name is NOT_FOUND", async () => {
        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        await rejectsErr(
            () => runner.call("replace", { path: "/t.txt", oldString: "a", newString: "b" }, {} as BuiltinToolContext),
            (e: unknown) => AppErrorOps.is(e, "TOOL_NOT_FOUND"),
        );
    });

    it("registers exactly 11 builtin tools (incl. mcp placeholder) via BuiltinTools.register", () => {
        const registry = mountToolRegistry();
        BuiltinTools.ensure();
        assert.equal(registry.list().length, 11);
        assert.ok(registry.list().includes("task"));
        assert.ok(registry.list().includes("skill"));
        assert.ok(registry.list().includes("curl"));
        assert.ok(!registry.list().includes("agent"), "agent 工具已随定义文件化退役（变更点 32）");
    });

    it("mutating tool names include write/edit/fs only", () => {
        assert.deepEqual([...MUTATING_FILE_TOOL_NAMES].sort(), [
            "edit",
            "fs",
            "write",
        ]);
        assert.equal(MUTATING_FILE_TOOL_NAMES.has("read"), false);
        assert.equal(MUTATING_FILE_TOOL_NAMES.has("glob"), false);
        assert.equal(MUTATING_FILE_TOOL_NAMES.has("grep"), false);
        assert.equal(MUTATING_FILE_TOOL_NAMES.has("fs"), true);
    });

    it("write 绝对路径统一写入与 file_cache（Step 3 起相对路径不再有宽容入口）", async () => {
        const writes: Array<{ path: string; content: string }> = [];
        const kkvSets: Array<{ key: string; value: string }> = [];
        const vfs = {
            write: async (path: string, content: string) => {
                writes.push({ path, content });
                return Result.ok(undefined);
            },
        } as unknown as VfsService;
        const fileCache = {
            set: async (_sid: string, key: string, value: string) => {
                kkvSets.push({ key, value });
                return Result.ok(undefined);
            },
        } as unknown as BuiltinToolContext["fileCache"];
        const ctx: BuiltinToolContext = {
            ...toolCtx(vfs, "p", "s"),
            fileCache,
        };
        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();

        // 相对路径不再有宽容入口：run 内 Path.normalize 失败，经 ToolRunner 收 TOOL_FAILED
        //（messageKey 保留 VFS_INVALID_PATH，模型可见「path must start with /」）。
        const rejected = await runner.call("write", { path: "drafts/a.md", content: "hi" }, ctx);
        assert.ok(
            !rejected.ok &&
            rejected.error.key === "TOOL_FAILED" &&
            (rejected.error.messageKey as string) === "VFS_INVALID_PATH" &&
            AppErrorOps.is(rejected.error.cause, "VFS_INVALID_PATH"),
        );
        const result = unwrap(await runner.call("write",
            { path: "/drafts/a.md", content: "hi" },
            ctx,
        ));
        // write 回执不带 version（每次写入记一版已退役）
        assert.deepEqual(result, {});
        // vfs.write 收到规范化后的绝对路径
        assert.equal(writes[0].path, "/drafts/a.md");
        // file_cache key 用同一规范路径，不再抛 INVALID_PATH
        assert.equal(kkvSets[0].key, "full:/drafts/a.md");
    });

});

novelMasterTestFixture();

describe("Builtin file tools V2 (integration)", () => {
    it("write/edit/read flow via revision-aware vfs", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const written = unwrap(await runner.call("write",
            { path: "/t.txt", content: "hello world" },
            baseCtx,
        ));

        const edited = unwrap(await runner.call<{ version: number; replacements: number }>("edit",
            { path: "/t.txt", oldString: "world", newString: "there" },
            baseCtx,
        ));
        assert.equal(edited.replacements, 1);

        const read = unwrap(await runner.call<{ content: string; version: number }>("read",
            { path: "/t.txt" },
            baseCtx,
        ));
        assert.equal(read.content, "hello there");
        // 版本号已随「每次写入 / 编辑记一版」退役：write 回执为空对象，edit 回执只带 replacements。
        assert.deepEqual(written, {});
        assert.deepEqual(edited, { replacements: 1 });
    });

    it("edit 删除片段：newString 传空串与省略该字段都删除 oldString", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);
        const read = async () => unwrap(await runner.call<{ content: string }>("read", { path: "/t.txt" }, baseCtx)).content;

        unwrap(await runner.call("write", { path: "/t.txt", content: "alpha beta gamma" }, baseCtx));

        const emptied = unwrap(await runner.call<{ replacements: number }>("edit", { path: "/t.txt", oldString: "beta", newString: "" }, baseCtx));
        assert.equal(emptied.replacements, 1);
        assert.equal(await read(), "alpha  gamma");

        const omitted = unwrap(await runner.call<{ replacements: number }>("edit", { path: "/t.txt", oldString: " gamma" }, baseCtx));
        assert.equal(omitted.replacements, 1);
        assert.equal(await read(), "alpha ");
    });

    it("write without options overwrites an existing file", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("write", { path: "/t.txt", content: "v1" }, baseCtx));
        unwrap(await runner.call("write", { path: "/t.txt", content: "v2" }, baseCtx));
        const read = unwrap(await runner.call<{ content: string }>("read",
            { path: "/t.txt" },
            baseCtx,
        ));
        assert.equal(read.content, "v2");
    });

    it("vfs.write 不再暴露版本参数：传入 options 被忽略，重复写 last-write-wins", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("write", { path: "/t.txt", content: "v1" }, baseCtx));
        // 旧调用方（或 LLM 顺手）多传的 options 字段被 schema 剥离，不报错、不启校验。
        const second = unwrap(await runner.call("write",
            {
                path: "/t.txt",
                content: "v2",
                options: { expectedVersion: 1, versionCheck: true },
            } as never,
            baseCtx,
        ));

        const third = unwrap(await runner.call("write",
            { path: "/t.txt", content: "stale" },
            baseCtx,
        ));
        // 版本号已随「每次写入 / 编辑记一版」退役；多传的 options 被忽略，last-write-wins。
        assert.deepEqual(second, {});
        assert.deepEqual(third, {});
        assert.equal((unwrap(await vfs.read("/t.txt"))).content, "stale");
    });

    it("fs ls/glob/grep flow", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write(`${root}/docs/a.md`, "# A"));
        unwrap(await vfs.write(`${root}/docs/b.txt`, "plain"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const listed = unwrap(await runner.call<{
            entries: Array<{ path: string; kind: string }>;
            total: number;
            truncated: boolean;
        }>("fs", { action: "ls", path: `${root}/docs` }, baseCtx));
        const paths = listed.entries.map((e) => e.path).sort();
        assert.deepEqual(paths, [`${root}/docs/a.md`, `${root}/docs/b.txt`].sort());

        const md = unwrap(await runner.call<{ paths: string[] }>("glob",
            { pattern: "**/*.md", options: { cwd: root } },
            baseCtx,
        ));
        assert.deepEqual(md.paths, [`${root}/docs/a.md`]);

        const hits = unwrap(await runner.call<{ matches: any[] }>("grep",
            { pattern: "#", options: { pathPrefix: root } },
            baseCtx,
        ));
        assert.equal(hits.matches.length, 1);
        assert.equal(hits.matches[0]!.path, `${root}/docs/a.md`);
    });

    it("fs mkdir creates directory visible in ls", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "mkdir", path: "/agent-dir" }, baseCtx));
        const listed = unwrap(await runner.call<{
            entries: Array<{ path: string; kind: string }>;
        }>("fs", { action: "ls", path: "/" }, baseCtx));
        assert.ok(
            listed.entries.some((e) => e.path === "/agent-dir" && e.kind === "directory"),
        );
    });

    it("fs rm without -r recursively deletes non-empty directory", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.mkdir("/dir"));
        unwrap(await vfs.write("/dir/a.txt", "gone"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "rm", path: "/dir" }, baseCtx));
        await rejectsErr(
            () => vfs.read("/dir/a.txt"),
                (e: unknown) => AppErrorOps.is(e, "VFS_NOT_FOUND"),
            );
    });

    it("fs rm -r removes directory tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.mkdir("/dir"));
        unwrap(await vfs.write("/dir/a.txt", "gone"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "rm", path: "/dir", recursive: true }, baseCtx));
        await rejectsErr(
            () => vfs.read("/dir/a.txt"),
                (e: unknown) => AppErrorOps.is(e, "VFS_NOT_FOUND"),
            );
    });

    it("fs mv migrates file content", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write("/old.md", "body"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "mv", from: "/old.md", to: "/new.md" }, baseCtx));
        assert.equal((unwrap(await vfs.read("/new.md"))).content, "body");
        await rejectsErr(
            () => vfs.read("/old.md"),
                (e: unknown) => AppErrorOps.is(e, "VFS_NOT_FOUND"),
            );
    });

    it("fs cp duplicates file and keeps source", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write("/src/x.md", "x"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "cp", from: "/src/x.md", to: "/dst/x.md" }, baseCtx));
        assert.equal((unwrap(await vfs.read("/src/x.md"))).content, "x");
        assert.equal((unwrap(await vfs.read("/dst/x.md"))).content, "x");
    });

    it("fs cp -r duplicates directory tree", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        // 统一路径模型下共享一棵库级树，目录行全局唯一——本用例脚手架用会话子树坐标
        unwrap(await vfs.mkdir(`${root}/src`));
        unwrap(await vfs.write(`${root}/src/x.md`, "x"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "cp", from: `${root}/src`, to: `${root}/dst`, recursive: true }, baseCtx));
        assert.equal((unwrap(await vfs.read(`${root}/src/x.md`))).content, "x");
        assert.equal((unwrap(await vfs.read(`${root}/dst/x.md`))).content, "x");
    });

    it("T4: read 5000 lines defaults to 2000 with truncated and nextOffset", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const content = Array.from({ length: 5000 }, (_, i) => `line-${i + 1}`).join("\n");
        unwrap(await vfs.write("/big.txt", content));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{
            truncated: boolean;
            returnedLines: number;
            nextOffset?: number;
            totalLines: number;
        }>("read", { path: "/big.txt" }, baseCtx));

        assert.equal(read.totalLines, 5000);
        assert.equal(read.returnedLines, TOOL_OUTPUT_MAX_LINES);
        assert.equal(read.truncated, true);
        assert.equal(read.nextOffset, TOOL_OUTPUT_MAX_LINES + 1);
    });

    it("fs rm removes a file", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write("/a.txt", "gone"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        unwrap(await runner.call("fs", { action: "rm", path: "/a.txt" }, baseCtx));
        await rejectsErr(
            () => runner.call("read", { path: "/a.txt" }, baseCtx),
            (e: unknown) => AppErrorOps.is(e, "TOOL_FAILED"),
        );
    });

    it("T5: read offset out of bounds returns error", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write("/small.txt", "one\n two"));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        await rejectsErr(
            () => runner.call("read", { path: "/small.txt", offset: 100 }, baseCtx),
            (e: unknown) => AppErrorOps.is(e, "TOOL_INVALID_ARGUMENT"),
        );
    });

    it("T5: read 中等单行（3000 字符 < 50KB）完整返回，不再按 2000 字符截行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await vfs.write("/long.txt", "a".repeat(3000)));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{ content: string; truncated: boolean }>("read",
            { path: "/long.txt" },
            baseCtx,
        ));
        // 旧行为（truncateLine 2000 字符 + 后缀）已废：3000 字符单行在 50KB
        // 预算内完整返回，无截断标记。
        assert.equal(read.content, "a".repeat(3000));
        assert.equal(read.truncated, false);
        assert.ok(!read.content.includes("line truncated"));
    });

    it("T-R1: read 单行 300KB 文件返回 50KB 预算内前缀（不再是 2000 字符），末行截断不可续读", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        // 单行 300KB：旧行为（truncateLine 2000 字符）只回 2000 字符，
        // 新行为按 50KB 单一预算尽量填满、末行截到预算点。
        unwrap(await vfs.write("/long-oneline.txt", "a".repeat(300 * 1024)));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{
            content: string;
            truncated: boolean;
            lastLineTruncated?: boolean;
            nextOffset?: number;
            returnedLines: number;
            totalLines: number;
        }>("read", { path: "/long-oneline.txt" }, baseCtx));

        assert.equal(read.totalLines, 1);
        assert.equal(read.returnedLines, 1);
        // 预算内前缀：远超旧行为的 2000 字符（'a' 1 字节/字符，51200 字符
        // 即 50KB 预算填满），且 ≤ 50KB（UTF-8 字节口径）。
        assert.ok(read.content.length > 50_000, `前缀应尽量填满预算: ${read.content.length}`);
        assert.ok(
            new TextEncoder().encode(read.content).byteLength <= TOOL_OUTPUT_MAX_BYTES
        );
        assert.ok(read.content.startsWith("aaaa"));
        assert.equal(read.truncated, true);
        assert.equal(read.lastLineTruncated, true);
        // 被截行是文件末行：跳过后无剩余内容，不给 nextOffset（避免续读超界）。
        assert.equal(read.nextOffset, undefined);
        // formatter 提示注明末行截断、尾部不可续读。
        const formatted = ToolResultFormatter.forLlm({ type: "tool_result", toolUseId: "tu-read", tool: "read", result: Result.ok(read) });
        assert.match(formatted, /tail is not resumable/);
    });

    it("T-R1: 多行超预算文件跨行填满预算，nextOffset 跳过被截的末行", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        // 9 行 × 10KB('b') + 1 行 100KB('c') + 1 行 'd'。每行 10240B：
        // 行 1-4 累计 40963B，行 5（40963+1+10240=51204）超 51200 预算 →
        // 截断为 10236B 前缀（仍以 'b' 开头）。
        const lines: string[] = [];
        for (let i = 0; i < 9; i++) lines.push("b".repeat(10 * 1024));
        lines.push("c".repeat(100 * 1024));
        lines.push("d-line");
        unwrap(await vfs.write("/multi-big.txt", lines.join("\n")));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{
            content: string;
            truncated: boolean;
            lastLineTruncated?: boolean;
            nextOffset?: number;
            returnedLines: number;
            totalLines: number;
        }>("read", { path: "/multi-big.txt" }, baseCtx));

        assert.equal(read.totalLines, 11);
        assert.equal(read.truncated, true);
        assert.equal(read.lastLineTruncated, true);
        // 4 行完整 10KB + 第 5 行截断前缀（仍以 'b' 开头，末尾无换行）。
        assert.equal(read.returnedLines, 5);
        assert.ok(read.content.endsWith("b"));
        assert.ok(
            new TextEncoder().encode(read.content).byteLength <= TOOL_OUTPUT_MAX_BYTES
        );
        // nextOffset 跳过被截的末行（offset + returnedLines = 6，从第 6 行续读，
        // 不是同一行——重读被截行会因预算不变再次截断，死循环）。
        assert.equal(read.nextOffset, 6);
        // 续读一：第 6-9 行完整 + 第 10 行('c' 100KB 单行)截断前缀。
        const next = unwrap(await runner.call<{ content: string; nextOffset?: number }>("read",
            { path: "/multi-big.txt", offset: 6 },
            baseCtx,
        ));
        assert.ok(next.content.startsWith("bbbb"));
        assert.ok(next.content.endsWith("c"));
        // 续读二：跳过被截的 'c' 行，从第 11 行 'd' 起（预算重置可整行读出）。
        const final = unwrap(await runner.call<{ content: string }>("read",
            { path: "/multi-big.txt", offset: 11 },
            baseCtx,
        ));
        assert.equal(final.content, "d-line");
    });

    it("T-R1: 多行正常文件（<50KB，行 ≤2000 字符）输出与旧行为一致（快照对照）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const content = Array.from({ length: 100 }, (_, i) => `第${i + 1}行内容`.padEnd(20, "字")).join("\n");
        unwrap(await vfs.write("/normal.txt", content));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{
            content: string;
            truncated: boolean;
            returnedLines: number;
            totalLines: number;
            lastLineTruncated?: boolean;
        }>("read", { path: "/normal.txt" }, baseCtx));

        // 全量返回：content 与原文一致、无任何截断标记（与旧行为快照一致）。
        assert.equal(read.content, content);
        assert.equal(read.truncated, false);
        assert.equal(read.lastLineTruncated, undefined);
        assert.equal(read.returnedLines, 100);
        assert.equal(read.totalLines, 100);
    });

    it("T-R2: 普通文件不变——5000 行大文件仍按行数帽分页（旧行为快照）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const content = Array.from({ length: 5000 }, (_, i) => `line-${i + 1}`).join("\n");
        unwrap(await vfs.write("/big-t-r2.txt", content));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const read = unwrap(await runner.call<{
            truncated: boolean;
            returnedLines: number;
            nextOffset?: number;
            lastLineTruncated?: boolean;
        }>("read", { path: "/big-t-r2.txt" }, baseCtx));

        assert.equal(read.returnedLines, TOOL_OUTPUT_MAX_LINES);
        assert.equal(read.truncated, true);
        assert.equal(read.nextOffset, TOOL_OUTPUT_MAX_LINES + 1);
        // 行数帽路径不产生末行截断标记。
        assert.equal(read.lastLineTruncated, undefined);
    });

    it("T6: grep and glob truncate beyond 100 matches", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        for (let i = 0; i < 120; i++) {
            unwrap(await vfs.write(`/m-${i}.txt`, "needle here"));
        }

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        const grep = unwrap(await runner.call<{ total: number; truncated: boolean; matches: unknown[] }>("grep",
            { pattern: "needle" },
            baseCtx,
        ));
        assert.equal(grep.total, 120);
        assert.equal(grep.truncated, true);
        assert.equal(grep.matches.length, TOOL_OUTPUT_MAX_MATCHES);

        const glob = unwrap(await runner.call<{ total: number; truncated: boolean; paths: string[] }>("glob",
            { pattern: "**/m-*.txt" },
            baseCtx,
        ));
        assert.equal(glob.total, 120);
        assert.equal(glob.truncated, true);
        assert.equal(glob.paths.length, TOOL_OUTPUT_MAX_MATCHES);
    });

    it("T-G3: 超 50KB 响应经 curl 落盘真实 VFS：workplace/tmp 首建目录 + file_cache + read 分页读回全文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const vfs = ctx.sessionVfs(project.id, session.id);
        const sessionKkv = testSessionKkv(ctx.conn);

        // 行长 1023B：页 1 的 50 行 + 分隔符恰好耗尽 50KB 预算
        //（50×1023+50=51200，末行 remaining=0 整行丢弃而非部分截断），
        // 续读 nextOffset 指回被丢弃行、预算重置整行读出——分页拼回全文
        // 无丢失，不碰「被截行尾部不可续读」路径。
        const line = "x".repeat(1023);
        const body = Array.from({ length: 62 }, () => line).join("\n");
        // 62×1023+61 = 63487B > 50KB，触发 curl 落盘保险丝。
        const fetchFn = (async () =>
            new Response(body, {
                status: 200,
                headers: { "content-type": "text/html" },
            })) as typeof globalThis.fetch;

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx: BuiltinToolContext = {
            ...toolCtx(vfs, project.id, session.id),
            // 写切片是 (sessionId, key, value) 三参形态：传 file_cache 仓储行，断言仍走
            // sessionKkv 端口直查同一张表。
            fileCache: getInternalRow("fileCacheRepository"),
            fetchFn,
        };

        const out = unwrap(await runner.call("curl",
            { url: "https://example.com/big" },
            baseCtx,
        ));
        const rec = out as {
            body: string;
            truncated: boolean;
            originalBytes: number;
            savedPath?: string;
        };
        // 落盘形态：body 置空占位、savedPath 指向会话 workplace/tmp 下真实 VFS 文件。
        assert.equal(rec.truncated, true);
        assert.equal(rec.body, "");
        assert.equal(rec.originalBytes, 63487);
        assert.ok(
            rec.savedPath != null &&
                new RegExp(`^${root.replaceAll("/", "\\/")}\\/tmp\\/curl-\\d{8}-[0-9a-f]{4}\\.html$`).test(rec.savedPath),
            `savedPath 形状不对: ${rec.savedPath}`
        );

        // 落盘前折行：1023 字符的原行按 300 硬切成 4 行（末行 123），全文 62×4 = 248 行。
        const expected = Array.from({ length: 62 }, () => ["x".repeat(300), "x".repeat(300), "x".repeat(300), "x".repeat(123)]).flat().join("\n");
        const saved = unwrap(await vfs.read(rec.savedPath!));
        assert.equal(saved.content, expected);

        // 配套动作一：file_cache upsert（同会话后续 read 免重读盘）。
        assert.ok(
            unwrap(await sessionKkv.get(session.id, "file_cache", `full:${rec.savedPath}`)) != null
        );
        // workplace/tmp 目录由落盘链首建。
        assert.ok(unwrap(await vfs.ls(root)).some((e) => e.path === `${root}/tmp` && e.kind === "directory"));

        // read 工具分页读回：每页 150 行（300 字符/行远在 50KB 预算内），两页拼回全文，
        // 不触发「被截行尾部不可续读」路径。
        const page1 = unwrap(await runner.call<{
            content: string;
            truncated: boolean;
            lastLineTruncated?: boolean;
            nextOffset?: number;
        }>("read", { path: rec.savedPath!, limit: 150 }, baseCtx));
        assert.equal(page1.truncated, true);
        assert.equal(page1.lastLineTruncated, undefined);
        assert.equal(page1.nextOffset, 151);
        const page2 = unwrap(await runner.call<{ content: string; truncated: boolean }>("read",
            { path: rec.savedPath!, offset: 151, limit: 150 },
            baseCtx,
        ));
        assert.equal(page2.truncated, false);
        assert.equal(`${page1.content}\n${page2.content}`, expected);
    });

    it("wraps VfsError as FAILED and preserves cause", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const baseCtx = toolCtx(vfs, project.id, session.id);

        await rejectsErr(
            () => runner.call("read", { path: "/missing.txt" }, baseCtx),
            (e: unknown) => {
                assert.ok(AppErrorOps.is(e) && e.key.startsWith("TOOL_"));
                assert.equal(e.key, "TOOL_FAILED");
                assert.equal(e.details?.toolName, "read");
                // cause 是真实 VFS 服务抛出的 VfsError（harness 装配行走包出口 = dist 血缘），
                // 与 src 侧 AppErrorOps.is 的 instanceof 跨血缘会假阴性——这里只断言错误键。
                assert.ok(e.cause instanceof Error);
                assert.equal((e.cause as { key?: string }).key, "VFS_NOT_FOUND");
                return true;
            },
        );
    });

});

describe("T-CS02-03: edit 工具 schema 拒绝空串 oldString", () => {
    const editTool = FileTools.create().find((t) => t.name === "edit");
    const schema = editTool?.inputSchema as
        | { safeParse: (v: unknown) => { success: boolean } }
        | undefined;

    it("oldString 为空串 → zod 校验失败（不再把空串透给纯函数层）", () => {
        assert.ok(schema, "edit 工具应暴露 inputSchema");
        assert.equal(
            schema.safeParse({ path: "/a.md", oldString: "", newString: "x" }).success,
            false,
            "空串 oldString 必须被 schema 拦下",
        );
        assert.equal(
            schema.safeParse({ path: "/a.md", oldString: "a", newString: "x" }).success,
            true,
            "非空 oldString 不得被误伤",
        );
    });
});
