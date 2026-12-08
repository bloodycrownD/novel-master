import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  afterEach, describe, it, mock  } from "node:test";

import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import {  curlTool  } from "../../src/internal/domain/manager/tool/curl-tool.manager.js";
import {  TOOL_OUTPUT_MAX_BYTES  } from "../../src/internal/domain/component/tool/tool-output-limits.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import {  ToolOutput  } from "../../src/internal/domain/manager/tool/format-tool-output.manager.js";
import {  ToolResultBlock  } from "../../src/internal/domain/manager/tool/build-tool-result-block.manager.js";
import {  AgentTools  } from "../../src/internal/domain/manager/agent/resolve-agent-tools.manager.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";

afterEach(() => {
    mock.timers.reset();
});

/** 构造 fake Response：记录 text() 调用次数（预检/非文本用例断言不读 body）。 */
function fakeResponse(
    overrides: {
        readonly status?: number;
        readonly url?: string;
        readonly headers?: Readonly<Record<string, string>>;
        readonly body?: string;
        /** 挂起 body：text() 永不 resolve，监听该 signal 在 abort 时 reject
     * （模拟 undici 对 body 读取的中断语义，用于慢滴流超时用例）。 */
        readonly pendingBodySignal?: AbortSignal;
    } = {}
): Response & { readonly textCalls: () => number } {
    let calls = 0;
    const base = {
        status: overrides.status ?? 200,
        url: overrides.url ?? "",
        headers: new Headers(overrides.headers ?? {}),
        text: () => {
            calls += 1;
            if (overrides.pendingBodySignal != null) {
                return new Promise<string>((_resolve, reject) => {
                    overrides.pendingBodySignal!.addEventListener("abort", () => {
                        reject(new DOMException("This operation was aborted", "AbortError"));
                    });
                });
            }
            return Promise.resolve(overrides.body ?? "");
        },
    };
    return Object.assign(base as unknown as Response, {
        textCalls: () => calls,
    });
}

/**
 * 内存 mock VFS：记录 write 调用与文件内容（overflow-sink 落盘用例，
 * T-O2/T-O3 断言「会话 workplace 的 tmp 段下有全文、read 可读回」）。
 * 无 sessionKkv / workplace 注入——落盘后的配套动作各自安全跳过。
 */
function makeRecordingVfs(): {
    readonly files: Map<string, string>;
    readonly writes: string[];
    readonly vfs: BuiltinToolContext["vfs"];
} {
    const files = new Map<string, string>();
    const writes: string[] = [];
    const vfs = {
        write: async (path: string, content: string) => {
            writes.push(path);
            files.set(path, content);
            return { version: 1 };
        },
        read: async (path: string) => {
            const content = files.get(path);
            if (content == null) {
                throw new Error(`NOT_FOUND: ${path}`);
            }
            return { path, content, version: 1, mtimeMs: 0 };
        },
    } as never;
    return { files, writes, vfs };
}

/** 构造注入 mock fetchFn 的 BuiltinToolContext（其余字段照 skill-tool 先例占位）。 */
function makeCtx(
    fetchFn: typeof fetch,
    extra?: {
        readonly allowedPaths?: readonly string[];
        readonly vfs?: BuiltinToolContext["vfs"];
    }
): BuiltinToolContext {
    return {
        vfs: extra?.vfs ?? ({} as never),
        projectId: "proj-1",
        sessionId: "sess-1",
        fetchFn,
        ...(extra?.allowedPaths != null ? { allowedPaths: extra.allowedPaths } : {}),
    };
}

function makeRunner(): {
    readonly runner: ToolRunner<BuiltinToolContext>;
    readonly registry: ToolRegistry<BuiltinToolContext>;
} {
    const registry = new ToolRegistry<BuiltinToolContext>();
    BuiltinTools.register(registry);
    return { runner: new ToolRunner(registry), registry };
}

