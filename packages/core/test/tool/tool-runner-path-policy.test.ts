import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  z  } from "zod";
import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  ToolPathPolicy  } from "../../src/internal/domain/component/tool/tool-path-policy.js";
import {  Path  } from "../../src/api/common/path.js";

/**
 * A-14 / T-SC9：agent 试图写 allowedPaths 之外的路径，必须被 ToolRunner 拒掉。
 *
 * @module test/tool/tool-runner-path-policy.test
 */

describe("A-14 tool path policy", () => {
    describe("Path.hasPrefix / isPathAllowed", () => {
        it("空前缀与根前缀恒为通过", () => {
            assert.equal(Path.hasPrefix("any/path", ""), true);
            assert.equal(Path.hasPrefix("any/path", "/"), true);
            assert.equal(Path.hasPrefix("any/path", "\\"), true);
        });

        it("精确匹配与子路径匹配", () => {
            assert.equal(Path.hasPrefix("src/a.ts", "src"), true);
            assert.equal(Path.hasPrefix("src/a.ts", "src/"), true);
            assert.equal(Path.hasPrefix("src", "src"), true);
            // 不能只看字符串前缀，得是路径层级前缀，避免 src-foo 被放行
            assert.equal(Path.hasPrefix("src-foo/a.ts", "src"), false);
            assert.equal(Path.hasPrefix("source/a.ts", "src"), false);
        });

        it("Windows 风格反斜杠分隔符同样识别", () => {
            assert.equal(Path.hasPrefix("src\\a.ts", "src"), true);
            assert.equal(Path.hasPrefix("src\\a.ts", "src\\"), true);
        });

        it("allowedPaths undefined 表示不限制", () => {
            assert.equal(ToolPathPolicy.isPathAllowed("/etc/passwd"), true);
            assert.equal(ToolPathPolicy.isPathAllowed("/etc/passwd", undefined), true);
        });

        it("allowedPaths 非空时落在任一前缀下放行（统一路径模型：全绝对路径）", () => {
            assert.equal(ToolPathPolicy.isPathAllowed("/src/a.ts", ["/docs", "/src"]), true);
            assert.equal(ToolPathPolicy.isPathAllowed("/docs/notes.md", ["/docs", "/src"]), true);
            assert.equal(ToolPathPolicy.isPathAllowed("/secrets/key.txt", ["/docs", "/src"]), false);
        });
    });

    describe("extractInputPaths", () => {
        it("抽取约定字段 path / from / to，跳过空串与非字符串；filePath 幽灵字段不再抽取", () => {
            assert.deepEqual(
                ToolPathPolicy.extractInputPaths({
                    path: "a/b.ts",
                    filePath: "c/d.ts",
                    from: "x",
                    to: "y",
                    pattern: "*.ts", // 非约定字段，不抽
                    ignored: "",
                    ignored2: 42,
                }),
                ["a/b.ts", "x", "y"],
            );
        });

        it("抽取 glob 的 options.cwd 与 grep 的 options.pathPrefix（嵌套路径字段）", () => {
            assert.deepEqual(
                ToolPathPolicy.extractInputPaths({ pattern: "**/*.md", options: { cwd: "/workplace" } }),
                ["/workplace"],
            );
            assert.deepEqual(
                ToolPathPolicy.extractInputPaths({ pattern: "x", options: { pathPrefix: "/meta", pathGlob: "**/*.ts" } }),
                ["/meta"],
            );
            // options 缺失 / 非对象时不炸
            assert.deepEqual(ToolPathPolicy.extractInputPaths({ pattern: "x" }), []);
            assert.deepEqual(ToolPathPolicy.extractInputPaths({ pattern: "x", options: "bad" }), []);
        });

        it("fileAttachment 数组逐元素展开参与校验（task 附件面不得成唯一旁路）", () => {
            assert.deepEqual(
                ToolPathPolicy.extractInputPaths({
                    description: "d",
                    prompt: "p",
                    subagentName: "general",
                    fileAttachment: ["notes/a.md", "", "设定/b.md"],
                }),
                ["notes/a.md", "设定/b.md"],
            );
            // 非数组 / 非字符串元素跳过，不炸
            assert.deepEqual(ToolPathPolicy.extractInputPaths({ fileAttachment: "notes/a.md" }), []);
            assert.deepEqual(ToolPathPolicy.extractInputPaths({ fileAttachment: [1, null, "ok.md"] }), [
                "ok.md",
            ]);
            assert.deepEqual(ToolPathPolicy.extractInputPaths({ fileAttachment: undefined }), []);
        });

        it("非对象 input 返回空数组", () => {
            assert.deepEqual(ToolPathPolicy.extractInputPaths(null), []);
            assert.deepEqual(ToolPathPolicy.extractInputPaths(undefined), []);
            assert.deepEqual(ToolPathPolicy.extractInputPaths("not an object"), []);
        });
    });

    describe("readAllowedPaths", () => {
        it("鸭子读 ctx.allowedPaths；缺失或非数组时返回 undefined", () => {
            assert.deepEqual(ToolPathPolicy.readAllowedPaths({}), undefined);
            assert.deepEqual(ToolPathPolicy.readAllowedPaths({ allowedPaths: undefined }), undefined);
            assert.deepEqual(
                ToolPathPolicy.readAllowedPaths({ allowedPaths: ["src"] }),
                ["src"],
            );
            assert.deepEqual(
                ToolPathPolicy.readAllowedPaths({ allowedPaths: "not-array" }),
                undefined,
            );
            assert.deepEqual(ToolPathPolicy.readAllowedPaths(null), undefined);
            assert.deepEqual(ToolPathPolicy.readAllowedPaths("str"), undefined);
        });
    });

    describe("findDisallowedPath", () => {
        it("全部放行返回 null；任一越界返回第一条越界路径", () => {
            assert.equal(
                ToolPathPolicy.findDisallowedPath(["/src/a.ts", "/src/b.ts"], ["/src"]),
                null,
            );
            assert.equal(
                ToolPathPolicy.findDisallowedPath(["/src/a.ts", "/secret/k.txt"], ["/src"]),
                "/secret/k.txt",
            );
        });

        it("allowedPaths undefined 时一律返回 null", () => {
            assert.equal(ToolPathPolicy.findDisallowedPath(["/etc/shadow"], undefined), null);
        });

        it("Step 8：前缀比对前 normalize 消解 ..——中途逃逸被拒、段边界伪前缀仍拒", () => {
            // /src/../../secrets 经 normalize 落在 /src 之外，必须拒
            assert.equal(ToolPathPolicy.isPathAllowed("/src/../../secrets/k.txt", ["/src"]), false);
            // 范围内的 .. 折返（/src/a/../b.ts → /src/b.ts）放行
            assert.equal(ToolPathPolicy.isPathAllowed("/src/a/../b.ts", ["/src"]), true);
            // 非绝对路径（normalize 失败）在启用 allowedPaths 时保守拒绝
            assert.equal(ToolPathPolicy.isPathAllowed("relative/path.txt", ["/src"]), false);
        });
    });

    describe("isMutationPathAllowed（祖先目录突变闸，独立复审 2026-12-05）", () => {
        it("自身命中放行（含前缀根自身）；祖先链不再放行突变路径", () => {
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/src/a.ts", ["/src"]), true);
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/src", ["/src"]), true);
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/src/a/../b.ts", ["/src"]), true);
            // 段边界伪前缀照旧拒
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/src-deep/x", ["/src"]), false);
            // 祖先链放行只服务读导航：读放行 / 但突变拒；越出前缀根的祖先同样拒
            assert.equal(ToolPathPolicy.isPathAllowed("/", ["/src"]), true);
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/", ["/src"]), false);
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/src", ["/src/deep"]), false);
            assert.equal(ToolPathPolicy.isMutationPathAllowed("/anything", undefined), true);
        });

        it("check：write/edit 形态（无 action）的 path 按严格口径；fs ls 的 path 仍宽口径", () => {
            assert.equal(ToolPathPolicy.check({ path: "/src/x.md", content: "" }, { allowedPaths: ["/src"] }), null);
            // /src 是 /src/deep 的祖先：ls 导航放行、rm 突变拒——同一字段双口径
            assert.equal(ToolPathPolicy.check({ action: "ls", path: "/src" }, { allowedPaths: ["/src/deep"] }), null);
            assert.equal(ToolPathPolicy.check({ path: "/src" }, { allowedPaths: ["/src/deep"] }), "/src");
            assert.equal(ToolPathPolicy.check({ action: "rm", path: "/src" }, { allowedPaths: ["/src/deep"] }), "/src");
            assert.equal(ToolPathPolicy.check({ action: "mv", from: "/src", to: "/src/t.md" }, { allowedPaths: ["/src/deep"] }), "/src");
            assert.equal(ToolPathPolicy.check({ action: "cp", from: "/src", to: "/src/copy.md" }, { allowedPaths: ["/src/deep"] }), "/src");
        });
    });
});

