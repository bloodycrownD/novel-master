/**
 * MCP 配置 handler 单测（mcp-connect-model T-D 组为主）：不拉真实 runtime——loader hook
 * （mcp-handlers-mock-hook.mjs）把 desktop-runtime-singleton 重定向到内存 mock
 * （mcp-handlers-mock-runtime.ts：密钥表 / 配置表 / agent 注册表 / 连接管理器全可断言），
 * 聚焦 saveServer 的编排与回滚顺序（bearer 写入时机、换 ID 回滚）、进页连接与测试连接
 * 的接线（connect / connectUnconnected）、toolList 只读缓存，以及 OAuth 授权成功后的
 * 缓存作废（处理器不连，连接由界面编排）；每工具启停的读写保留回归覆盖。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import type { McpServerConfig, McpServerStatus, McpToolSnapshot } from "@novel-master/core/model/mcp";
import { Result } from "@novel-master/core/common";
import { makeConnectionManager, makeRuntime, makeSecretStore, runtimeHolder, type MockConnectionManager, type MockRuntime, type MockSecretStore } from "./mcp-handlers-mock-runtime.js";

// 必须在动态 import handler 之前注册 hook，否则真实单例已加载、mock 不生效。
register(new URL("./mcp-handlers-mock-hook.mjs", import.meta.url), import.meta.url);

const { Mcp } = await import("../src/main/ipc/handlers/mcp.js");

/** bearer 鉴权的 http server 配置（handler 归一后的存储形态；明文只在 SKSP，配置只带 ref）。 */
function bearerServer(id: string): McpServerConfig {
    return { id, description: "", enabled: true, transport: { type: "http", url: `http://${id}.example.com/mcp` }, timeoutMs: 120_000, auth: { type: "bearer", secretRef: `mcp/${id}/bearer` } };
}

/** 装配 runtime + 换 ID 场景（旧 server + 旧密钥），返回各 mock 便于断言。 */
function setupRename(oldToken: string | null): { runtime: MockRuntime; secretStore: MockSecretStore; connectionManager: MockConnectionManager } {
    const initial: Record<string, string> = oldToken == null ? {} : { "mcp/old/bearer": oldToken };
    const secretStore = makeSecretStore(initial);
    const runtime = makeRuntime({ secretStore, servers: [bearerServer("old")] });
    runtimeHolder.current = runtime;
    return { runtime, secretStore, connectionManager: runtime.mcp.connectionManager };
}

/** 配置存储断言读口：list 失败直接判失败（不弱化断言），成功回服务器 ID 列表。 */
async function serverIds(store: MockRuntime["configStore"]): Promise<readonly string[]> {
    const listed = await store.list();
    if (!listed.ok) throw new Error(`配置存储读取失败: ${listed.error.message}`);
    return listed.value.map((server) => server.id);
}

