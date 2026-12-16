/**
 * T-L6（chat-link-file-nav）→ service-rules R9 改写。
 *
 * - 第一段：chat-link-route 纯函数直测（node:test）——意图三步（http 判定 →
 *   识别 → 候选根探测）单源在核心 ChatLinkRoute，界面只经 linkRoute 端点一次
 *   IPC 透传 + 映射执行意图：external wire → 外跳 / preview → 应用内打开 /
 *   not-found（含 main 返回 null、IPC 通道失败）→ 调用方弹「路径不存在」/
 *   none → 静默。识别与探测语义本体在核心测试（chat-link-route.manager
 *   .test.ts、resolve-chat-link-target.test.ts）。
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
    type ChatLinkRouteInvoke,
} from "@/features/chat/chat-link-route";
import type {
    IpcResult,
    MessagesLinkRouteRequest,
} from "@shared/ipc-types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

function readSrc(...parts: string[]): string {
    return readFileSync(path.join(desktopRoot, ...parts), "utf8");
}

/** linkRoute 端点 wire 响应（main ChatLinkRoute + notFoundDescriptor 同构；模块内类型不导出，按结构 satisfies 校验）。 */
type RouteWire =
    | { readonly kind: "external" }
    | { readonly kind: "none" }
    | { readonly kind: "preview"; readonly path?: string }
    | {
        readonly kind: "not-found";
        readonly path?: string;
        readonly notFoundDescriptor?: { readonly key: string; readonly values?: Record<string, string | number> };
    };

/** ipcMessagesLinkRoute stub：按 target 分派 wire 结果 / null（全未命中）/ IPC 失败；calls 记完整请求。 */
function makeRoute(
    table: Record<string, RouteWire | null | "ipc-error">,
): ChatLinkRouteInvoke & { calls: MessagesLinkRouteRequest[] } {
    const calls: MessagesLinkRouteRequest[] = [];
    const impl = (async (req: MessagesLinkRouteRequest): Promise<IpcResult<RouteWire | null>> => {
        calls.push(req);
        const outcome = table[req.target] ?? null;
        if (outcome === "ipc-error") {
            return { ok: false, error: { code: "INFRA_UNEXPECTED_ERROR", message: "boom" } };
        }
        return { ok: true, data: outcome };
    }) satisfies ChatLinkRouteInvoke;
    return Object.assign(impl, { calls });
}

test("T-L6: linkRoute 命中会话根文件 → preview 绝对路径（请求带会话/项目编号）", async () => {
    const route = makeRoute({
        "%E7%BB%AD%E5%86%99/chapter.md": { kind: "preview", path: "/projects/p1/sessions/s1/workplace/续写/chapter.md" },
    });
    const action = await resolveChatLinkAction(
        "%E7%BB%AD%E5%86%99/chapter.md",
        { route, projectId: "p1", sessionId: "s1" },
    );
    assert.deepEqual(action, {
        kind: "preview",
        path: "/projects/p1/sessions/s1/workplace/续写/chapter.md",
    });
    // 界面只发一次意图 IPC（识别与候选根探测整条在 main 侧核心），href 原文透传
    // （URL 解码在核心 ChatLinkResolver.resolve），但必须带上会话/项目编号——
    // main 只对带编号的层级建候选根
    assert.equal(route.calls.length, 1);
    assert.deepEqual(route.calls[0], { target: "%E7%BB%AD%E5%86%99/chapter.md", projectId: "p1", sessionId: "s1" });
});

test("T-L6: 没有导航上下文时请求不带编号字段（main 只探全局工作区）", async () => {
    const route = makeRoute({});
    const action = await resolveChatLinkAction("/notes", { route, projectId: undefined, sessionId: undefined });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
    assert.deepEqual(route.calls[0], { target: "/notes" });
});

