import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { join } from "node:path";
import { dialog } from "electron";
import { AgentPickerRows, AgentYamlCodec } from "@novel-master/core/model/agent";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { DesktopRuntimeFactory } from "../src/main/runtime/create-desktop-runtime.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";
import { createBlankAgent, upsertAgentDefinition } from "./agent-blank-fixture.js";

describe("agent-registry IPC handlers", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("list 对单条失效 wire 返回 invalid 且保留其余行", async () => {
        const created = await createBlankAgent();
        assert.equal(created.ok, true);
        if (!created.ok) {
            return;
        }

        // 错误通道迁移七期后 runtime 工厂返回 Result，解包取实体。
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 定义已文件化（agent_definition 表退役）：坏 wire 直接写 /meta/agents/*.yaml。
        // prompts.blocks 是已移除字段，decode 必失败 → 仓储构造 invalid 实体行。
        const badWrite = await rt.vfs().write("/meta/agents/broken-agent.yaml", "schemaVersion: 1\nname: broken\nprompts:\n  blocks: {}\n");
        if (!badWrite.ok) throw badWrite.error;
        await DesktopRuntimeSingleton.resetForTest();

        const listed = await AgentRegistry.list();
        assert.equal(listed.ok, true);
        if (!listed.ok) {
            return;
        }

        const broken = listed.data.find((row) => row.id === "broken-agent");
        assert.ok(broken);
        assert.equal(broken.valid, false);
        assert.equal(broken.definition, null);
        assert.ok(broken.invalidReason != null && broken.invalidReason.length > 0);
        assert.match(broken.invalidReason!, /prompts\.blocks is removed/);
        // 原文仍透出（source = YAML 原文），UI 据此展示失效内容。
        assert.ok(broken.source != null && broken.source.includes("broken"));

        const healthy = listed.data.find((row) => row.id === created.data.agentId);
        assert.ok(healthy);
        assert.equal(healthy.valid, true);
        assert.equal(healthy.invalidReason, undefined);
        assert.ok(healthy.definition != null);
        assert.ok(listed.data.length >= 2);
    });

    it("get 返回 AgentDto（valid）", async () => {
        const created = await createBlankAgent();
        assert.equal(created.ok, true);
        if (!created.ok) {
            return;
        }

        const got = await AgentRegistry.get({ agentId: created.data.agentId });
        assert.equal(got.ok, true);
        if (!got.ok) {
            return;
        }
        assert.equal(got.data.id, created.data.agentId);
        assert.equal(got.data.layer, "global");
        assert.equal(got.data.valid, true);
        assert.ok(got.data.definition != null);
        assert.equal(typeof got.data.definition.name, "string");
        assert.ok(got.data.definition.name.length > 0);
        assert.ok(got.data.source != null && got.data.source.length > 0);
    });

    it("get 对失效 wire 返回 AgentDto（invalid）", async () => {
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
        assert.equal(got.data.valid, false);
        assert.equal(got.data.definition, null);
        assert.ok(got.data.invalidReason != null && got.data.invalidReason.length > 0);
        assert.match(got.data.invalidReason!, /prompts\.blocks is removed/);
        // 原文仍透出：UI 据此展示坏文件内容并引导修复。
        assert.ok(got.data.source != null && got.data.source.includes("broken-get"));
    });
});

describe("agent-registry invalid 行进清单（损坏标记 + 允许删除）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-agent-registry-invalid-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("选择器行排除 invalid，但 handler list（registry.list）必须含坏文件行", async () => {
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const badWrite = await rt.vfs().write("/meta/agents/broken-list.yaml", "schemaVersion: 1\nname: broken-list\nprompts:\n  blocks: {}\n");
        if (!badWrite.ok) throw badWrite.error;
        // 选择器候选口径：AgentPickerRows 是 core 纯派生，只保留 valid 且非 subagent 的条目。
        const merged = await rt.agentService.queryMergedByProjectId(undefined);
        assert.equal(merged.ok, true);
        if (!merged.ok) {
            return;
        }
        const rows = AgentPickerRows.from(merged.value);
        assert.ok(!rows.some((row) => row.agentId === "broken-list"), "选择器行应排除 invalid");
        await DesktopRuntimeSingleton.resetForTest();

        // 管理页清单口：坏文件行必须出现（损坏标记 + 删除修复路径的前提）。
        const listed = await AgentRegistry.list();
        assert.equal(listed.ok, true);
        if (!listed.ok) {
            return;
        }
        const broken = listed.data.find((row) => row.id === "broken-list");
        assert.ok(broken, "管理页 list 应含坏文件行（选择器行会漏掉它）");
        assert.equal(broken.valid, false);
        assert.ok(broken.invalidReason != null && broken.invalidReason.length > 0);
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
        const primary = await createBlankAgent({ mode: "primary" });
        assert.equal(primary.ok, true);
        const subagent = await createBlankAgent({ mode: "subagent" });
        assert.equal(subagent.ok, true);
        const all = await createBlankAgent({ mode: "all" });
        assert.equal(all.ok, true);
        const blank = await createBlankAgent();
        assert.equal(blank.ok, true);
        if (!primary.ok || !subagent.ok || !all.ok || !blank.ok) {
            return;
        }

        // invalid 行（坏 wire）直接写坏 yaml 文件，读不出定义 → 天然无 mode。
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
            (r) => r.id === primary.data.agentId,
        );
        assert.ok(primaryRow);
        assert.equal(primaryRow!.definition?.mode, "primary");

        const subagentRow = listed.data.find(
            (r) => r.id === subagent.data.agentId,
        );
        assert.ok(subagentRow);
        assert.equal(subagentRow!.definition?.mode, "subagent");

        const allRow = listed.data.find((r) => r.id === all.data.agentId);
        assert.ok(allRow);
        assert.equal(allRow!.definition?.mode, "all");

        // mode 缺省的 valid 行：definition 不含 mode 字段（未填写 = 双边显示语义）。
        const blankRow = listed.data.find(
            (r) => r.id === blank.data.agentId,
        );
        assert.ok(blankRow);
        assert.ok(blankRow!.definition != null);
        assert.equal(blankRow!.definition.mode, undefined);
        assert.equal("mode" in blankRow!.definition, false);

        const brokenRow = listed.data.find(
            (r) => r.id === "broken-mode-agent",
        );
        assert.ok(brokenRow);
        assert.equal(brokenRow!.valid, false);
        assert.equal(brokenRow!.definition, null);
    });

    it("T-D2：createBlank 带 mode 落 wire 含 mode；不传 payload 无 mode（现行为回归）", async () => {
        const sub = await createBlankAgent({ mode: "subagent" });
        assert.equal(sub.ok, true);
        if (!sub.ok) {
            return;
        }
        // 定义已文件化：wire 经 handler get 的 source（/meta/agents/{id}.yaml 原文）读取。
        const subGot = await AgentRegistry.get({ agentId: sub.data.agentId });
        assert.equal(subGot.ok, true);
        if (!subGot.ok) {
            return;
        }
        assert.ok(subGot.data.source != null);
        const subWire = AgentYamlCodec.decode(subGot.data.source);
        assert.equal(subWire.ok, true);
        if (!subWire.ok) {
            return;
        }
        assert.equal(subWire.value.mode, "subagent");

        const plain = await createBlankAgent();
        assert.equal(plain.ok, true);
        if (!plain.ok) {
            return;
        }
        const plainGot = await AgentRegistry.get({ agentId: plain.data.agentId });
        assert.equal(plainGot.ok, true);
        if (!plainGot.ok) {
            return;
        }
        assert.ok(plainGot.data.source != null);
        const plainWire = AgentYamlCodec.decode(plainGot.data.source);
        assert.equal(plainWire.ok, true);
        if (!plainWire.ok) {
            return;
        }
        assert.equal("mode" in plainWire.value, false);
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
    - website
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
    - website
    - curl
`;

    /** 经 upsertAgentDefinition 落一个带 tools.allow 的智能体定义（按 id 先查后 insert/update）。 */
    async function upsertWithTools(
        agentId: string,
        allow: readonly string[],
    ): Promise<void> {
        const rtR = await DesktopRuntimeFactory.create();
        if (!rtR.ok) throw rtR.error;
        const saved = await upsertAgentDefinition(rtR.value, agentId, {
            name: agentId,
            prompts: { persist: [], dynamic: [] },
            tools: { allow: [...allow] },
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

    /** 读回目标智能体落库定义的 tools.allow。 */
    async function readWireToolsAllow(
        agentId: string,
    ): Promise<readonly string[] | undefined> {
        const got = await AgentRegistry.get({ agentId });
        if (!got.ok) {
            assert.fail(`get failed: ${JSON.stringify(got.error)}`);
        }
        return got.data.definition?.tools?.allow;
    }

    it("导出：tools.allow 含 mcp 的智能体导出后 mcp 在 tools 下且可再解码", async () => {
        await upsertWithTools("yaml-mcp-src", ["website", "mcp", "curl"]);
        const yaml = await exportYamlText("yaml-mcp-src");
        assert.match(yaml, /mcp/);
        // 编解码单源在 core：导出物必须能被真实 decode 还原 tools.allow——
        // 经 importYaml 端点（core decode 路径）回灌验证。
        await stageImportFile("yaml-mcp-src.export.yaml", yaml);
        const roundtripped = await AgentRegistry.importYaml({ agentId: "yaml-mcp-roundtrip" });
        if (!roundtripped.ok) {
            assert.fail(`importYaml failed: ${JSON.stringify(roundtripped.error)}`);
        }
        assert.deepEqual(await readWireToolsAllow("yaml-mcp-roundtrip"), [
            "website",
            "mcp",
            "curl",
        ]);
    });

    it("导入：mcp 与其余工具按原顺序落库", async () => {
        await stageImportFile("yaml-mcp.import.yaml", MCP_TOOLS_YAML);
        const imported = await AgentRegistry.importYaml({
            agentId: "yaml-mcp-dst",
        });
        if (!imported.ok) {
            assert.fail(`importYaml failed: ${JSON.stringify(imported.error)}`);
        }
        assert.equal(imported.data, "imported");
        assert.deepEqual(await readWireToolsAllow("yaml-mcp-dst"), [
            "website",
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
            "website",
            "curl",
        ]);
    });
});