describe("MCP saveServer 编排（T-MH1 / T-D2 / T-D6 / 换 ID 回滚）", () => {
    it("T-MH1：create 撞名被拒时 bearer 按旧值写回（已有同名 server 的密钥原样保留）", async () => {
        const secretStore = makeSecretStore({ "mcp/a/bearer": "existing-token" });
        runtimeHolder.current = makeRuntime({ secretStore, servers: [bearerServer("a")] });
        const res = await Mcp.saveServer({ id: "a", create: true, description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "bearer", bearerToken: "sneaky-token" });
        assert.equal(res.ok, false, "撞名 create 应被拒绝");
        assert.deepEqual(secretStore.calls.sets, [{ ref: "mcp/a/bearer", value: "sneaky-token" }, { ref: "mcp/a/bearer", value: "existing-token" }], "先写 bearer 再落库：create 失败时按旧值写回");
        assert.equal(secretStore.peek("mcp/a/bearer"), "existing-token", "已有 server 的密钥不被覆盖");
    });

    it("T-MH2：换 ID 成功——配置改名、旧密钥随迁且用户新填的 bearer 覆盖新 ref", async () => {
        const { runtime, secretStore } = setupRename("old-token");
        const res = await Mcp.saveServer({ id: "new", previousId: "old", description: "新描述", transportType: "http", url: "http://new.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, true);
        if (res.ok) assert.equal(res.data.serverId, "new");
        assert.deepEqual(await serverIds(runtime.configStore), ["new"], "配置原位换名");
        assert.equal(secretStore.peek("mcp/new/bearer"), "user-token", "旧密钥随迁后用户新填值覆盖（搬家旧值不盖新输入）");
        assert.equal(secretStore.peek("mcp/old/bearer"), undefined, "旧 ref 清除");
    });

    it("T-MH3：rename 失败（新 ID 撞已有 server）时不写 bearer、配置不动", async () => {
        const secretStore = makeSecretStore();
        const runtime = makeRuntime({ secretStore, servers: [bearerServer("old"), bearerServer("taken")] });
        runtimeHolder.current = runtime;
        const res = await Mcp.saveServer({ id: "taken", previousId: "old", description: "", transportType: "http", url: "http://taken.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, false, "撞名 rename 应整体报错");
        assert.deepEqual(await serverIds(runtime.configStore), ["old", "taken"], "配置未动");
        assert.equal(secretStore.calls.sets.length, 0, "失败路径不写任何密钥");
    });

    it("T-MH4：换 ID 时 bearer 写入失败回滚——配置按旧配置改回旧 ID，新 ref 不留半提交密钥", async () => {
        const { runtime, secretStore } = setupRename(null);
        secretStore.armSetFailure(new Error("SKSP 写入失败"));
        const res = await Mcp.saveServer({ id: "new", previousId: "old", description: "", transportType: "http", url: "http://new.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, false, "bearer 写入失败应整体报错");
        const ids = await serverIds(runtime.configStore);
        assert.deepEqual(ids, ["old"], "配置迁回旧 ID");
        assert.equal(ids[0], "old", "旧配置内容未被覆盖");
        assert.equal(secretStore.peek("mcp/new/bearer"), undefined, "新 ref 不留半提交密钥");
    });

    it("T-D2：saveServer 只保存：启用、停用都不发起连接，只作废缓存（存完要不要连由界面决定）", async () => {
        const runtime = makeRuntime({ servers: [bearerServer("a")] });
        runtimeHolder.current = runtime;
        const connectionManager = runtime.mcp.connectionManager;
        await Mcp.saveServer({ id: "a", description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "none", enabled: true });
        await Mcp.saveServer({ id: "a", description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "none", enabled: false });
        assert.deepEqual(connectionManager.calls.connect, [], "保存处理器不发起连接");
        assert.deepEqual(connectionManager.calls.invalidated, ["a", "a"], "每次保存都作废该服务器缓存");
    });

    it("T-D2b：connect 处理器对指定 server 连接一次并原样返回管理器的状态", async () => {
        const manager = makeConnectionManager();
        const failed: McpServerStatus = { serverId: "a", state: "failed", failure: { kind: "network", action: "retry", detail: "ECONNREFUSED" } };
        manager.connect = async (serverId) => {
            manager.calls.connect.push(serverId);
            return failed;
        };
        runtimeHolder.current = makeRuntime({ connectionManager: manager, servers: [bearerServer("a")] });
        const res = await Mcp.connect({ serverId: "a" });
        assert.equal(res.ok, true);
        if (res.ok) assert.deepEqual(res.data, failed);
        assert.deepEqual(manager.calls.connect, ["a"], "只连一次");
    });

    it("T-D6：saveServer 以停用状态保存 → 仍调 invalidate，不调 connect（缓存清空由 invalidate 保证）", async () => {
        const runtime = makeRuntime({ servers: [bearerServer("a")] });
        runtimeHolder.current = runtime;
        const connectionManager = runtime.mcp.connectionManager;
        const res = await Mcp.saveServer({ id: "a", description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "none", enabled: false });
        assert.equal(res.ok, true);
        assert.deepEqual(connectionManager.calls.invalidated, ["a"], "停用保存仍作废该服务器缓存");
        assert.deepEqual(connectionManager.calls.connect, [], "停用保存不发起连接");
    });
});

describe("MCP 进页连接 / 工具清单 / OAuth（T-D1 / T-D3 / T-D5）", () => {
    it("T-D1：connectUnconnected 处理器在管理器挂起期间不返回，结束后返回成功、不 reject", async () => {
        // executor 同步执行保证赋值：definite assignment 标注「闭包保证赋值」的契约。
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const manager = makeConnectionManager();
        manager.connectUnconnected = () => gate;
        runtimeHolder.current = makeRuntime({ connectionManager: manager });
        const pending = Mcp.connectUnconnected();
        let settled = false;
        const probe = pending.then(() => {
            settled = true;
        });
        // 宏任务一拍让 handler 走到 await gate（fake 永不自行 resolve）。
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(settled, false, "管理器挂起期间处理器不返回");
        release();
        await probe;
        const res = await pending;
        assert.equal(res.ok, true, "结束后返回成功（管理器永不 reject）");
    });

    it("T-D3：toolList 只读缓存，不触发任何连接请求", async () => {
        const cached: readonly McpToolSnapshot[] = [
            { serverId: "a", toolName: "toolA", toolDescription: "第一个工具" },
            { serverId: "b", toolName: "other" },
        ];
        const manager = makeConnectionManager(cached);
        runtimeHolder.current = makeRuntime({ connectionManager: manager, servers: [bearerServer("a")] });
        const res = await Mcp.toolList({ serverId: "a" });
        assert.equal(res.ok, true);
        if (res.ok) assert.deepEqual(res.data.map((row) => row.toolName), ["toolA"], "只含目标 server 的缓存工具");
        assert.deepEqual([manager.calls.serverTools, manager.calls.cached], [1, 0], "行清单走详情页读取面 serverTools，不走带过滤的装配读取面 cachedTools");
        assert.deepEqual(manager.calls.connect, [], "不发起显式连接");
        assert.equal(manager.calls.connectUnconnected, 0, "不发起进页连接轮");
    });

    it("T-D5：oauthStart 只做授权：成功后作废旧缓存即返回，不发起连接（连接由界面编排）", async () => {
        const manager = makeConnectionManager();
        // fake 授权双入口：start 在拿到 redirectUrl 后模拟浏览器跳回（loopback 收到 /callback 即收口），
        // handleCallback 成功并作废旧缓存（核心目标态：授权成功的作废在回调成员内部）——授权腿全程不碰真实网络。
        const runtime = makeRuntime({
            servers: [bearerServer("a")],
            connectionManager: manager,
            mcpOAuth: {
                start: async (_serverId, redirectUrl) => {
                    void fetch(`${redirectUrl}?code=auth-code&state=a`).catch(() => undefined);
                    return Result.ok({ authorizeUrl: redirectUrl });
                },
                handleCallback: async (serverId) => {
                    manager.invalidate(serverId);
                    return Result.ok(undefined);
                },
            },
        });
        runtimeHolder.current = runtime;
        const res = await Mcp.oauthStart({ serverId: "a" });
        assert.equal(res.ok, true, "授权成功即返回成功");
        assert.deepEqual(manager.calls.invalidated, ["a"], "授权成功先作废旧缓存");
        assert.deepEqual(manager.calls.connect, [], "处理器不发起连接——授权后的连接由界面另调 connect 编排");
    });
});

describe("MCP 每工具启停（mcp-support D4，与移动端对齐）", () => {
    it("T-MH6：toolList 按 server 过滤并从禁用表取 disabled；setToolDisabled 写后生效", async () => {
        const cached: readonly McpToolSnapshot[] = [
            { serverId: "a", toolName: "toolA", toolDescription: "第一个工具" },
            { serverId: "a", toolName: "toolB" },
            { serverId: "b", toolName: "other" },
        ];
        runtimeHolder.current = makeRuntime({ connectionManager: makeConnectionManager(cached) });
        const before = await Mcp.toolList({ serverId: "a" });
        assert.equal(before.ok, true);
        if (before.ok) {
            assert.deepEqual(before.data.map((row) => ({ toolName: row.toolName, disabled: row.disabled })), [{ toolName: "toolA", disabled: false }, { toolName: "toolB", disabled: false }], "只含目标 server 的工具，初始全部启用");
            assert.equal(before.data[0]?.toolDescription, "第一个工具", "描述透传");
        }
        const written = await Mcp.setToolDisabled({ serverId: "a", toolName: "toolB", disabled: true });
        assert.equal(written.ok, true);
        const after = await Mcp.toolList({ serverId: "a" });
        assert.equal(after.ok, true);
        if (after.ok) {
            assert.deepEqual(after.data.map((row) => row.disabled), [false, true], "写入后 disabled 反映禁用表");
        }
    });
});
