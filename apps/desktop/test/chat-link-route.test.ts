/**
 * T-L6（chat-link-file-nav）：desktop 聊天链接路由测试。
 *
 * - 第一段：chat-link-route 纯函数直测（node:test，mock ipcVfsRead 的
 *   ok / NOT_FOUND 两态；候选根按序探测、命中即止；一切非 ok 按未命中）。
 * - 第二段：源码契约——main.ts 主进程拦截与 MessageList 流式尾巴消费点
 *   接线跨 Electron/React 边界，按仓库静态/源码双轨模式断言。
 * 统一路径模型（vfs-unified-path-rework）：候选根 = 会话 workplace → 项目
 * workplace → 全局 workplace，绝对路径探测（决定 A 的面板口径）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    resolveChatLinkAction,
    type ChatLinkProbeRead,
} from "@/features/chat/chat-link-route";
import type {
    IpcResult,
    VfsReadRequest,
    VfsReadResultDto,
} from "@shared/ipc-types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

function readSrc(...parts: string[]): string {
    return readFileSync(path.join(desktopRoot, ...parts), "utf8");
}

/** ipcVfsRead stub：按绝对 path 分派 ok / 非 ok；calls 记完整请求。 */
function makeVfsRead(
    table: Record<string, "ok" | "VFS_NOT_FOUND" | "VFS_IS_DIRECTORY">,
): ChatLinkProbeRead & { calls: VfsReadRequest[] } {
    const calls: VfsReadRequest[] = [];
    const impl = (async (req: VfsReadRequest): Promise<IpcResult<VfsReadResultDto>> => {
        calls.push(req);
        const outcome = table[req.path] ?? "VFS_NOT_FOUND";
        if (outcome === "ok") {
            return { ok: true, data: { content: "x", version: 1, mtimeMs: 1 } };
        }
        return { ok: false, error: { code: outcome, message: "miss" } };
    }) satisfies ChatLinkProbeRead;
    return Object.assign(impl, { calls });
}

const SESSION_ROOT = "/projects/p1/sessions/s1/workplace";
const PROJECT_ROOT = "/projects/p1/workplace";
const ROOTS = [SESSION_ROOT, PROJECT_ROOT, "/workplace"];

test("T-L6: 会话 workplace 命中 → preview 绝对路径，不再探后续根", async () => {
    const vfsRead = makeVfsRead({ [`${SESSION_ROOT}/续写/chapter.md`]: "ok" });
    const action = await resolveChatLinkAction(
        "%E7%BB%AD%E5%86%99/chapter.md",
        { roots: ROOTS, vfsRead },
    );
    assert.deepEqual(action, {
        kind: "preview",
        path: `${SESSION_ROOT}/续写/chapter.md`,
    });
    // 探测顺序断言：先会话根；命中即止
    assert.equal(vfsRead.calls.length, 1);
    assert.deepEqual(vfsRead.calls[0], { path: `${SESSION_ROOT}/续写/chapter.md` });
});

test("T-L6: 会话根未命中（VFS_NOT_FOUND）→ 继续探项目根命中", async () => {
    const vfsRead = makeVfsRead({ [`${PROJECT_ROOT}/notes/a.md`]: "ok" });
    const action = await resolveChatLinkAction("notes/a.md", {
        roots: ROOTS,
        vfsRead,
    });
    assert.deepEqual(action, {
        kind: "preview",
        path: `${PROJECT_ROOT}/notes/a.md`,
    });
    assert.equal(vfsRead.calls.length, 2);
    assert.equal(vfsRead.calls[0]!.path, `${SESSION_ROOT}/notes/a.md`);
    assert.equal(vfsRead.calls[1]!.path, `${PROJECT_ROOT}/notes/a.md`);
});