test("T-L6: main 返回 null（全部候选根未命中）→ not-found（弹「路径不存在」）", async () => {
    const route = makeRoute({});
    const action = await resolveChatLinkAction("/notes", { route });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
    assert.equal(route.calls.length, 1);
});

test("T-L6: not-found 文案 descriptor 随路透传（未命中文案由 main 下发）", async () => {
    const route = makeRoute({
        "/notes": {
            kind: "not-found",
            path: "/notes",
            notFoundDescriptor: { key: "label.chat.link_not_found", values: { path: "/notes" } },
        },
    });
    const action = await resolveChatLinkAction("/notes", { route });
    assert.deepEqual(action, {
        kind: "not-found",
        path: "/notes",
        notFoundDescriptor: { key: "label.chat.link_not_found", values: { path: "/notes" } },
    });
});

test("T-L6: IPC 通道失败按未命中口径 → not-found（与旧 ipcVfsRead 非 ok 一致）", async () => {
    const route = makeRoute({ "/notes": "ipc-error" });
    const action = await resolveChatLinkAction("/notes", { route });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
});

test("T-L6: http(s)/HTTP 大写 → external，识别在核心、界面不本地判定只透传映射", async () => {
    const route = makeRoute({
        "http://a.com/x": { kind: "external" },
        "https://a.com": { kind: "external" },
        "HTTP://A.com": { kind: "external" },
    });
    for (const href of ["http://a.com/x", "https://a.com", "HTTP://A.com"]) {
        const action = await resolveChatLinkAction(href, { route });
        assert.deepEqual(action, { kind: "external", url: href });
    }
    // http 判定单源在核心（ChatLinkResolver.isHttp，main 侧 linkRoute 端点内），
    // 界面不再本地短路——每个 href 恰好一次意图 IPC，原文透传
    assert.deepEqual(route.calls.map((c) => c.target), ["http://a.com/x", "https://a.com", "HTTP://A.com"]);
});

test("T-L6: mailto / 非法序列 / 纯锚点 → none，识别在核心、界面静默映射", async () => {
    const route = makeRoute({
        "mailto:a@b.com": { kind: "none" },
        "%E4%ZZ": { kind: "none" },
        "#foo": { kind: "none" },
        "": { kind: "none" },
    });
    for (const href of ["mailto:a@b.com", "%E4%ZZ", "#foo", ""]) {
        const action = await resolveChatLinkAction(href, { route });
        assert.deepEqual(action, { kind: "none" });
    }
    assert.deepEqual(route.calls.map((c) => c.target), ["mailto:a@b.com", "%E4%ZZ", "#foo", ""]);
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
    // MF-4：http(s) 判定经 core 单源 isHttpLink（chatParts 行取件转调，di 方案
    // 拍板「桌面端 src/main 代码可直接 CoreServices.get」），不再内联正则
    assert.ok(src.includes(`CoreServices.get("chatPartsService").isHttpLink(url)`));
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
    // 接线：意图三步单源走 linkRoute 端点（ipcMessagesLinkRoute，R9：识别/探测
    // 都在 main 侧核心）、外跳消费现成 ipcAppOpenExternal、preview 复用
    // openChatWorkspacePreview
    assert.ok(shell.includes("resolveChatLinkAction"));
    assert.ok(shell.includes("route: ipcMessagesLinkRoute, projectId, sessionId"));
    assert.ok(shell.includes("ipcAppOpenExternal(action.url)"));
    assert.ok(shell.includes("openChatWorkspacePreview(action.path)"));
    // not-found：全部候选根未命中弹「{省略路径} 不存在」提示（用户拍板，不再静默无动作；
    // 文案 descriptor 随 linkRoute 响应下发，coreT 解包后进 toast；descriptor 缺档
    // （只剩 IPC 通道失败一途）按原文路径走同一 key 兜底）
    assert.ok(shell.includes("coreT(action.notFoundDescriptor)"));
    assert.ok(shell.includes("label.chat.link_not_found"));
});
