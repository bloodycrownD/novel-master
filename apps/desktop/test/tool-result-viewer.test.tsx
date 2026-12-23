/**
 * 工具卡片「结果阅读」链路（T-TR 组）：
 * - toolResultViewFor 判定纯函数（通用兜底：正文非空即产载荷，无工具集合）
 * - ToolCallCard 渲染分支（专属跳转优先，兜底阅读可点 + 提示文案 + aria-label）
 * - ToolResultViewOverlay 展示层（标题 + 正文 + 关闭）
 *
 * ToolCallCard 的文件路径经端点异步拉取、skill 跳转引用优先取 DTO 的 tool.skillRef
 *（缺省才走端点兜底），static render 不跑 effect 拿不到状态——渲染用例统一 react-test-renderer
 * + act 范式（metrics-detail-popover.test.tsx 同款）：react-alias-hook 把本文件
 * 动态导入子树的 react 统一到根副本（组件与 renderer 必须同一份 react，组件与
 * react-dom/server 亦然，故全部动态导入），mock 拦在 window.novelMasterDesktop.
 * invoke（ipc client 底层出口）按 channel 路由。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import type { ReactTestRenderer } from "react-test-renderer";
import { ToolResultViews } from "@novel-master/core/model/chat/presentation/tool-result-view";
import type { ToolResultBlock } from "@novel-master/core/model/message";
import type { ChatMessageDto } from "@shared/ipc-types";
import { buildChatListItems, type ToolCallView } from "@/features/chat/message-blocks";

// 见文件头注释：先注册钩子，再动态导入 act 与组件（统一根 react 副本）。
register(new URL("./react-alias-hook.mjs", import.meta.url));
const { act } = await import("react");
const TestRenderer = (await import("react-test-renderer")).default;
const { ToolCallCard } = await import("@/features/chat/ToolCallCard");
const { ToolResultViewOverlay, toolResultViewFor } = await import(
    "@/features/chat/ToolResultViewer"
);

function makeTool(overrides: Partial<ToolCallView>): ToolCallView {
    return {
        toolUseId: "tu-1",
        name: "search",
        input: { query: "x" },
        status: "success" as const,
        ...overrides,
    };
}

/** 递归收集节点文本。 */
function collectText(node: { children?: unknown }): string {
    let out = "";
    for (const child of (node.children as unknown[]) ?? []) {
        if (typeof child === "string") {
            out += child;
        } else if (child != null && typeof child === "object" && "children" in child) {
            out += collectText(child as { children?: unknown });
        }
    }
    return out;
}

/**
 * 挂全局 window.novelMasterDesktop（invoke 按 channel 断言形态），返回还原函数。
 * 缺省 invoke 对所有通道回 not-ok：toolCardPath / skillToolRefs 均解析失败 →
 * filePath / fallbackSkillRef 保持 null，组件走「结果阅读兜底」分支（无专属
 * 跳转通道时的守卫场景，与 T-TR4~6b 的断言对象一致）。
 */
function mockWindow(
    invoke: (channel: string, payload: unknown) => Promise<unknown> = async () => ({ ok: false, data: null }),
): () => void {
    const g = globalThis as unknown as {
        window?: unknown;
        IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    g.window = { novelMasterDesktop: { invoke } };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    return () => {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    };
}

/** act 内真渲 ToolCallCard（effect 在 act flush 中落地）。 */
async function mountCard(element: React.ReactElement): Promise<ReactTestRenderer> {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(element);
    });
    return renderer;
}

test("T-TR1: toolResultViewFor — 任意工具 + 非空正文 → {title, content}（通用兜底，无集合）", () => {
    assert.deepEqual(toolResultViewFor({ name: "search", resultContent: "结果正文" }), {
        title: "search",
        content: "结果正文",
    });
    assert.deepEqual(toolResultViewFor({ name: "fs", resultContent: "entries…" }), {
        title: "fs",
        content: "entries…",
    });
    assert.deepEqual(toolResultViewFor({ name: "agent", resultContent: "list 输出" }), {
        title: "agent",
        content: "list 输出",
    });
});

