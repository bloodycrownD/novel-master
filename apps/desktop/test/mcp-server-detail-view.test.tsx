/**
 * MCP 服务器详情页「发起授权」的编排用例：连接状态机随 MCP 重构移除后，授权不再自带后台连接，
 * 也没有连接状态轮询——「发起授权」先静默保存（拿真 id），再走 main 侧 loopback（invoke 挂起至
 * 浏览器授权完成），成功后只回读授权态（oauthStatuses）刷新「已授权」标签，不触发连接或工具刷新。
 * 范式同 fetch-models-modal / search-engines-view：react-alias-hook 统一 react 副本，
 * react-test-renderer 真渲组件，IPC 拦在 window.novelMasterDesktop.invoke。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { afterEach, beforeEach, describe, it } from "node:test";
import TestRenderer, { type ReactTestRenderer, type TestInstance } from "react-test-renderer";
import type { ReactElement } from "react";
import { IPC_CHANNELS, type McpServerDto } from "@shared/ipc-types";
import type { SettingsNavHandle, SettingsViewId } from "@/features/settings/settings-nav";

register(new URL("./react-alias-hook.mjs", import.meta.url), import.meta.url);
const { act } = await import("react");
const { McpServerDetailView } = await import("@/features/settings/McpServerDetailView");
const { settingsTranslator } = await import("@/i18n/settings");

/** OAuth 服务器的配置 fixture（详情页编辑态；authType=oauth 才有「发起授权」区）。 */
const OAUTH_SERVER: McpServerDto = { id: "a", description: "", enabled: true, transportType: "http", url: "https://a.example.com/mcp", authType: "oauth", secretRef: null, settings: { timeoutMs: 120_000 }, tools: {}, createdAtMs: 100, updatedAtMs: 100 };

type InvokeCall = { readonly channel: string; readonly payload: unknown };
type Invoke = (channel: string, payload: unknown) => Promise<unknown>;

/**
 * 允许的 IPC 面：未知 channel 直接失败（防止 UI 打错通道被静默放过）。连接状态机移除后，
 * connect / serverStatuses 通道已不存在，refreshTools 也不在授权腿里——这三者一旦被打来即判失败。
 */
const ALLOWED_CHANNELS = new Set<string>([IPC_CHANNELS.MCP_LIST_SERVERS, IPC_CHANNELS.MCP_SAVE_SERVER, IPC_CHANNELS.MCP_TOOL_LIST, IPC_CHANNELS.MCP_OAUTH_START, IPC_CHANNELS.MCP_OAUTH_STATUSES]);

/** 按 channel 路由的 IPC 假实现（授权腿直接成功，授权态回「已授权」）。 */
function makeInvoke(calls: InvokeCall[]): Invoke {
    return (channel, payload) => {
        calls.push({ channel, payload });
        if (!ALLOWED_CHANNELS.has(channel)) return Promise.reject(new Error(`测试未预期的 IPC channel: ${channel}`));
        if (channel === IPC_CHANNELS.MCP_LIST_SERVERS) return Promise.resolve({ ok: true, data: [OAUTH_SERVER] });
        if (channel === IPC_CHANNELS.MCP_TOOL_LIST) return Promise.resolve({ ok: true, data: [] });
        if (channel === IPC_CHANNELS.MCP_OAUTH_STATUSES) return Promise.resolve({ ok: true, data: { a: true } });
        if (channel === IPC_CHANNELS.MCP_SAVE_SERVER) return Promise.resolve({ ok: true, data: { serverId: OAUTH_SERVER.id } });
        if (channel === IPC_CHANNELS.MCP_OAUTH_START) return Promise.resolve({ ok: true, data: { authorizeUrl: "https://auth.example.com/authorize" } });
        return Promise.resolve({ ok: true, data: undefined });
    };
}

