import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AgentYamlCodec } from "../../src/api/model/agent/agent-yaml-codec.js";
import { AgentPaths } from "../../src/api/model/agent/agent-paths.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import { SerializationDecode } from "../../src/api/common/serialization/serialization-decode.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { freshCore } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const PID = "proj-decode-test";

/** 契约翻转后的载体（T-AG1）：单文件损坏不再炸整个清单——invalid 降级并标注。 */
describe("AgentManager list 的坏文件降级（原 decode-error 契约翻转）", () => {
    it("坏文件跳过并标 invalid，其余智能体正常", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const vfs = ctx.globalVfs();
        const goodId = `agent-good-${testIsolationSuffix()}`;
        const brokenId = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `正常-${testIsolationSuffix()}`;
        const decoded = SerializationDecode.decode({ schemaVersion: 1, name: goodName, prompts: { persist: {}, dynamic: {} } }, agentDefinitionSchema);
        unwrap(await manager.insert(new Agent(goodId, "project", PID, 0, "", decoded)));
        // 直写一个 decode 必败的文件（prompts 是标量形状，schema 拒绝）。
        unwrap(await vfs.write(AgentPaths.file("project", PID, brokenId), "schemaVersion: 1\nname: broken\nprompts: 不是对象\n"));

        const agents = unwrap(await manager.queryByParams({ layer: "project", projectId: PID }));
        const broken = agents.find((agent) => agent.id === brokenId);
        const good = agents.find((agent) => agent.id === goodId);
        assert.ok(broken != null && !broken.valid, "坏文件应为 invalid 条目且仍在清单中");
        assert.ok((broken?.invalidReason ?? "").length > 0, "invalid 条目带原因");
        assert.ok(good != null && good.valid, "其余智能体不受坏文件影响");

        // invalid 条目不参与解析：queryAgentFromProject 视同不存在（返回 null）。
        assert.equal(unwrap(await manager.queryAgentFromProject(PID, brokenId)), null);
        assert.equal((unwrap(await manager.queryAgentFromProject(PID, goodId)))?.name, goodName);
    });

    it("YAML 语法损坏同样降级 invalid（YamlCodec 失败路径）", () => {
        const decoded = AgentYamlCodec.decode("schemaVersion: 1\nname: [未闭合\n");
        assert.ok(!decoded.ok);
    });
});