describe("curl 工具", () => {
    it("T-CT1: 协议白名单：file/ftp/data 拒绝且不发请求，http/https 通过", async () => {
        const { runner } = makeRunner();
        const fetchFn = mock.fn(async () => fakeResponse({ body: "ok" }));

        for (const url of ["file:///etc/passwd", "ftp://x", "data:text/plain,x"]) {
            await rejectsErr(runner.call("curl", { url }, makeCtx(fetchFn as unknown as typeof fetch)), (err: unknown) => {
                assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
                assert.equal(err.key, "TOOL_INVALID_ARGUMENT");
                return true;
            });
        }
        assert.equal(fetchFn.mock.callCount(), 0);

        const out = unwrap(await runner.call("curl", { url: "http://example.com/a" }, makeCtx(mock.fn(async () => fakeResponse({ body: "ok" })) as unknown as typeof fetch)));
        assert.equal((out as { status: number }).status, 200);
        const outHttps = unwrap(await runner.call("curl", { url: "https://example.com/b" }, makeCtx(mock.fn(async () => fakeResponse({ body: "ok" })) as unknown as typeof fetch)));
        assert.equal((outHttps as { status: number }).status, 200);
    });

    it("T-CT2: 成功响应各字段回填（url/finalUrl/method/status/contentType/body/truncated/originalBytes），method 默认 GET", async () => {
        const { runner } = makeRunner();
        const out = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/docs" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        status: 200,
                        headers: { "content-type": "text/html; charset=utf-8" },
                        body: "hello world",
                    })
                ) as unknown as typeof fetch
            )
        ));
        const rec = out as {
            url: string;
            finalUrl: string;
            method: string;
            status: number;
            contentType: string;
            body: string;
            truncated: boolean;
            originalBytes: number;
        };
        assert.equal(rec.url, "https://example.com/docs");
        // mock Response 无重定向信息（response.url 空串）→ finalUrl 回填请求 URL。
        assert.equal(rec.finalUrl, "https://example.com/docs");
        assert.equal(rec.method, "GET");
        assert.equal(rec.status, 200);
        assert.equal(rec.contentType, "text/html; charset=utf-8");
        assert.equal(rec.body, "hello world");
        assert.equal(rec.truncated, false);
        assert.equal(rec.originalBytes, 11);
    });

    it("T-O1: 30KB 响应照常返回正文（不落盘，savedPath 无）", async () => {
        const { runner } = makeRunner();
        const body = "a".repeat(30 * 1024);
        const { writes, vfs } = makeRecordingVfs();
        const out = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/mid" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        headers: { "content-type": "text/html" },
                        body,
                    })
                ) as unknown as typeof fetch,
                { vfs }
            )
        ));
        const rec = out as {
            body: string;
            truncated: boolean;
            savedPath?: string;
        };
        // 30KB < 50KB 预算：正文照常回流，不触发落盘。
        assert.equal(rec.body, body);
        assert.equal(rec.truncated, false);
        assert.equal(rec.savedPath, undefined);
        assert.equal(writes.length, 0);
    });

    it("T-CT3/T-O2: 超 50KB 正文全文落盘会话 workplace tmp 段，body 空串占位，meta 保留，read 可读回", async () => {
        const { runner } = makeRunner();
        // 300KB ASCII 正文 > 50KB 预算（curl 预算从 256KB 收回到四工具统一的 50KB）。
        const ascii = "a".repeat(300_000);
        const { files, writes, vfs } = makeRecordingVfs();
        const out = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/big" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        status: 200,
                        headers: { "content-type": "text/html; charset=utf-8" },
                        body: ascii,
                    })
                ) as unknown as typeof fetch,
                { vfs }
            )
        ));
        const rec = out as {
            url: string;
            finalUrl: string;
            method: string;
            status: number;
            contentType: string;
            body: string;
            truncated: boolean;
            originalBytes: number;
            savedPath?: string;
            message?: string;
        };
        assert.equal(rec.truncated, true);
        assert.equal(rec.originalBytes, 300_000);
        // body 置空串占位（zod schema 必填不变），url/method/status 等 meta 保留。
        assert.equal(rec.body, "");
        assert.equal(rec.status, 200);
        assert.equal(rec.method, "GET");
        assert.equal(rec.url, "https://example.com/big");
        assert.equal(rec.contentType, "text/html; charset=utf-8");
        // savedPath 形状：会话 workplace 的 tmp 段 + /curl-{yyyyMMdd}-{rand4}.html
        // （会话根由 ctx.projectId/sessionId 拼装，ext 按 content-type 映射）。
        assert.ok(rec.savedPath != null && /^\/projects\/proj-1\/sessions\/sess-1\/workplace\/tmp\/curl-\d{8}-[0-9a-f]{4}\.html$/.test(rec.savedPath), `savedPath 形状不对: ${rec.savedPath}`);
        assert.ok(rec.message != null && rec.message.length > 0);
        // tmp 段下存在截断前的全文；后续 read 该文件可读出内容。子代理沿用
        // 父会话装配上下文（projectId/sessionId 不变），故子代理内 curl 落盘
        // 同样落父会话 workplace。
        assert.equal(writes.length, 1);
        // 落盘前折行：无空白的超长行按 300 字符硬切，去掉换行后与原文逐字一致。
        const wrapped = files.get(rec.savedPath!)!;
        assert.ok(wrapped.split("\n").every((line) => line.length <= 300));
        assert.equal(wrapped.replace(/\n/g, ""), ascii);
        const readBack = (await vfs.read(rec.savedPath!)) as {
            content: string;
        };
        assert.equal(readBack.content, wrapped);

        // 多字节：中文字符 3 字节/字符，落盘的是序列化全文（无截断），
        // 不存在切半个字符问题（截断只发生在降级路径）；text/plain → txt。
        const cjk = "你".repeat(90_000);
        const { files: cjkFiles, vfs: cjkVfs } = makeRecordingVfs();
        const out2 = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/cjk" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        headers: { "content-type": "text/plain; charset=utf-8" },
                        body: cjk,
                    })
                ) as unknown as typeof fetch,
                { vfs: cjkVfs }
            )
        ));
        const rec2 = out2 as typeof rec;
        assert.equal(rec2.truncated, true);
        assert.equal(rec2.originalBytes, 270_000);
        assert.ok(rec2.savedPath != null && /^\/projects\/proj-1\/sessions\/sess-1\/workplace\/tmp\/curl-\d{8}-[0-9a-f]{4}\.txt$/.test(rec2.savedPath));
        const wrappedCjk = cjkFiles.get(rec2.savedPath!)!;
        assert.ok(wrappedCjk.split("\n").every((line) => line.length <= 300));
        assert.equal(wrappedCjk.replace(/\n/g, ""), cjk);
    });

    it("T-CT3 降级: 落盘失败（vfs 不可用）回退字节截断，不切半个字符、不丢正文", async () => {
        const { runner } = makeRunner();
        // makeCtx 缺省 vfs 是空对象 → sink 的 vfs.write 抛错 → 降级回字节截断。
        const cjk = "你".repeat(90_000);
        const out = unwrap(await runner.call("curl", { url: "https://example.com/cjk-fallback" }, makeCtx(mock.fn(async () => fakeResponse({ body: cjk })) as unknown as typeof fetch)));
        const rec = out as { body: string; truncated: boolean; originalBytes: number };
        assert.equal(rec.truncated, true);
        assert.equal(rec.originalBytes, 270_000);
        assert.ok(rec.body.endsWith("Output truncated (original 270000 bytes)."), `body 应以截断标注结尾: ${rec.body.slice(-60)}`);
        const kept = rec.body.slice(0, rec.body.indexOf("\n\nOutput truncated"));
        // 标注行不计入预算：截断后的正文部分 ≤ TOOL_OUTPUT_MAX_BYTES（50KB）。
        const keptBytes = new TextEncoder().encode(kept).byteLength;
        assert.ok(keptBytes <= TOOL_OUTPUT_MAX_BYTES);
        assert.ok(keptBytes % 3 === 0, "截断不应切在多字节字符中间");
        assert.ok(kept.length > 0);
    });

    it("T-CT4: 超时（默认 30s）→ Result.err TOOL_FAILED，文案含 timed out 与 URL", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        const { runner } = makeRunner();
        const fetchFn = mock.fn(
            (_input: RequestInfo | URL, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    // 模拟 undici：监听 signal，收到 abort 后 reject AbortError。
                    init?.signal?.addEventListener("abort", () => {
                        reject(new DOMException("This operation was aborted", "AbortError"));
                    });
                })
        ) as unknown as typeof fetch;

        const pending = runner.call("curl", { url: "https://example.com/slow" }, makeCtx(fetchFn));
        // flush 微任务：让 run 进入 fetch、abort listener 已挂好。
        await new Promise((resolve) => setImmediate(resolve));
        mock.timers.tick(30_000);

        await rejectsErr(pending, (err) => {
            assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
            assert.equal(err.key, "TOOL_FAILED");
            const message = ToolOutput.formatErrorForLlm(err);
            assert.match(message, /timed out/);
            assert.match(message, /https:\/\/example\.com\/slow/);
        });
    });

    it("T-CT14: body 下载阶段慢滴流挂起 → 超时中断，不无限挂起回合", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        const { runner } = makeRunner();
        const fetchFn = mock.fn((_input: RequestInfo | URL, init?: RequestInit) =>
            Promise.resolve(
                // 响应头立即返回，body 永不完成：text() 监听 signal，
                // abort 时 reject AbortError（模拟 undici 慢滴流 body 的中断）。
                fakeResponse({
                    headers: { "content-type": "text/html" },
                    pendingBodySignal: init?.signal,
                })
            )
        ) as unknown as typeof fetch;

        const pending = runner.call("curl", { url: "https://example.com/slow-body" }, makeCtx(fetchFn));
        // flush 微任务：让 run 拿到响应头并进入 text()，abort listener 已挂好。
        await new Promise((resolve) => setImmediate(resolve));
        mock.timers.tick(30_000);

        await rejectsErr(pending, (err) => {
            assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
            assert.equal(err.key, "TOOL_FAILED");
            const message = ToolOutput.formatErrorForLlm(err);
            assert.match(message, /timed out/);
            assert.match(message, /https:\/\/example\.com\/slow-body/);
        });
    });

    it("T-CT5: 网络错误 → ToolError FAILED 且 cause 文案可读", async () => {
        const { runner } = makeRunner();
        // 双通道捕获：curl 的网络错误可能沿 Result.err 回来，也可能沿 runner 的
        // 归一化抛出通道（未知异常）——两形态都归一成 AppError 供下方断言。
        const err = await runner.call("curl", { url: "https://example.com/down" }, makeCtx(mock.fn(() => Promise.reject(new TypeError("Network request failed"))) as unknown as typeof fetch)).then(
            (r: unknown) =>
                r !== null && typeof r === "object" && "ok" in r && (r as { ok: unknown }).ok === false
                    ? (r as { error: unknown }).error
                    : assert.fail("网络错误应抛 ToolError"),
            (e: unknown) => e
        );
        assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
        assert.equal(err.key, "TOOL_FAILED");
        assert.match(ToolOutput.formatErrorForLlm(err), /Network request failed/);
    });

    it("T-CT6: HTTP 404 不是错误：照常返回输出（status=404，body 照常处理）", async () => {
        const { runner } = makeRunner();
        const out = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/missing" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        status: 404,
                        headers: { "content-type": "text/html" },
                        body: "not found page",
                    })
                ) as unknown as typeof fetch
            )
        ));
        const rec = out as { status: number; body: string; truncated: boolean };
        assert.equal(rec.status, 404);
        assert.equal(rec.body, "not found page");
        assert.equal(rec.truncated, false);
    });

    it("T-CT7: 非文本 Content-Type → 不读 body，占位说明回填 content-length", async () => {
        const { runner } = makeRunner();
        const response = fakeResponse({
            status: 200,
            headers: { "content-type": "image/png", "content-length": "4" },
            body: "\u0000\u0001\u0002\u0003",
        });
        const out = unwrap(await runner.call("curl", { url: "https://example.com/logo.png" }, makeCtx(mock.fn(async () => response) as unknown as typeof fetch)));
        const rec = out as {
            body: string;
            truncated: boolean;
            originalBytes: number;
        };
        // contentType 响应头阶段即已知：不应为了丢弃而先全量下载正文。
        assert.equal(response.textCalls(), 0, "非文本路径不应读 body");
        assert.equal(rec.body, `[binary content, 4 bytes, not shown]`);
        assert.equal(rec.originalBytes, 4);
        assert.equal(rec.truncated, false);

        // content-length 缺失：体积标 unknown，originalBytes 置 0。
        const noLength = fakeResponse({
            headers: { "content-type": "image/png" },
            body: "\u0000\u0001",
        });
        const out2 = unwrap(await runner.call("curl", { url: "https://example.com/no-len.png" }, makeCtx(mock.fn(async () => noLength) as unknown as typeof fetch)));
        const rec2 = out2 as { body: string; originalBytes: number };
        assert.equal(noLength.textCalls(), 0);
        assert.equal(rec2.body, `[binary content, unknown size, not shown]`);
        assert.equal(rec2.originalBytes, 0);
    });

    it("T-CT8: 重定向 → finalUrl 回填且 formatter 输出 curl METHOD url → finalUrl", async () => {
        const { runner } = makeRunner();
        const out = unwrap(await runner.call(
            "curl",
            { url: "https://example.com/old" },
            makeCtx(
                mock.fn(async () =>
                    fakeResponse({
                        url: "https://example.com/new",
                        headers: { "content-type": "text/html" },
                        body: "moved",
                    })
                ) as unknown as typeof fetch
            )
        ));
        const rec = out as { url: string; finalUrl: string };
        assert.equal(rec.url, "https://example.com/old");
        assert.equal(rec.finalUrl, "https://example.com/new");
        const formatted = ToolOutput.formatForLlm(out);
        assert.ok(formatted.includes("curl GET https://example.com/old → https://example.com/new"));
        assert.ok(formatted.includes("moved"));
    });

    it("T-CT9: content-length 预检：声明超上限时不读 body，originalBytes 回填头数值", async () => {
        const { runner } = makeRunner();
        const declared = 11 * 1024 * 1024;
        const response = fakeResponse({
            headers: {
                "content-length": String(declared),
                "content-type": "application/octet-stream",
            },
            body: "should not be read",
        });
        const out = unwrap(await runner.call("curl", { url: "https://example.com/huge" }, makeCtx(mock.fn(async () => response) as unknown as typeof fetch)));
        const rec = out as {
            body: string;
            truncated: boolean;
            originalBytes: number;
        };
        assert.equal(response.textCalls(), 0, "预检路径不应读 body");
        assert.equal(rec.truncated, true);
        assert.equal(rec.originalBytes, declared);
        assert.ok(rec.body.includes("not downloaded"));
        assert.ok(rec.body.includes(`Output truncated (original ${declared} bytes).`));
    });

    it("T-CT10: formatter 产出可读文本（非 JSON 串），超预算场景显示已落盘路径", async () => {
        const { runner } = makeRunner();
        const { vfs } = makeRecordingVfs();
        const out = unwrap(await runner.call("curl", { url: "https://example.com/big" }, makeCtx(mock.fn(async () => fakeResponse({ body: "b".repeat(300_000) })) as unknown as typeof fetch, { vfs })));
        const formatted = ToolOutput.formatForLlm(out);
        assert.ok(!formatted.trimStart().startsWith("{"), "不应回落 JSON.stringify");
        assert.ok(formatted.startsWith("curl GET https://example.com/big"));
        assert.ok(formatted.includes("Status: 200"));
        // 落盘形态：请求行/状态行后显示「已落盘 …/workplace/tmp/…」+ message（body 为空串占位）。
        assert.ok(formatted.includes("已落盘 /projects/proj-1/sessions/sess-1/workplace/tmp/curl-"));
        assert.ok(formatted.includes("可用 read 分页读取"));
    });

    it("T-CT10 回归: curl 输出形状不误撞 read/grep/glob/fs 形状", () => {
        const curlOut = {
            url: "https://example.com",
            finalUrl: "https://example.com",
            method: "GET",
            status: 200,
            contentType: "text/html",
            body: "x",
            truncated: false,
            originalBytes: 1,
        };
        assert.equal(ToolOutput.isCurl(curlOut), true);
        assert.equal(ToolOutput.isRead(curlOut), false);
        assert.equal(ToolOutput.isGrep(curlOut), false);
        assert.equal(ToolOutput.isGlob(curlOut), false);

        // 反向：read 输出也不会被 ToolOutput.isCurl 误撞（无 url+status 字段）。
        const readOut = {
            path: "/a.md",
            content: "line-1",
            totalLines: 1,
            returnedLines: 1,
            truncated: false,
        };
        assert.equal(ToolOutput.isCurl(readOut), false);
    });

    it("T-CT11: ToolResultBlock.build 摘要——正常 `200 · 12.3KB`、降级截断 `truncated · 50KB/1.2MB`、落盘 `已落盘 …`", () => {
        const normal = ToolResultBlock.build(
            "tu-normal",
            {
                ok: true,
                output: {
                    url: "https://example.com",
                    finalUrl: "https://example.com",
                    method: "GET",
                    status: 200,
                    contentType: "text/html",
                    body: "x",
                    truncated: false,
                    originalBytes: 12_646,
                },
            },
            { toolName: "curl" }
        );
        assert.equal(normal.summary, "200 · 12.3KB");
        assert.ok(normal.content.startsWith("curl GET https://example.com"));

        const truncated = ToolResultBlock.build(
            "tu-trunc",
            {
                ok: true,
                output: {
                    url: "https://example.com",
                    finalUrl: "https://example.com",
                    method: "GET",
                    status: 200,
                    contentType: "text/html",
                    body: "x".repeat(300_000),
                    truncated: true,
                    originalBytes: 1_258_291,
                },
            },
            { toolName: "curl" }
        );
        // body 300_000 字节 > 50KB 预算 → 保留量按预算值口径展示 50KB
        // （降级截断路径；正常超预算路径走落盘形态，见下方 saved 断言）。
        assert.equal(truncated.summary, "truncated · 50KB/1.2MB");

        // 落盘形态（savedPath）：summary 显示已落盘路径，优先于体积档位。
        const saved = ToolResultBlock.build(
            "tu-saved",
            {
                ok: true,
                output: {
                    url: "https://example.com",
                    finalUrl: "https://example.com",
                    method: "GET",
                    status: 200,
                    contentType: "text/html",
                    body: "",
                    truncated: true,
                    originalBytes: 1_258_291,
                    savedPath: "/tmp/curl-20260906-1f2e.html",
                    message: "输出超过 50KB 预算，全文已自动保存，可用 read 分页读取。",
                },
            },
            { toolName: "curl" }
        );
        assert.equal(saved.summary, "已落盘 /tmp/curl-20260906-1f2e.html");

        // 字节格式化规则抽查：1024 进位、保留 1 位小数。
        assert.equal(
            ToolResultBlock.build(
                "tu-b",
                {
                    ok: true,
                    output: {
                        url: "u",
                        finalUrl: "u",
                        method: "GET",
                        status: 301,
                        contentType: "",
                        body: "x",
                        truncated: false,
                        originalBytes: 512,
                    },
                },
                { toolName: "curl" }
            ).summary,
            "301 · 512B"
        );
    });

    it("T-CT12: 注册与策略——deny 摘除、孙 agent（depth>=2）不摘", () => {
        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        assert.ok(registry.list().includes("curl"));
        assert.ok(registry.list().includes(curlTool.name));

        const def: AgentDefinition = {
            name: "x",
            prompts: { persist: [], dynamic: [] },
        };

        const denied = AgentTools.resolveRegistry(registry, {
            ...def,
            tools: { deny: ["curl"] },
        });
        assert.ok(!denied.list().includes("curl"));

        const grandchild = AgentTools.resolveRegistry(registry, def, { depth: 2 });
        assert.ok(grandchild.list().includes("curl"));
        // 对照：孙 agent 摘 task / agent。
        assert.ok(!grandchild.list().includes("task"));
        assert.ok(!grandchild.list().includes("agent"));
    });

    it("T-CT13: path policy 不误伤——入参顶层字段 url 不在 PATH_FIELDS", async () => {
        const { runner } = makeRunner();
        const out = unwrap(await runner.call("curl", { url: "https://example.com" }, makeCtx(mock.fn(async () => fakeResponse({ body: "ok" })) as unknown as typeof fetch, { allowedPaths: ["src/"] })));
        assert.equal((out as { body: string }).body, "ok");
    });

    it("T-CT15: method/headers/body 透传——显式 content-type 尊重，有 body 未给时默认 application/json", async () => {
        const { runner } = makeRunner();
        const calls: Array<{ url: string; init: RequestInit }> = [];
        const fetchFn = mock.fn((input: RequestInfo | URL, init?: RequestInit) => {
            calls.push({ url: String(input), init: init ?? {} });
            return Promise.resolve(fakeResponse({ headers: { "content-type": "application/json" }, body: "{}" }));
        }) as unknown as typeof fetch;

        // POST + 自定义鉴权头 + body 未给 content-type → 默认 application/json。
        unwrap(await runner.call(
            "curl",
            {
                url: "https://api.example.com/items",
                method: "POST",
                headers: { authorization: "Bearer t0k3n" },
                body: JSON.stringify({ name: "x" }),
            },
            makeCtx(fetchFn)
        ));
        assert.equal(calls.length, 1);
        assert.equal(calls[0]!.init.method, "POST");
        assert.equal(calls[0]!.init.body, JSON.stringify({ name: "x" }));
        const headers = calls[0]!.init.headers as Headers;
        assert.equal(headers.get("authorization"), "Bearer t0k3n");
        assert.equal(headers.get("content-type"), "application/json");

        // POST + 显式 content-type → 尊重显式值，不覆盖。
        unwrap(await runner.call(
            "curl",
            {
                url: "https://api.example.com/items",
                method: "POST",
                headers: { "content-type": "text/plain" },
                body: "raw text",
            },
            makeCtx(fetchFn)
        ));
        assert.equal((calls[1]!.init.headers as Headers).get("content-type"), "text/plain");

        // 默认 GET 无 body → 不带 body、不补 content-type。
        unwrap(await runner.call("curl", { url: "https://api.example.com/items" }, makeCtx(fetchFn)));
        assert.equal(calls[2]!.init.method, "GET");
        assert.equal(calls[2]!.init.body, undefined);
        assert.equal((calls[2]!.init.headers as Headers).get("content-type"), null);

        // 输出回显实际 method。
        const out = unwrap(await runner.call(
            "curl",
            {
                url: "https://api.example.com/items",
                method: "DELETE",
            },
            makeCtx(fetchFn)
        ));
        assert.equal((out as { method: string }).method, "DELETE");
    });

    it("T-CT16: 参数校验——headers/body/timeout 非法入参 schema 层拒绝且不发请求", async () => {
        const { runner } = makeRunner();
        const fetchFn = mock.fn(async () => fakeResponse({ body: "ok" }));
        const ctx = makeCtx(fetchFn as unknown as typeof fetch);

        const tooManyHeaders: Record<string, string> = {};
        for (let i = 0; i < 17; i += 1) tooManyHeaders[`x-h-${i}`] = "v";

        const invalidInputs: ReadonlyArray<Record<string, unknown>> = [
            { url: "https://example.com", headers: tooManyHeaders },
            // header 名混入空格 / 冒号 / CR：防 CRLF 注入白名单拒绝。
            { url: "https://example.com", headers: { "Bad Header": "v" } },
            { url: "https://example.com", headers: { "a:b": "v" } },
            { url: "https://example.com", headers: { "a\rX-Evil: 1": "v" } },
            // 值含 CRLF：报可读错误。
            { url: "https://example.com", headers: { "x-h": "v\r\nX-Evil: 1" } },
            // 单条值超 8KB。
            {
                url: "https://example.com",
                headers: { "x-h": "v".repeat(8 * 1024 + 1) },
            },
            // body 超 1MB。
            { url: "https://example.com", method: "POST", body: "b".repeat(1024 * 1024 + 1) },
            // GET / HEAD 不允许携带 body。
            { url: "https://example.com", method: "GET", body: "x" },
            { url: "https://example.com", method: "HEAD", body: "x" },
            // timeout 超上限 / 非整数。
            { url: "https://example.com", timeout: 121 },
            { url: "https://example.com", timeout: 1.5 },
        ];

        for (const input of invalidInputs) {
            await rejectsErr(runner.call("curl", input, ctx), (err: unknown) => {
                assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"), `应抛 ToolError: ${JSON.stringify(Object.keys(input))}`);
                assert.equal(err.key, "TOOL_INVALID_ARGUMENT");
                return true;
            });
        }
        assert.equal(fetchFn.mock.callCount(), 0, "非法入参不应发起请求");
    });

    it("T-CT17: timeout 参数驱动超时——自定义 2 秒到点中断且文案含实际毫秒", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        const { runner } = makeRunner();
        const fetchFn = mock.fn(
            (_input: RequestInfo | URL, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener("abort", () => {
                        reject(new DOMException("This operation was aborted", "AbortError"));
                    });
                })
        ) as unknown as typeof fetch;

        const pending = runner.call("curl", { url: "https://example.com/slow", timeout: 2 }, makeCtx(fetchFn));
        await new Promise((resolve) => setImmediate(resolve));
        // 推进 2 秒（默认 30 秒未到）：参数驱动的超时应在 2s 到点即中断。
        mock.timers.tick(2_000);

        await rejectsErr(pending, (err) => {
            assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
            assert.equal(err.key, "TOOL_FAILED");
            const message = ToolOutput.formatErrorForLlm(err);
            assert.match(message, /timed out after 2000ms/);
            assert.match(message, /https:\/\/example\.com\/slow/);
        });
    });

    it("T-CT18: ctx.signal 进入时已 aborted → 不发请求，Result.err TOOL_CANCELLED（B-2，工具直调面）", async () => {
        const fetchFn = mock.fn(async () => fakeResponse({ body: "unreachable" })) as unknown as typeof fetch;
        const controller = new AbortController();
        controller.abort(); // 预取消：run 应在创建 controller 前早退，fetchFn 零调用。
        // 经 ToolRunner.call 时 B-1 的 runner 层早退先拦（见 tool-runner-abort 套件），
        // 本用例按 fix-spec B-2 口径直调 tool.run，锁 curl 自身的裸暴露面。
        await rejectsErr(() => curlTool.run({ url: "https://example.com/pre-aborted" }, { ...makeCtx(fetchFn), signal: controller.signal }), (err) => {
            assert.ok(AppErrorOps.is(err) && err.key.startsWith("TOOL_"));
            // 取消统一 TOOL_CANCELLED 控制流码；formatter 渲染为中性文案
            // （不带 Error 前缀、不携带 URL，UI 卡片不弹错误）。
            assert.equal(err.key, "TOOL_CANCELLED");
            assert.equal(ToolOutput.formatErrorForLlm(err), "工具调用已取消");
        });
        assert.equal(fetchFn.mock.callCount(), 0, "预取消不得发起任何请求");
    });
});
