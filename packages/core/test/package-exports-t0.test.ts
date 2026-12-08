import {  unwrap  } from "./helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as coreMain from "@novel-master/core";
import {  createKkvService  } from "@novel-master/core/factory";
import { AgentProjectResolver } from "@/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import {  AgentServiceFactory  } from "@novel-master/core/factory";
// api/internal 重组：ResolvedAgentForProject 已随 /agent 桶收窄退出公开面（plan §3），
// 类型契约改从源模块锁定（行为断言不变）。
import type { ResolvedAgentForProject } from "../src/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
import {  ChatServiceFactory  } from "@novel-master/core/factory";
// sessionAgentConfigSchema 与两个 type 不同源文件：schema 在 .schema.ts，类型在 .ts。
// （本文件在 test/ 根、depth 1：源模块相对路径是一层 ../；plan §7 里的 ../../ 是按子目录层级笔误。）
import {  sessionAgentConfigSchema  } from "../src/internal/domain/model/chat/session-agent-config.schema.js";
import type {
    SessionAgentConfig,
    SessionAgentConfigPatch,
} from "../src/internal/domain/model/chat/session-agent-config.js";
import {  CompactionFactory  } from "@novel-master/core/factory";
import { PromptBuilder } from "@/internal/domain/manager/prompt/render-prompt.manager.js";
import {  ProviderServiceFactory  } from "@novel-master/core/factory";
import {  SessionFsServiceFactory  } from "@novel-master/core/factory";
import {  WorkplaceServiceFactory  } from "@novel-master/core/factory";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "./helpers/novel-master-fixture.js";

novelMasterTestFixture();

// 完整 allowlist / 架构守卫见 test/package-exports/