test("T-L6: 会话根 VFS_IS_DIRECTORY 按未命中续探项目根，命中后返回 preview", async () => {
    const vfsRead = makeVfsRead({
        [`${SESSION_ROOT}/notes`]: "VFS_IS_DIRECTORY",
        [`${PROJECT_ROOT}/notes`]: "ok",
    });
    // 语义：探测对一切非 ok（NOT_FOUND / IS_DIRECTORY 等）一律按未命中继续
    // 下一根，而非否决整条链——目录目标不是错误，只是「本根没这个文件」。
    const dirTarget = await resolveChatLinkAction("/notes", {
        roots: ROOTS,
        vfsRead,
    });
    assert.deepEqual(dirTarget, {
        kind: "preview",
        path: `${PROJECT_ROOT}/notes`,
    });
    const none = await resolveChatLinkAction("missing.md", {
        roots: ROOTS,
        vfsRead,
    });
    assert.deepEqual(none, { kind: "not-found", path: "/missing.md" });
});

test("T-L6: 全部候选根均未命中 → not-found", async () => {
    const vfsRead = makeVfsRead({});
    const action = await resolveChatLinkAction("/notes", {
        roots: ROOTS,
        vfsRead,
    });
    assert.deepEqual(action, { kind: "not-found", path: "/notes" });
    assert.equal(vfsRead.calls.length, ROOTS.length);
});

test("T-L6: 候选根缺失（无会话上下文）只探其余根", async () => {
    const vfsRead = makeVfsRead({ [`${PROJECT_ROOT}/notes/a.md`]: "ok" });
    const action = await resolveChatLinkAction("notes/a.md", {
        roots: [PROJECT_ROOT],
        vfsRead,
    });
    assert.deepEqual(action, {
        kind: "preview",
        path: `${PROJECT_ROOT}/notes/a.md`,
    });
    assert.equal(vfsRead.calls.length, 1);
});

test("T-L6: http(s)/HTTP 大写 → external，不触发任何探测", async () => {
    const vfsRead = makeVfsRead({});
    for (const href of ["http://a.com/x", "https://a.com", "HTTP://A.com"]) {
        const action = await resolveChatLinkAction(href, {
            roots: ROOTS,
            vfsRead,
        });
        assert.deepEqual(action, { kind: "external", url: href });
    }
    assert.equal(vfsRead.calls.length, 0);
});

test("T-L6: mailto / 非法序列 / 纯锚点 → none", async () => {
    const vfsRead = makeVfsRead({});
    for (const href of ["mailto:a@b.com", "%E4%ZZ", "#foo", ""]) {
        const action = await resolveChatLinkAction(href, {
            roots: ROOTS,
            vfsRead,
        });
        assert.deepEqual(action, { kind: "none" });
    }
    assert.equal(vfsRead.calls.length, 0);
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
    // MF-4：http(s) 判定经 core 单源 isHttpUrl，不再内联正则
    assert.ok(src.includes('ChatLinkResolver.isHttp(url)'));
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
    // 接线：候选根按序（会话 → 项目 → 全局）、探测经 ipcVfsRead、外跳消费现成
    // ipcAppOpenExternal、preview 复用 openChatWorkspacePreview
    assert.ok(shell.includes("resolveChatLinkAction"));
    assert.ok(shell.includes("vfsRead: ipcVfsRead"));
    assert.ok(shell.includes("ipcAppOpenExternal(action.url)"));
    assert.ok(shell.includes("openChatWorkspacePreview(action.path)"));
    // MF-5：生产接线 console.info 日志，兑现 chat-link-route 头注的「探测 miss 留日志」
    assert.ok(
        shell.includes("log: (message, detail) => console.info(message, detail)"),
    );
    // not-found：全部候选根未命中弹「{省略路径} 不存在」提示（用户拍板，不再静默无动作；
    // 文案经 ChatLinkResolver.notFoundMessage 出翻译描述符，coreT 解包后进 toast）
    assert.ok(
        shell.includes(
            "showToast(coreT(ChatLinkResolver.notFoundMessage(action.path)))",
        ),
    );
});