describe("ToolRunner path policy (T-SC9)", () => {
    // 构造一个会「真实落盘」的 tool 太重，且这一层只关心 runner 是否在调 tool 之前
    // 把越权调用挡掉，所以这里用 run() 断言「绝不被调到」就够。
    function makeWriteTool(ran: { ok: boolean }): {
        name: "write";
        description: string;
        inputSchema: z.ZodType<{ path: string; content: string }>;
        run: () => Promise<Result<{ ok: true }, AppError>>;
    } {
        return {
            name: "write",
            description: "stub write",
            inputSchema: z.object({
                path: z.string().min(1),
                content: z.string(),
            }),
            async run() {
                ran.ok = true;
                // 四期门⑦：工具闭包返回 Result，runner 统一解包 out.value。
                return Result.ok({ ok: true as const });
            },
        };
    }

    function makeFsMvTool(ran: { ok: boolean }): {
        name: "fs";
        description: string;
        inputSchema: z.ZodType<{ action: "mv"; from: string; to: string }>;
        run: () => Promise<Result<{ ok: true }, AppError>>;
    } {
        return {
            name: "fs",
            description: "stub fs mv",
            inputSchema: z.object({
                action: z.literal("mv"),
                from: z.string().min(1),
                to: z.string().min(1),
            }),
            async run() {
                ran.ok = true;
                return Result.ok({ ok: true as const });
            },
        };
    }

    it("allowedPaths 未设置时正常通过（向后兼容）", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeWriteTool(ran));
        const runner = new ToolRunner(registry);

        const out = unwrap(await runner.call(
            "write",
            { path: "anywhere/secret.txt", content: "x" },
            {}, // 没有 allowedPaths
        ));
        assert.deepEqual(out, { ok: true });
        assert.equal(ran.ok, true);
    });

    it("allowedPaths 覆盖到放行前缀，调用正常", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeWriteTool(ran));
        const runner = new ToolRunner(registry);

        const out = unwrap(await runner.call(
            "write",
            { path: "/src/a.ts", content: "x" },
            { allowedPaths: ["/src", "/docs"] },
        ));
        assert.deepEqual(out, { ok: true });
        assert.equal(ran.ok, true);
    });

    it("T-SC9: 越界写被拒，抛 FORBIDDEN，且 tool.run 绝不被调到", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeWriteTool(ran));
        const runner = new ToolRunner(registry);

        await rejectsErr(
            () =>
                runner.call(
                    "write",
                    { path: "/secrets/key.txt", content: "x" },
                    { allowedPaths: ["/src", "/docs"] },
                ),
            (e: unknown) => {
                assert.ok(AppErrorOps.is(e) && e.key.startsWith("TOOL_"), "应为 ToolError");
                assert.equal(e.key, "TOOL_FORBIDDEN");
                assert.equal((e as AppError).details?.toolName, "write");
                const details = (e as AppError).details as { path: string };
                assert.equal(details.path, "/secrets/key.txt");
                return true;
            },
        );
        // 关键：被拒时 run() 绝不执行
        assert.equal(ran.ok, false);
    });

    it("T-SC9: 路径层级伪前缀不能绕过（/src-foo 不在 /src 下）", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeWriteTool(ran));
        const runner = new ToolRunner(registry);

        await rejectsErr(
            () =>
                runner.call(
                    "write",
                    { path: "/src-evil/x.ts", content: "x" },
                    { allowedPaths: ["/src"] },
                ),
            (e) => AppErrorOps.is(e, "TOOL_FORBIDDEN"),
        );
        assert.equal(ran.ok, false);
    });

    it("T-SC9: fs.mv 同时校验 from 与 to，任一越界即拒", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeFsMvTool(ran));
        const runner = new ToolRunner(registry);

        // from 在 /src 下，to 跑到 /secrets 下——必须被拒
        await rejectsErr(
            () =>
                runner.call(
                    "fs",
                    { action: "mv", from: "/src/a.ts", to: "/secrets/a.ts" },
                    { allowedPaths: ["/src"] },
                ),
            (e: unknown) => {
                assert.ok(AppErrorOps.is(e) && e.key.startsWith("TOOL_"));
                assert.equal(e.key, "TOOL_FORBIDDEN");
                assert.equal(
                    ((e as AppError).details as { path: string }).path,
                    "/secrets/a.ts",
                );
                return true;
            },
        );
        assert.equal(ran.ok, false);
    });

    it("task 的 fileAttachment 越界同样被拒（数组展开后参与 allowedPaths 校验）", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register({
            name: "task",
            description: "stub task",
            inputSchema: z.object({
                description: z.string().min(1),
                prompt: z.string().min(1),
                subagentName: z.string().min(1),
                fileAttachment: z.array(z.string().min(1)).optional(),
            }),
            async run() {
                ran.ok = true;
                return Result.ok({ ok: true as const });
            },
        } as never);
        const runner = new ToolRunner(registry);

        await rejectsErr(
            () =>
                runner.call(
                    "task",
                    {
                        description: "d",
                        prompt: "p",
                        subagentName: "general",
                        fileAttachment: ["/src/ok.md", "/secrets/leak.md"],
                    },
                    { allowedPaths: ["/src"] },
                ),
            (e: unknown) => {
                assert.ok(AppErrorOps.is(e) && e.key.startsWith("TOOL_"));
                assert.equal(e.key, "TOOL_FORBIDDEN");
                assert.equal((e as AppError).details && (e as AppError).details.path, "/secrets/leak.md");
                return true;
            },
        );
        assert.equal(ran.ok, false, "被拒时 run() 绝不执行");
    });

    it("schema 校验失败时仍走 INVALID_ARGUMENT（policy 在 schema 之后）", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register(makeWriteTool(ran));
        const runner = new ToolRunner(registry);

        await rejectsErr(
            () =>
                runner.call(
                    "write",
                    // @ts-expect-error 故意少字段
                    { path: "/src/a.ts" },
                    { allowedPaths: ["/src"] },
                ),
            (e) => AppErrorOps.is(e, "TOOL_INVALID_ARGUMENT"),
        );
        assert.equal(ran.ok, false);
    });

    it("T-T4: 外部工具的路径白名单检查仍生效（path 越界 → TOOL_FORBIDDEN，run 未执行）", async () => {
        const ran = { ok: false };
        const registry = new ToolRegistry();
        registry.register({
            name: "ext.write",
            description: () => "external writer",
            inputJsonSchema: { type: "object", properties: { path: { type: "string" } } },
            async run() {
                ran.ok = true;
                return Result.ok("done");
            },
        });
        const runner = new ToolRunner(registry);

        await rejectsErr(
            () => runner.call("ext.write", { path: "/secrets/key.txt" }, { allowedPaths: ["/src"] }),
            (e) => AppErrorOps.is(e, "TOOL_FORBIDDEN"),
        );
        assert.equal(ran.ok, false, "被拒时 run() 绝不执行");
    });
});
