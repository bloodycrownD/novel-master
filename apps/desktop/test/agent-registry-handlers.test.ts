import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { join } from "node:path";
import { dialog } from "electron";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { DesktopRuntimeFactory } from "../src/main/runtime/create-desktop-runtime.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

describe("agent-registry IPC handlers", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("list 对单条失效 wire 返回 invalid 且保留其余行", async () => {
        const created = await AgentRegistry.createBlank();
        assert.equal(created.ok, true);
        if (!created.ok) {
            return;
        }

        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 定义已文件化（agent_definition 表退役）：坏 wire 直接写 /meta/agents/*.yaml。
        const badWrite = await rt.vfs().write("/meta/agents/broken-agent.yaml", "schemaVersion: 1\nname: broken\nprompts:\n  blocks: {}\n");
        if (!badWrite.ok) throw badWrite.error;
        await DesktopRuntimeSingleton.resetForTest();

        const listed = await AgentRegistry.list();
        assert.equal(listed.ok, true);
        if (!listed.ok) {
            return;
        }

        const broken = listed.data.find((row) => row.agentId === "broken-agent");
        assert.ok(broken);
        assert.equal(broken!.name, "broken-agent");
        assert.ok(broken!.invalid);
        assert.equal(broken!.invalid!.code, "broken_wire");
        assert.ok(broken!.invalid!.message.length > 0);
        assert.equal(broken!.decodeError, broken!.invalid!.message);

        const healthy = listed.data.find((row) => row.agentId === created.data.agentId);
        assert.ok(healthy);
        assert.equal(healthy!.invalid, undefined);
        assert.equal(healthy!.decodeError, undefined);
        assert.ok(listed.data.length >= 2);
    });

    it("get 返回 assessed StoredConfigHealthDto（valid）", async () => {
        const created = await AgentRegistry.createBlank();
        assert.equal(created.ok, true);
        if (!created.ok) {
            return;
        }

        const got = await AgentRegistry.get({ agentId: created.data.agentId });
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data.status, "valid");
        assert.ok(got.data.wire);
        if (got.data.status === "valid") {
            assert.ok(typeof got.data.value.name === "string");
            assert.ok(got.data.value.name.length > 0);
        }
    });

    it("get 对失效 wire 返回 assessed invalid", async () => {
        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const badWireYaml = "schemaVersion: 1\nname: broken-get\nprompts:\n  blocks: {}\n";
        const badWrite = await rt.vfs().write("/meta/agents/broken-get-agent.yaml", badWireYaml);
        if (!badWrite.ok) throw badWrite.error;
        await DesktopRuntimeSingleton.resetForTest();

        const got = await AgentRegistry.get({ agentId: "broken-get-agent" });
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data.status, "invalid");
        const wire = got.data.wire as { name?: string };
        assert.equal(wire.name, "broken-get");
        if (got.data.status === "invalid") {
            assert.equal(got.data.code, "removed_feature");
        }
    });
});

describe("agent-registry createBlank 起名去重（allocate 契约随 R1 收核心）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-name-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("trim 后同名占用、纯空白名不占位、起名按序递增", async () => {
        // 断言对象从已删除的 config-forms/allocate-agent-display-name.test.ts 搬家
        // （§一表 3：allocateAgentDisplayName 收核心 internal，经 createBlank 编排消费）；
        // 断言语义逐字保留。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const seedA = await rt.agentRegistry.upsert("seed-a", { name: "  agent1  ", prompts: { persist: [], dynamic: [] } });
        if (!seedA.ok) throw seedA.error;
        // 纯空白名会被写入门以 name_required 拒绝（写侧与读侧共同契约，迭代前后
        // 一致）——「空白名不占位」要的存量走既有 invalid 用例同款直写 YAML 造出
        // （读侧 schema 只约束 min(1)，空白字符串 decode 后仍 valid）。
        const seedB = await rt.vfs().write("/meta/agents/seed-b.yaml", 'schemaVersion: 1\nname: "   "\nprompts:\n  blocks: {}\n');
        if (!seedB.ok) throw seedB.error;
        await DesktopRuntimeSingleton.resetForTest();

        const first = await AgentRegistry.createBlank();
        assert.equal(first.ok, true);
        if (!first.ok) {
            return;
        }
        await new Promise((r) => setTimeout(r, 5));
        const second = await AgentRegistry.createBlank();
        assert.equal(second.ok, true);
        if (!second.ok) {
            return;
        }

        const gotFirst = await AgentRegistry.get({ agentId: first.data.agentId });
        assert.equal(gotFirst.ok, true);
        if (!gotFirst.ok) {
            return;
        }
        assert.equal(gotFirst.data.status, "valid");
        if (gotFirst.data.status === "valid") {
            assert.equal(gotFirst.data.value.name, "agent2");
        }

        const gotSecond = await AgentRegistry.get({ agentId: second.data.agentId });
        assert.equal(gotSecond.ok, true);
        if (!gotSecond.ok) {
            return;
        }
        assert.equal(gotSecond.data.status, "valid");
        if (gotSecond.data.status === "valid") {
            assert.equal(gotSecond.data.value.name, "agent3");
        }
    });
});

describe("agent-registry invalid 行进清单（变更点 37：损坏标记 + 允许删除）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-invalid-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("listAgentIds 排除 invalid，但 handler list（registry.list）必须含坏文件行", async () => {
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const badWrite = await rt.vfs().write("/meta/agents/broken-list.yaml", "schemaVersion: 1\nname: broken-list\nprompts:\n  blocks: {}\n");
        if (!badWrite.ok) throw badWrite.error;
        // listAgentIds 的口径：invalid 不进候选（core T-AG1 契约）
        // 仓储统一返回 Result 后 listAgentIds 也走 Result：先解包再断言，解包失败直接短路。
        const idsR = await rt.agentRegistry.listAgentIds();
        assert.equal(idsR.ok, true);
        if (!idsR.ok) {
            return;
        }
        assert.ok(!idsR.value.includes("broken-list"), "listAgentIds 应排除 invalid（回落候选口）");
        await DesktopRuntimeSingleton.resetForTest();

        // 管理页清单口：坏文件行必须出现（损坏标记 + 删除修复路径的前提）
        const listed = await AgentRegistry.list();
        assert.equal(listed.ok, true);
        if (!listed.ok) {
            return;
        }
        const broken = listed.data.find((row) => row.agentId === "broken-list");
        assert.ok(broken, "管理页 list 应含坏文件行（listAgentIds 会漏掉它）");
        assert.ok(broken!.invalid);
        assert.equal(broken!.invalid!.code, "broken_wire");
    });
});

describe("agent-registry mode 透传（agent-config-tabs T-D1/T-D2）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-mode-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-D1：list valid 行带出 mode 三档各一；mode 缺省 valid 行无 mode 字段；invalid 行无 mode", async () => {
        // createBlank 的 agentId 为 `agent-<Date.now()>`，间隔数毫秒防同毫秒撞 id。
        const primary = await AgentRegistry.createBlank({ mode: "primary" });
        assert.equal(primary.ok, true);
        await new Promise((r) => setTimeout(r, 5));
        const subagent = await AgentRegistry.createBlank({ mode: "subagent" });
        assert.equal(subagent.ok, true);
        await new Promise((r) => setTimeout(r, 5));
        const all = await AgentRegistry.createBlank({ mode: "all" });
        assert.equal(all.ok, true);
        await new Promise((r) => setTimeout(r, 5));
        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (!primary.ok || !subagent.ok || !all.ok || !blank.ok) {
            return;
        }

        // invalid 行（removed_feature）直接写坏 yaml 文件，读不出定义 → 天然无 mode。
        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const badWrite = await rt.vfs().write("/meta/agents/broken-mode-agent.yaml", "schemaVersion: 1\nname: broken-mode\nprompts:\n  blocks: {}\n");
        if (!badWrite.ok) throw badWrite.error;
        await DesktopRuntimeSingleton.resetForTest();

        const listed = await AgentRegistry.list();
        assert.equal(listed.ok, true);
        if (!listed.ok) {
            return;
        }

        const primaryRow = listed.data.find(
            (r) => r.agentId === primary.data.agentId,
        );
        assert.ok(primaryRow);
        assert.equal(primaryRow!.mode, "primary");

        const subagentRow = listed.data.find(
            (r) => r.agentId === subagent.data.agentId,
        );
        assert.ok(subagentRow);
        assert.equal(subagentRow!.mode, "subagent");

        const allRow = listed.data.find((r) => r.agentId === all.data.agentId);
        assert.ok(allRow);
        assert.equal(allRow!.mode, "all");

        // mode 缺省的 valid 行：响应体不含 mode 字段（未填写 = 双边显示语义）。
        const blankRow = listed.data.find(
            (r) => r.agentId === blank.data.agentId,
        );
        assert.ok(blankRow);
        assert.equal(blankRow!.mode, undefined);
        assert.equal("mode" in blankRow!, false);

        const brokenRow = listed.data.find(
            (r) => r.agentId === "broken-mode-agent",
        );
        assert.ok(brokenRow);
        assert.ok(brokenRow!.invalid);
        assert.equal("mode" in brokenRow!, false);
    });

    it("T-D2：createBlank 带 mode 落 wire 含 mode；不传 payload 无 mode（现行为回归）", async () => {
        const sub = await AgentRegistry.createBlank({ mode: "subagent" });
        assert.equal(sub.ok, true);
        if (!sub.ok) {
            return;
        }
        // 定义已文件化：wire 经 registry.getRawWire 读 /meta/agents/{id}.yaml 解码。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 仓储统一返回 Result 后 getRawWire 也走 Result：先解包再断言，解包失败直接短路。
        const subWireR = await rt.agentRegistry.getRawWire(sub.data.agentId);
        await DesktopRuntimeSingleton.resetForTest();
        assert.equal(subWireR.ok, true);
        if (!subWireR.ok) {
            return;
        }
        const subWire = subWireR.value as Record<string, unknown> | null;
        assert.ok(subWire != null);
        assert.equal(subWire.mode, "subagent");

        await new Promise((r) => setTimeout(r, 5));
        const plain = await AgentRegistry.createBlank();
        assert.equal(plain.ok, true);
        if (!plain.ok) {
            return;
        }
        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const rt2R = await DesktopRuntimeFactory.create();
        if (!rt2R.ok) throw rt2R.error;
        const plainWireR = await rt2R.value.agentRegistry.getRawWire(plain.data.agentId);
        await DesktopRuntimeSingleton.resetForTest();
        assert.equal(plainWireR.ok, true);
        if (!plainWireR.ok) {
            return;
        }
        const plainWire = plainWireR.value as Record<string, unknown> | null;
        assert.ok(plainWire != null);
        assert.equal("mode" in plainWire, false);
    });
});

describe("agent-registry YAML 导入导出（mcp 工具往返）", () => {
    let tempDir: string;
    const originalShowSaveDialog = dialog.showSaveDialog;
    const originalShowOpenDialog = dialog.showOpenDialog;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-yaml-"));
    });

    after(async () => {
        dialog.showSaveDialog = originalShowSaveDialog;
        dialog.showOpenDialog = originalShowOpenDialog;
        await teardownDesktopDbTestEnv(tempDir);
    });

    /** 与 encode(toWire) 应产出内容一致的手写 YAML（wire 形态）。 */
    const MCP_TOOLS_YAML = `schemaVersion: 1
name: mcp-agent
prompts:
  persistEnabled: false
  dynamicEnabled: false
  persist: {}
  dynamic: {}
tools:
  allow:
    - search
    - mcp
    - curl
`;

    const PLAIN_TOOLS_YAML = `schemaVersion: 1
name: plain-agent
prompts:
  persistEnabled: false
  dynamicEnabled: false
  persist: {}
  dynamic: {}
tools:
  allow:
    - search
    - curl
`;

    /** 经 AgentRegistry.upsert 落一个带 tools.allow 的智能体定义。 */
    async function upsertWithTools(
        agentId: string,
        allow: readonly string[],
    ): Promise<void> {
        const saved = await AgentRegistry.upsert({
            agentId,
            definition: {
                name: agentId,
                prompts: { persist: [], dynamic: [] },
                tools: { allow: [...allow] },
            },
        });
        if (!saved.ok) {
            assert.fail(`upsert failed: ${JSON.stringify(saved.error)}`);
        }
    }

    /** 经 AgentRegistry.exportYaml 导出 YAML 文本（保存框目标固定在 tempDir）。 */
    async function exportYamlText(agentId: string): Promise<string> {
        const outPath = join(tempDir, `${agentId}.export.yaml`);
        dialog.showSaveDialog = (async () => ({
            canceled: false,
            filePath: outPath,
        })) as typeof dialog.showSaveDialog;
        const exported = await AgentRegistry.exportYaml({ agentId });
        if (!exported.ok) {
            assert.fail(`exportYaml failed: ${JSON.stringify(exported.error)}`);
        }
        assert.equal(exported.data, "saved");
        return readFile(outPath, "utf8");
    }

    /** 把 YAML 文本放进 tempDir 并让打开对话框指向它。 */
    async function stageImportFile(
        name: string,
        yaml: string,
    ): Promise<string> {
        const importPath = join(tempDir, name);
        await writeFile(importPath, yaml, "utf8");
        dialog.showOpenDialog = (async () => ({
            canceled: false,
            filePaths: [importPath],
        })) as typeof dialog.showOpenDialog;
        return importPath;
    }

    /** 读回目标智能体落库 wire 的 tools.allow。 */
    async function readWireToolsAllow(
        agentId: string,
    ): Promise<readonly string[] | undefined> {
        const got = await AgentRegistry.get({ agentId });
        if (!got.ok) {
            assert.fail(`get failed: ${JSON.stringify(got.error)}`);
        }
        const wire = got.data.wire as { tools?: { allow?: string[] } };
        return wire.tools?.allow;
    }

    it("导出：tools.allow 含 mcp 的智能体导出后 mcp 在 tools 下且可再解码", async () => {
        await upsertWithTools("yaml-mcp-src", ["search", "mcp", "curl"]);
        const yaml = await exportYamlText("yaml-mcp-src");
        assert.match(yaml, /mcp/);
        // 编解码单源在 core（§一表 1 收编）：导出物必须能被真实 decode 还原
        // tools.allow——经 importYaml 端点（core decode 路径）回灌验证。
        // 写入门的撞名校验（同层口径）随 R1 落地：导入为新 agentId 前先把展示名
        // 改成新身份的名字（decode 还原能力不受影响——tools 段逐字保留）。
        const renamedYaml = yaml.replace(/^name: yaml-mcp-src$/m, "name: yaml-mcp-roundtrip");
        assert.notEqual(renamedYaml, yaml, "导出 YAML 应含 name 行（改名替换必须命中）");
        await stageImportFile("yaml-mcp-src.export.yaml", renamedYaml);
        const roundtripped = await AgentRegistry.importYaml({ agentId: "yaml-mcp-roundtrip" });
        if (!roundtripped.ok) {
            assert.fail(`importYaml failed: ${JSON.stringify(roundtripped.error)}`);
        }
        assert.deepEqual(await readWireToolsAllow("yaml-mcp-roundtrip"), [
            "search",
            "mcp",
            "curl",
        ]);
    });

    it("导入：mcp 与其余工具按原顺序落库（探针名单核心内部自算，§一表 5）", async () => {
        // 导入侧先用手写 wire YAML 锁行为：导出侧 encode 目前带 Result 信封
        // （生产缺陷，见上方导出用例），修复后与导出用例合起来即完整往返。
        await stageImportFile("yaml-mcp.import.yaml", MCP_TOOLS_YAML);
        const imported = await AgentRegistry.importYaml({
            agentId: "yaml-mcp-dst",
        });
        if (!imported.ok) {
            assert.fail(`importYaml failed: ${JSON.stringify(imported.error)}`);
        }
        assert.equal(imported.data, "imported");
        assert.deepEqual(await readWireToolsAllow("yaml-mcp-dst"), [
            "search",
            "mcp",
            "curl",
        ]);
    });

    it("导入：不含 mcp 的定义落库后不凭空多出 mcp", async () => {
        await stageImportFile("yaml-plain.import.yaml", PLAIN_TOOLS_YAML);
        const imported = await AgentRegistry.importYaml({
            agentId: "yaml-plain-dst",
        });
        if (!imported.ok) {
            assert.fail(`importYaml failed: ${JSON.stringify(imported.error)}`);
        }
        assert.deepEqual(await readWireToolsAllow("yaml-plain-dst"), [
            "search",
            "curl",
        ]);
    });

    it("导入：tools 未知工具名仍被拒绝（放开 mcp 没有把校验放松成什么都收）", async () => {
        await stageImportFile(
            "yaml-unknown.import.yaml",
            `schemaVersion: 1
name: unknown-tool-agent
prompts: {}
tools:
  allow:
    - search
    - no_such_tool_xyz
`,
        );
        const imported = await AgentRegistry.importYaml({
            agentId: "yaml-unknown-dst",
        });
        assert.equal(imported.ok, false);
        if (imported.ok) return;
        assert.match(imported.error.message, /unknown tool: no_such_tool_xyz/);
        // 拒绝路径不落库：目标 agentId 不存在。
        const got = await AgentRegistry.get({ agentId: "yaml-unknown-dst" });
        assert.equal(got.ok, false);
    });
});
