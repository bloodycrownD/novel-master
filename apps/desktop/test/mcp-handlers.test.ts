/**
 * MCP 配置 handler 单测：不拉真实 runtime——loader hook（mcp-handlers-mock-hook.mjs）把
 * desktop-runtime-singleton 重定向到内存 mock（mcp-handlers-mock-runtime.ts：内存 SQLite 核心
 * 服务 + 密钥表间谍，OAuth 流程可换假件），聚焦 saveServer 的三分支（新建 insert / 改配置
 * updateByParams / 换编号 renameById）与令牌写入时机（行先写、令牌后写）、保存只落配置不拉工具、
 * toolList 直读服务器行 tools（不联网）、每工具启停读写，以及 OAuth 授权经 loopback 回调收口
 * （处理器不连、不刷新——连接状态机随 MCP 重构移除，授权成功只存令牌）。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import { McpSecretRefs, McpServer } from "@novel-master/core/model/mcp";
import { makeOAuthManager, makeRuntime, makeSecretStore, runtimeHolder, type MockRuntime, type MockSecretStore } from "./mcp-handlers-mock-runtime.js";

// 必须在动态 import handler 之前注册 hook，否则真实单例已加载、mock 不生效。
register(new URL("./mcp-handlers-mock-hook.mjs", import.meta.url), import.meta.url);

const { Mcp } = await import("../src/main/ipc/handlers/mcp.js");

/** bearer 鉴权的 http server 配置（标准存储形态；明文只在密钥表，配置只带 ref）。 */
function bearerServer(id: string): McpServer {
    return new McpServer(id, "", true, "http", `http://${id}.example.com/mcp`, "bearer", McpSecretRefs.bearer(id), { timeoutMs: 120_000 }, {}, 100, 100);
}

/** oauth 鉴权的 http server 配置（secretRef 为空；授权态存 settings.oauth，由授权流程写）。 */
function oauthServer(id: string): McpServer {
    return new McpServer(id, "", true, "http", `https://${id}.example.com/mcp`, "oauth", null, { timeoutMs: 120_000 }, {}, 100, 100);
}

/** 装配 runtime + 换 ID 场景（旧 server + 旧密钥），返回各 mock 便于断言。 */
async function setupRename(oldToken: string | null): Promise<{ runtime: MockRuntime; secretStore: MockSecretStore }> {
    const secretStore = makeSecretStore();
    const runtime = await makeRuntime({ secretStore, servers: [bearerServer("old")], secrets: oldToken == null ? {} : { "mcp/old/bearer": oldToken } });
    runtimeHolder.current = runtime;
    return { runtime, secretStore };
}

/** 配置行断言读口：queryByParams 失败直接判失败（不弱化断言），成功回服务器 ID 列表。 */
async function serverIds(runtime: MockRuntime): Promise<readonly string[]> {
    const listed = await runtime.mcpService.queryByParams({});
    if (!listed.ok) throw new Error(`配置存储读取失败: ${listed.error.message}`);
    return listed.value.map((server) => server.id);
}

/** 给某 server 铺工具定义（走核心 replaceTools 落库，状态默认 enabled）；失败直接抛。 */
async function seedTools(runtime: MockRuntime, serverId: string, definitions: ReadonlyArray<{ name: string; description?: string }>): Promise<void> {
    const replaced = await runtime.mcpService.replaceTools(serverId, definitions);
    if (!replaced.ok) throw new Error(`铺工具失败: ${replaced.error.message}`);
}