test("T-TR2: toolResultViewFor — 专属跳转工具也产阅读载荷（read/task 不除外）", () => {
    // 兜底载荷对 read/task 同样产出；专属跳转优先由 ToolCallCard 的
    // 优先级链保证（见 T-TR8），本函数不做集合拦截。
    assert.deepEqual(toolResultViewFor({ name: "read", resultContent: "正文" }), {
        title: "read",
        content: "正文",
    });
    assert.deepEqual(toolResultViewFor({ name: "task", resultContent: "子会话摘要" }), {
        title: "task",
        content: "子会话摘要",
    });
});

test("T-TR3: toolResultViewFor — 空串/纯空白/缺失正文 → undefined（无结果可读）", () => {
    assert.equal(toolResultViewFor({ name: "curl", resultContent: "" }), undefined);
    assert.equal(toolResultViewFor({ name: "curl", resultContent: "   " }), undefined);
    assert.equal(toolResultViewFor({ name: "curl" }), undefined);
});

test("T-TR3b: toolResultViewFor — content 空串但 summary 有信息 → 用 summary（fs 空目录/glob 0 paths 真机实锤）", () => {
    assert.deepEqual(
        toolResultViewFor({ name: "fs", resultContent: "", summary: "0 entries" }),
        { title: "fs", content: "0 entries" },
    );
    assert.deepEqual(
        toolResultViewFor({ name: "glob", summary: "0 paths" }),
        { title: "glob", content: "0 paths" },
    );
    // 两者皆空 → 不可点
    assert.equal(
        toolResultViewFor({ name: "fs", resultContent: "", summary: "" }),
        undefined,
    );
});

test("T-TR4: ToolCallCard — search 带结果渲染可点 button + 「点击查看 · 结果」+ aria-label", async () => {
    const restore = mockWindow();
    try {
        const renderer = await mountCard(<ToolCallCard tool={makeTool({ resultContent: "结果正文" })} />);
        const button = renderer.root.findByType("button");
        assert.match(collectText(button), /点击查看 · 结果/);
        assert.match(String(button.props["aria-label"]), /查看工具结果 search/);
    } finally {
        restore();
    }
});

test("T-TR5: ToolCallCard — 无结果正文渲染不可点 div（无提示行）", async () => {
    const restore = mockWindow();
    try {
        const renderer = await mountCard(<ToolCallCard tool={makeTool({})} />);
        // 无 button（不可点），提示行不出现
        assert.throws(() => renderer.root.findByType("button"));
        assert.doesNotMatch(collectText(renderer.root), /点击查看/);
    } finally {
        restore();
    }
});

test("T-TR6: ToolCallCard — glob 带结果同样可点（兜底全员生效）", async () => {
    const restore = mockWindow();
    try {
        const renderer = await mountCard(
            <ToolCallCard tool={makeTool({ name: "glob", resultContent: "a.md\nb.md" })} />,
        );
        renderer.root.findByType("button");
        assert.match(collectText(renderer.root), /点击查看 · 结果/);
    } finally {
        restore();
    }
});

test("T-TR6b: ToolCallCard — fs 带结果可点（无专属跳转的典型兜底对象）", async () => {
    const restore = mockWindow();
    try {
        const renderer = await mountCard(
            <ToolCallCard
                tool={makeTool({ name: "fs", input: { action: "ls", path: "/foo" }, resultContent: "目录列表" })}
            />,
        );
        renderer.root.findByType("button");
        assert.match(collectText(renderer.root), /点击查看 · 结果/);
    } finally {
        restore();
    }
});

