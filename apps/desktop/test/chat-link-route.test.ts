/**
 * T-L6（chat-link-file-nav）→ vfs-path-interface §5.4 改写。
 *
 * - 第一段：chat-link-route 纯函数直测（node:test）——意图识别留在界面：
 *   http 外跳 / mailto·非法形态·纯锚点静默 / main 探测命中 → preview /
 *   main 返回 null（全部候选根未命中，目录算未命中）或 IPC 失败 → not-found。
 *   候选根探测（会话 workplace → 项目 workplace → 全局 workplace、逐根 join、
 *   目录算未命中）的顺序断言已随探测整条搬进 main，迁到 test/vfs-path-handlers
 *   .test.ts 的 resolveChatLink 用例。
 * - 第二段：源码契约——main.ts 主进程拦截与 MessageList 流式尾巴消费点
 *   接线跨 Electron/React 边界，按仓库静态/源码双轨模式断言。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    resolveChatLinkAction,
    type ChatLinkProbeResolve,
} from "@/features/chat/chat-link-route";
import type {
    IpcResult,
    VfsResolveChatLinkRequest,
    VfsResolveChatLinkResponse,
} from "@shared/ipc-types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

function readSrc(...parts: string[]): string {
    return readFileSync(path.join(desktopRoot, ...parts), "utf8");
}

/** ipcVfsResolveChatLink stub：按 target 分派命中绝对路径 / null / IPC 失败；calls 记完整请求。 */
function makeResolve(
    table: Record<string, { path: string } | null | "ipc-error">,
): ChatLinkProbeResolve & { calls: VfsResolveChatLinkRequest[] } {
    const calls: VfsResolveChatLinkRequest[] = [];
    const impl = (async (req: VfsResolveChatLinkRequest): Promise<IpcResult<VfsResolveChatLinkResponse>> => {
        calls.push(req);
        const outcome = table[req.target] ?? null;
        if (outcome === "ipc-error") {
            return { ok: false, error: { code: "INFRA_UNEXPECTED_ERROR", message: "boom" } };
        }
        return { ok: true, data: outcome };
    }) satisfies ChatLinkProbeResolve;
    return Object.assign(impl, { calls });
}

test("T-L6: main 探测命中会话根文件 → preview 绝对路径", async () => {
    const resolve = makeResolve({ "/续写/chapter.md": { path: "/projects/p1/sessions/s1/workplace/续写/chapter.md" } });
    const action = await resolveChatLinkAction(
        "%E7%BB%AD%E5%86%99/chapter.md",
        { resolve, projectId: "p1", sessionId: "s1" },
    );
    assert.deepEqual(action, {
        kind: "preview",
        path: "/projects/p1/sessions/s1/workplace/续写/chapter.md",
    });
    // 界面只发一次探测（候选根合成与逐根试探都在 main），但必须带上会话/项目编号——
    // main 只对带编号的层级建候选根
    assert.equal(resolve.calls.length, 1);
    assert.deepEqual(resolve.calls[0], { target: "/续写/chapter.md", projectId: "p1", sessionId: "s1" });
});

test("T-L6: 没有导航上下文时请求不带编号字段（main 只探全局工作区）", async () => {
    const resolve = makeResolve({});
    const action = await resolveChatLinkAction("/notes", { resolve, projectId: undefined, sessionId: undefined });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
    assert.deepEqual(resolve.calls[0], { target: "/notes" });
});

test("T-L6: main 返回 null（全部候选根未命中）→ not-found（弹「路径不存在」）", async () => {
    const resolve = makeResolve({});
    const action = await resolveChatLinkAction("/notes", { resolve });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
    assert.equal(resolve.calls.length, 1);
});

test("T-L6: IPC 通道失败按未命中口径 → not-found（与旧 ipcVfsRead 非 ok 一致）", async () => {
    const resolve = makeResolve({ "/notes": "ipc-error" });
    const action = await resolveChatLinkAction("/notes", { resolve });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
});

test("T-L6: http(s)/HTTP 大写 → external，不触发任何探测", async () => {
    const resolve = makeResolve({});
    for (const href of ["http://a.com/x", "https://a.com", "HTTP://A.com"]) {
        const action = await resolveChatLinkAction(href, { resolve });
        assert.deepEqual(action, { kind: "external", url: href });
    }
    assert.equal(resolve.calls.length, 0);
});

test("T-L6: mailto / 非法序列 / 纯锚点 → none", async () => {
    const resolve = makeResolve({});
    for (const href of ["mailto:a@b.com", "%E4%ZZ", "#foo", ""]) {
        const action = await resolveChatLinkAction(href, { resolve });
        assert.deepEqual(action, { kind: "none" });
    }
    assert.equal(resolve.calls.length, 0);
});

test("T-L6 源码契约: main.ts 挂 will-navigate + setWindowOpenHandler + openExternal", () => {
    const src = readSrc("src", "main", "main.ts");
    assert.ok(src.includes(`window.webContents.on("will-navigate"`));
    assert.ok(src.includes("event.preventDefault()"));
    assert.ok(src.includes("setWindowOpenHandler"));
    assert.ok(src.includes('{ action: "deny" }'));
    assert.ok(src.includes("shell.openExternal"));
    // MF-2：dev 放行 vite full-reload（拦截会拦死 location.reload 触发的导航）
    assert.ok(src.includes("isDev && url.startsWith(DEV_SERVER_URL)"));
    // MF-4：http(s) 判定经 core 单源 isHttpUrl（ChatParts.isHttpChatLink 转调），不再内联正则
    assert.ok(src.includes('ChatParts.isHttpChatLink(url)'));
    assert.ok(!src.includes('/^https?:'));
});

test("T-L6 源码契约: MessageList 正文与流式尾巴均透传 onLinkClick；ConversationPanel/ShellNavProvider 接线", () => {
    const messageList = readSrc(
        "renderer",
        "features",
        "chat",
        "MessageList.tsx",
    );
    // 流式尾巴（chat-message--streaming 块内的 MermaidMarkdown）透传
    assert.ok(
        messageList.includes(
            `<MermaidMarkdown content={streamingText} onLinkClick={onLinkClick} />`,
        ),
    );
    // 正文消费点（MessageBody / CollapsibleMessageBody 两分支）透传
    assert.ok(
        messageList.includes(`<MermaidMarkdown content={text} onLinkClick={onLinkClick} />`),
    );
    const panel = readSrc(
        "renderer",
        "features",
        "chat",
        "ConversationPanel.tsx",
    );
    assert.ok(panel.includes("onLinkClick={openChatLink}"));
    const shell = readSrc("renderer", "providers", "ShellNavProvider.tsx");
    // 接线：意图识别留在界面（resolveChatLinkAction），候选根探测整条走
    // ipcVfsResolveChatLink（vfs-path-interface §5.4）、外跳消费现成
    // ipcAppOpenExternal、preview 复用 openChatWorkspacePreview
    assert.ok(shell.includes("resolveChatLinkAction"));
    assert.ok(shell.includes("resolve: ipcVfsResolveChatLink, projectId, sessionId"));
    assert.ok(shell.includes("ipcAppOpenExternal(action.url)"));
    assert.ok(shell.includes("openChatWorkspacePreview(action.path)"));
    // not-found：全部候选根未命中弹「{省略路径} 不存在」提示（用户拍板，不再静默无动作；
    // 文案经 ChatParts.chatLinkNotFoundMessage 出翻译描述符，coreT 解包后进 toast）
    assert.ok(
        shell.includes(
            "showToast(coreT(ChatParts.chatLinkNotFoundMessage(action.path)))",
        ),
    );
});