describe("T0 package exports (@novel-master/core entry)", () => {
    it("does not export createKkvService from main entry", () => {
        assert.equal(
            (coreMain as Record<string, unknown>).createKkvService,
            undefined
        );
    });

    it("does not export SimpleEventBus from main entry", () => {
        assert.equal(
            (coreMain as Record<string, unknown>).SimpleEventBus,
            undefined
        );
    });

    it("does not export readTokenCounterModeFromPreferences from main entry", () => {
        assert.equal(
            (coreMain as Record<string, unknown>).readTokenCounterModeFromPreferences,
            undefined
        );
    });

    it("does not leak public sub-entry symbols from main entry", () => {
        const mainEntry = coreMain as Record<string, unknown>;
        assert.equal(mainEntry.AgentServiceFactory, undefined);
        assert.equal(mainEntry.ChatServiceFactory, undefined);
        assert.equal(mainEntry.CompactionFactory, undefined);
        assert.equal(mainEntry.PromptBuilder, undefined);
        assert.equal(mainEntry.ProviderServiceFactory, undefined);
        assert.equal(mainEntry.SessionFsServiceFactory, undefined);
        assert.equal(mainEntry.VfsServiceFactory, undefined);
        assert.equal(mainEntry.WorkplaceServiceFactory, undefined);
    });

    it("does not leak factory symbols from feature sub-entry buckets", async () => {
        // bootstrap 整改（factory 搬 api/factory）：工厂只从 /factory 子路径出，
        // 功能桶删除工厂转出——同一「防泄漏」职责在新出口面上的延伸。
        const featureBuckets = [
            "service/agent", "service/chat", "service/compaction-conditions", "service/kkv",
            "service/message-checkpoint", "service/provider", "service/session-fs",
            "service/session-kkv", "service/session-run-state", "service/skills",
            "service/smart-sort-rule", "service/workplace", "service/tokenizer",
            "service/vfs", "service/prompt", "service/mcp", "service/maintenance",
            "service/cloud-sync", "service/search", "service/persistent-state",
            "service/persistent-preferences",
            "model/agent", "model/chat", "model/compaction-conditions", "model/events",
            "model/mcp", "model/persistent-preferences", "model/prompt", "model/provider",
            "model/search", "model/session-kkv", "model/session-run-state", "model/settings",
            "model/skills", "model/smart-sort-rule", "model/tokenizer", "model/vfs",
            "model/workplace", "model/abort", "model/backup",
            "driver/tdbc", "driver/nmtp", "driver/sksp", "driver/sksp-node",
            "driver/llm-protocol", "driver/cloud-sync",
        ] as const;
        const factorySymbols = [
            "AgentServiceFactory", "ChatServiceFactory", "CompactionFactory",
            "createKkvService", "MessageCheckpointFactory", "PersistentStateFactory",
            "createPersistentPreferences", "ProviderServiceFactory",
            "SessionFsServiceFactory", "SessionKkvServiceFactory",
            "createSessionRunStateService", "SkillsServiceFactory",
            "SmartSortRuleServiceFactory", "WorkplaceServiceFactory",
        ] as const;
        for (const bucket of featureBuckets) {
            const mod = (await import(`@novel-master/core/${bucket}`)) as Record<string, unknown>;
            for (const sym of factorySymbols) {
                assert.equal(mod[sym], undefined, `@novel-master/core/${bucket} 不应导出工厂符号 ${sym}（工厂只从 /factory 出）`);
            }
        }
    });

    it("exports createKkvService from @novel-master/core/factory", async () => {
        assert.equal(typeof createKkvService, "function");

        const ctx = getNovelMasterTestContext();
        const kkv = createKkvService(ctx.conn);
        await kkv.set("t0-smoke", "key", "value");
        assert.equal(unwrap(await kkv.get("t0-smoke", "key")), "value");
    });

    it("exports new public sub-entries", () => {
        // 六组 Factory namespace 化后，create* 函数收敛为工厂对象上的方法。
        assert.equal(typeof AgentServiceFactory, "object");
        assert.equal(typeof AgentServiceFactory.createRegistry, "function");
        assert.equal(typeof ChatServiceFactory, "object");
        assert.equal(typeof ChatServiceFactory.createMessage, "function");
        assert.equal(typeof CompactionFactory, "object");
        assert.equal(typeof CompactionFactory.createConditionsStore, "function");
        assert.equal(typeof PromptBuilder, "object");
        assert.equal(typeof PromptBuilder.assemble, "function");
        assert.equal(typeof ProviderServiceFactory, "object");
        assert.equal(typeof ProviderServiceFactory.create, "function");
        assert.equal(typeof SessionFsServiceFactory.create, "function");
        // VfsServiceFactory 随统一路径退役（变更点 11）：单树服务出口为
        // DefaultVfsService / RevisionAwareVfsService，不再有按域分派的工厂。
        assert.equal(typeof WorkplaceServiceFactory.create, "function");
    });

    it("session agent config 契约仍在（schema 锚源模块，类型形态随 model/chat）", () => {
        assert.equal(typeof sessionAgentConfigSchema, "object");
        assert.equal(typeof sessionAgentConfigSchema.toWire, "function");
        assert.equal(typeof sessionAgentConfigSchema.parse, "function");
        // 类型仅作 import 契约存在，运行期断言仅占位
        const _typeCheck: SessionAgentConfigPatch = { agentId: "a" };
        const _cfg: SessionAgentConfig = { agentId: "a" };
        void _typeCheck;
        void _cfg;
    });

    it("从 @novel-master/core/service/agent 导出 AgentProjectResolver.resolve（sessionId 必填签名）", () => {
        // Step 10 契约：sessionId 升级为必填后，函数仍从公开子入口导出。
        assert.equal(typeof AgentProjectResolver.resolve, "function");
        assert.equal(AgentProjectResolver.resolve.length, 3);
        // 类型仅作 import 契约存在，锁定 ResolvedAgentForProject 两个 source 分支可达。
        const _typeCheck: ResolvedAgentForProject = {
            source: "session",
            agentId: "x",
            definition: { name: "n", prompts: { persist: [], dynamic: [] } },
        };
        void _typeCheck;
    });
});