test("T-TR8: ToolCallCard — read 带结果且挂了 onOpenFile 时仍优先跳文件（专属跳转优先于兜底）", async () => {
    // invoke 按 channel 路由返回解析路径（toolCardPath 端点解析 /notes/a.md）。
    // 守卫对象不变：专属文件跳转优先于结果阅读兜底（优先级链）。
    const g = globalThis as unknown as { window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    g.window = {
        novelMasterDesktop: {
            invoke: async (channel: string) => {
                if (channel === "nm:messages/toolCardPath") {
                    return { ok: true, data: "/notes/a.md" };
                }
                // skillToolRefs 兜底解析：无 ref 槽位返回空表。
                return { ok: true, data: [] };
            },
        },
    };
    g.IS_REACT_ACT_ENVIRONMENT = true;

    try {
        const renderer = await mountCard(
            <ToolCallCard
                tool={makeTool({
                    name: "read",
                    input: { path: "/notes/a.md" },
                    resultContent: "文件正文…",
                })}
                onOpenFile={() => undefined}
            />,
        );
        const button = renderer.root.findByType("button");
        const ariaLabel = String(button.props["aria-label"]);
        // aria-label 是「打开文件」而非「查看工具结果」——优先级链未被兜底顶掉
        assert.match(ariaLabel, /打开文件 \/notes\/a\.md/);
        assert.doesNotMatch(ariaLabel, /查看工具结果/);
    } finally {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
});

test("T-TR7: ToolResultViewOverlay — 渲染标题、正文与关闭按钮", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <ToolResultViewOverlay
                target={{ title: "search", content: "第 1 行结果\n第 2 行结果" }}
                onClose={() => undefined}
            />,
        );
    });
    const text = collectText(renderer.root);
    assert.match(text, /search/);
    assert.match(text, /第 1 行结果/);
    assert.match(text, /第 2 行结果/);
    assert.match(text, /关闭/);
});

test("T-TR9: toolResultViewFor — 带 input → 载荷带 inputJson（原文 pretty JSON）", () => {
    const detail = toolResultViewFor({
        name: "curl",
        input: { url: "https://example.com", method: "POST" },
        resultContent: "HTTP 200",
    });
    assert.deepEqual(detail, {
        title: "curl",
        content: "HTTP 200",
        inputJson: JSON.stringify(
            { url: "https://example.com", method: "POST" },
            null,
            2,
        ),
    });
});

test("T-TR9b: toolResultViewFor — 无 input → 不带 inputJson 字段", () => {
    assert.deepEqual(toolResultViewFor({ name: "search", resultContent: "结果" }), {
        title: "search",
        content: "结果",
    });
    // ToolCallView.input 是必有字段，但入参在真实载荷里仍可能缺失（老消息 /
    // 流式未拼齐）：这时载荷退回纯结果形态，Modal 也只渲染结果区块。
    assert.deepEqual(
        toolResultViewFor({ name: "search", input: undefined, resultContent: "结果" }),
        { title: "search", content: "结果" },
    );
});

test("T-TR9c: toolResultViewFor — input stringify 抛（循环引用）→ 只退结果，不崩", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.deepEqual(
        toolResultViewFor({ name: "custom", input: cyclic, resultContent: "结果" }),
        { title: "custom", content: "结果" },
    );
});

test("T-TR10: ToolResultViewOverlay — 带 inputJson → 「入参」+「结果」两段（入参在前）", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <ToolResultViewOverlay
                target={{
                    title: "curl",
                    content: "HTTP 200 OK",
                    inputJson: '{\n  "url": "https://example.com"\n}',
                }}
                onClose={() => undefined}
            />,
        );
    });
    const text = collectText(renderer.root);
    assert.match(text, /入参/);
    assert.match(text, /结果/);
    assert.match(text, /"url": "https:\/\/example\.com"/);
    assert.match(text, /HTTP 200 OK/);
    // 入参区块必须排在结果之前（阅读顺序：先看发了什么，再看回了什么）。
    // 文本树不含 aria-label 属性，「结果」二字只会命中 label 文本，顺序断言成立。
    const inputAt = text.indexOf("入参");
    const resultAt = text.indexOf("结果");
    assert.ok(inputAt >= 0 && resultAt >= 0 && inputAt < resultAt, `入参 label @${inputAt}，结果 label @${resultAt}`);
});

test("T-TR10b: ToolResultViewOverlay — 无 inputJson → 只渲染结果区块，无「入参」标签", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <ToolResultViewOverlay
                target={{ title: "search", content: "结果正文" }}
                onClose={() => undefined}
            />,
        );
    });
    const text = collectText(renderer.root);
    assert.doesNotMatch(text, /入参/);
    assert.match(text, /结果正文/);
});

test("T-UI2: ToolCallCard — task 带 subagentSessionId 时点击跳转子会话", async () => {
    const opened: string[] = [];
    const restore = mockWindow();
    try {
        const renderer = await mountCard(
            <ToolCallCard
                tool={makeTool({ name: "task", input: { description: "调查" }, resultContent: "done", subagentSessionId: "sub-1" })}
                onOpenSubagentSession={(sessionId) => opened.push(sessionId)}
            />,
        );
        const button = renderer.root.findByType("button");
        assert.match(String(button.props["aria-label"]), /sub-1/);
        await act(async () => {
            button.props.onClick();
        });
        assert.deepEqual(opened, ["sub-1"]);
    } finally {
        restore();
    }
});