/** 挂全局 window.novelMasterDesktop，返回还原函数。 */
function mockWindow(invoke: Invoke): () => void {
    const g = globalThis as unknown as { window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    g.window = { novelMasterDesktop: { invoke } };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    return () => {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    };
}

type NavFixture = { readonly handle: SettingsNavHandle; readonly state: { editingMcpServerId?: string } };

/** nav fixture：navState 为可变普通对象（详情页据此定位 server，保存后写回真 id）。 */
function makeNav(editingMcpServerId: string): NavFixture {
    const state: { editingMcpServerId?: string } = { editingMcpServerId };
    return { handle: { push: () => undefined, pop: () => undefined, navState: state, dirtyViews: new Set<SettingsViewId>() }, state };
}

/** 递归收集节点文本（host 节点 children 为字符串或嵌套节点）。 */
function textOf(node: TestInstance): string {
    let out = "";
    for (const child of node.children ?? []) {
        out += typeof child === "string" ? child : textOf(child);
    }
    return out;
}

function findButtonByText(root: TestInstance, text: string): TestInstance | undefined {
    return root.findAll((node) => node.type === "button" && textOf(node).trim() === text).at(0);
}

/** 调节点上的事件处理器。 */
function invokeProp(node: TestInstance, name: string, ...args: unknown[]): void {
    const handler = node.props[name];
    assert.equal(typeof handler, "function", `节点缺少 ${name} 处理器`);
    (handler as (...rest: unknown[]) => void)(...args);
}

/** 等几轮宏任务，让 act 内的 IPC promise 链与 setState 全部落定。 */
async function settle(): Promise<void> {
    for (let round = 0; round < 4; round += 1) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
}

/** 挂载并等首轮读库（effect → reload）落定。 */
async function mount(element: ReactElement): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = TestRenderer.create(element);
    });
    await settle();
    if (renderer == null) throw new Error("渲染失败");
    return renderer;
}

function callsOf(calls: readonly InvokeCall[], channel: string): InvokeCall[] {
    return calls.filter((call) => call.channel === channel);
}

let restoreWindow: (() => void) | undefined;
let mounted: ReactTestRenderer[] = [];

beforeEach(() => {
    mounted = [];
});

afterEach(async () => {
    // 卸载也会触发 effect 清理与 setState，放进 act 内避免 act 警告
    await act(async () => {
        for (const renderer of mounted) renderer.unmount();
    });
    restoreWindow?.();
    restoreWindow = undefined;
});

describe("MCP 服务器详情页 · 发起授权只更新授权态", () => {
    it("授权成功后界面不连不刷新：oauthStart 成功返回后只回读授权态，连接/刷新通道一个不打", async () => {
        const calls: InvokeCall[] = [];
        restoreWindow = mockWindow(makeInvoke(calls));
        const nav = makeNav("a");
        const renderer = await mount(<McpServerDetailView nav={nav.handle} />);
        mounted.push(renderer);
        const authorizeButton = findButtonByText(renderer.root, settingsTranslator({ key: "settings.mcp.detail.reauthorize.desktop" }));
        assert.ok(authorizeButton != null, "OAuth 区缺少「发起授权」按钮");
        await act(async () => {
            invokeProp(authorizeButton as TestInstance, "onClick");
        });
        await settle();
        const starts = callsOf(calls, IPC_CHANNELS.MCP_OAUTH_START);
        assert.equal(starts.length, 1, "oauthStart 只调一次");
        assert.deepEqual(starts[0]?.payload, { serverId: "a" }, "授权对象是当前 server");
        // 连接状态机移除后没有 connect / serverStatuses 通道；授权腿也不打 refreshTools——
        // 打来的任何非允许通道都会被 makeInvoke 拒绝，这里再显式核一遍调用面只含当前五通道。
        const unexpected = calls.filter((call) => !ALLOWED_CHANNELS.has(call.channel));
        assert.deepEqual(unexpected, [], "授权腿不打连接 / 刷新通道（连接状态机已移除）");
        // 成功后回读授权态：oauthStart 之后至少有一次 oauthStatuses（刷新「已授权」标签）。
        const statuses = callsOf(calls, IPC_CHANNELS.MCP_OAUTH_STATUSES);
        assert.ok(statuses.length >= 1, "授权成功后回读授权态");
        assert.ok(calls.indexOf(statuses.at(-1) as InvokeCall) > calls.indexOf(starts[0] as InvokeCall), "授权态回读发生在 oauthStart 成功之后");
    });
});