describe("MCP saveServer 编排（T-MH1 / T-D2 / 换 ID 回滚）", () => {
    it("T-MH1：create 撞名被拒时行先写失败、令牌步骤不执行（已有 server 的密钥原样保留）", async () => {
        const secretStore = makeSecretStore();
        runtimeHolder.current = await makeRuntime({ secretStore, servers: [bearerServer("a")], secrets: { "mcp/a/bearer": "existing-token" } });
        const res = await Mcp.saveServer({ id: "a", create: true, description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "bearer", bearerToken: "sneaky-token" });
        assert.equal(res.ok, false, "撞名 create 应被拒绝");
        assert.deepEqual(secretStore.calls.sets, [], "行写入失败不进入写令牌步骤（先写行、成功后写令牌）");
        assert.equal(await secretStore.peek("mcp/a/bearer"), "existing-token", "已有 server 的密钥不被覆盖");
    });

    it("T-MH2：换 ID 成功——配置改名、旧密钥随迁且用户新填的 bearer 覆盖新 ref", async () => {
        const { runtime, secretStore } = await setupRename("old-token");
        const res = await Mcp.saveServer({ id: "new", previousId: "old", description: "新描述", transportType: "http", url: "http://new.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, true);
        if (res.ok) assert.equal(res.data.serverId, "new");
        assert.deepEqual(await serverIds(runtime), ["new"], "配置原位换名");
        assert.equal(await secretStore.peek("mcp/new/bearer"), "user-token", "旧密钥随迁后用户新填值覆盖（搬家旧值不盖新输入）");
        assert.equal(await secretStore.peek("mcp/old/bearer"), null, "旧 ref 清除");
    });

    it("T-MH3：rename 失败（新 ID 撞已有 server）时不写 bearer、配置不动", async () => {
        const secretStore = makeSecretStore();
        const runtime = await makeRuntime({ secretStore, servers: [bearerServer("old"), bearerServer("taken")] });
        runtimeHolder.current = runtime;
        const res = await Mcp.saveServer({ id: "taken", previousId: "old", description: "", transportType: "http", url: "http://taken.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, false, "撞名 rename 应整体报错");
        assert.deepEqual(await serverIds(runtime), ["old", "taken"], "配置未动");
        assert.equal(secretStore.calls.sets.length, 0, "失败路径不写任何密钥");
    });

    it("T-MH4：换 ID 后 bearer 写入失败：行已改名并如实报错（不回滚配置，新 ref 不留密钥）", async () => {
        const { runtime, secretStore } = await setupRename(null);
        secretStore.armSetFailure(new Error("SKSP 写入失败"));
        const res = await Mcp.saveServer({ id: "new", previousId: "old", description: "", transportType: "http", url: "http://new.example.com/mcp", authType: "bearer", bearerToken: "user-token" });
        assert.equal(res.ok, false, "bearer 写入失败应如实报错");
        const ids = await serverIds(runtime);
        assert.deepEqual(ids, ["new"], "行先写成功：配置改名已生效（令牌失败不回滚行）");
        assert.equal(await secretStore.peek("mcp/new/bearer"), null, "新 ref 未写入");
    });

    it("T-D2：saveServer 只落配置：启用、停用都按表单持久化 enabled，保存动作不拉工具清单", async () => {
        const runtime = await makeRuntime({ servers: [bearerServer("a")] });
        runtimeHolder.current = runtime;
        const enabledRes = await Mcp.saveServer({ id: "a", description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "none", enabled: true });
        assert.equal(enabledRes.ok, true, "启用保存应成功");
        const disabledRes = await Mcp.saveServer({ id: "a", description: "", transportType: "http", url: "http://a.example.com/mcp", authType: "none", enabled: false });
        assert.equal(disabledRes.ok, true, "停用保存应成功");
        const found = await runtime.mcpService.queryById("a");
        assert.ok(found.ok && found.value != null, "保存后应能读到配置行");
        if (found.ok && found.value != null) {
            assert.equal(found.value.enabled, false, "停用状态按表单落库（保存只写配置行）");
            assert.deepEqual(found.value.tools, {}, "保存不拉工具清单：tools 保持空（刷新工具是独立动作）");
        }
    });
});

describe("MCP 工具清单 / OAuth（T-D3 / T-D5）", () => {
    it("T-D3：toolList 直读服务器行 tools 摊平成行，不联网拉取", async () => {
        const runtime = await makeRuntime({ servers: [bearerServer("a")] });
        runtimeHolder.current = runtime;
        await seedTools(runtime, "a", [{ name: "toolA", description: "第一个工具" }, { name: "toolB" }]);
        // mock 的请求函数恒回 500：toolList 若联网拉取必然失败；成功即证明它只读服务器行。
        const res = await Mcp.toolList({ serverId: "a" });
        assert.equal(res.ok, true, "toolList 应成功（只读行、不联网）");
        if (res.ok) {
            assert.deepEqual(res.data.map((row) => ({ name: row.name, status: row.status })), [{ name: "toolA", status: "enabled" }, { name: "toolB", status: "enabled" }], "按服务器行 tools 摊平，初始全部启用");
            assert.equal(res.data.find((row) => row.name === "toolA")?.description, "第一个工具", "描述透传");
        }
    });

    it("T-D5：oauthStart 经 loopback 回调收口：授权成功只存令牌即返回，不发起连接或刷新", async () => {
        const runtime = await makeRuntime({
            servers: [oauthServer("a")],
            // 假 OAuth 流程：start 拿到 redirectUrl 即模拟浏览器跳回（loopback 收到 /callback 就收口），
            // handleCallback 直接成功——授权腿全程不碰真实网络，也不经过任何连接/刷新动作。
            oauthManager: makeOAuthManager((redirectUrl) => {
                void fetch(`${redirectUrl}?code=auth-code&state=a`).catch(() => undefined);
            }),
        });
        runtimeHolder.current = runtime;
        const res = await Mcp.oauthStart({ serverId: "a" });
        assert.equal(res.ok, true, "授权成功即返回成功");
        if (res.ok) assert.equal(typeof res.data.authorizeUrl, "string", "返回授权 URL（浏览器已由 main 侧打开）");
    });
});

describe("MCP 每工具启停（mcp-support D4，与移动端对齐）", () => {
    it("T-MH6：toolList 按 server 返回行内 tools 与状态；setToolDisabled 写后状态反映 disabled", async () => {
        const runtime = await makeRuntime({ servers: [bearerServer("a")] });
        runtimeHolder.current = runtime;
        await seedTools(runtime, "a", [{ name: "toolA", description: "第一个工具" }, { name: "toolB" }]);
        const before = await Mcp.toolList({ serverId: "a" });
        assert.equal(before.ok, true);
        if (before.ok) {
            assert.deepEqual(before.data.map((row) => ({ name: row.name, status: row.status })), [{ name: "toolA", status: "enabled" }, { name: "toolB", status: "enabled" }], "只含目标 server 的工具，初始全部启用");
        }
        const written = await Mcp.setToolDisabled({ serverId: "a", toolName: "toolB", disabled: true });
        assert.equal(written.ok, true, "写工具状态应成功");
        const after = await Mcp.toolList({ serverId: "a" });
        assert.equal(after.ok, true);
        if (after.ok) {
            assert.deepEqual(after.data.map((row) => row.status), ["enabled", "disabled"], "写入后 disabled 反映服务器行 tools 状态");
        }
    });
});