test("T-UI2: ToolCallCard — task 被用户停掉（error 样式）仍可点跳子会话", async () => {
    const opened: string[] = [];
    const restore = mockWindow();
    try {
        const renderer = await mountCard(
            <ToolCallCard
                tool={makeTool({ name: "task", input: { description: "调查" }, status: "error", summary: "用户停止", resultContent: "子会话被中断", subagentSessionId: "s1" })}
                onOpenSubagentSession={(sessionId) => opened.push(sessionId)}
            />,
        );
        const button = renderer.root.findByType("button");
        assert.ok(String(button.props.className).split(" ").includes("tool-call-card--error"));
        assert.match(collectText(button), /用户停止/);
        assert.match(String(button.props["aria-label"]), /s1/);
        await act(async () => {
            button.props.onClick();
        });
        assert.deepEqual(opened, ["s1"]);
    } finally {
        restore();
    }
});

test("T-UI2: ToolCallCard — skill 跳转优先用 DTO skillRef（真实输入/结果形状），点击触发技能详情跳转", async () => {
    const g = globalThis as unknown as { window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    const events: { readonly type?: string; readonly detail?: unknown }[] = [];
    const invokedChannels: string[] = [];
    g.window = {
        novelMasterDesktop: {
            invoke: async (channel: string) => {
                invokedChannels.push(channel);
                if (channel === "nm:messages/skillToolRefs") {
                    // 端点兜底故意回另一份引用：卡片必须优先使用 DTO 的 skillRef。
                    return { ok: true, data: [{ domain: "global", name: "fallback" }] };
                }
                return { ok: false, data: null };
            },
        },
        dispatchEvent: (event: { readonly type?: string; readonly detail?: unknown }) => {
            events.push(event);
            return true;
        },
    };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    try {
        const resultBlock: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-skill",
            tool: "skill",
            result: { ok: true, value: { action: "load", domain: "project", projectId: "p1", name: "demo", path: "SKILL.md", content: "技能正文", version: 1, truncated: false } },
        };
        const view = ToolResultViews.from(resultBlock);
        const messages: ChatMessageDto[] = [
            {
                id: "a1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                hidden: false,
                createdAtMs: 1,
                bodyText: "",
                contentBlocks: [{ type: "tool_use", id: "tu-skill", name: "skill", input: { name: "demo" } }],
            },
            {
                id: "u1",
                sessionId: "s1",
                seq: 2,
                role: "user",
                hidden: false,
                createdAtMs: 2,
                bodyText: "",
                contentBlocks: [
                    {
                        type: "tool_result",
                        toolUseId: "tu-skill",
                        tool: "skill",
                        ok: view.ok,
                        text: view.text,
                        ...(view.summary !== undefined ? { summary: view.summary } : {}),
                        ...(view.skillRef !== undefined ? { skillRef: view.skillRef } : {}),
                    },
                ],
            },
        ];
        const item = buildChatListItems(messages)[0];
        assert.equal(item?.kind, "message");
        if (item?.kind !== "message") return;
        const tool = item.tools[0];
        assert.ok(tool != null);
        assert.deepEqual(tool.skillRef, { domain: "project", projectId: "p1", name: "demo" });
        const renderer = await mountCard(<ToolCallCard tool={tool} />);
        const button = renderer.root.findByType("button");
        assert.match(String(button.props["aria-label"]), /查看技能 demo/);
        assert.match(collectText(button), /点击查看 · 技能/);
        await act(async () => {
            button.props.onClick();
        });
        assert.equal(events.length, 1);
        assert.equal(events[0]?.type, "open-settings-view");
        assert.deepEqual(events[0]?.detail, { view: "skillDetail", skillRef: { domain: "project", projectId: "p1", name: "demo" } });
        assert.ok(!invokedChannels.includes("nm:messages/skillToolRefs"), "DTO 已带 skillRef 时不应再走 skillToolRefs 端点");
    } finally {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
});
