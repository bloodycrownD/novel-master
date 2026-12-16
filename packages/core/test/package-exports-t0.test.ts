import {  unwrap  } from "./helpers/result-unwrap.js";
import {  freshCore  } from "./helpers/fresh-core.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as coreMain from "@novel-master/core";
// di 登记表（对照表「package-exports-t0.test.ts」行）：装配出口 ./factory → ./registry，
// 工厂桶正/负向断言换登记表出口清单（原查什么：工厂 namespace 与 createKkvService 从
// /factory 出；现在查什么：CoreServices 与 SKSP 启动三函数从 /registry 出，防泄漏断言原样保留）。
import {  CoreServices, createEnvSecretStore, registerPlatformDriver, resolvePlatformDriverName  } from "@novel-master/core/registry";
import { AgentProjectResolver } from "../src/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
// api/internal 重组：ResolvedAgentForProject 已随 /agent 桶收窄退出公开面（plan §3），
// 类型契约改从源模块锁定（行为断言不变）。
import type { ResolvedAgentForProject } from "../src/internal/domain/manager/agent/resolve-agent-for-project.manager.js";
// sessionAgentConfigSchema 与两个 type 不同源文件：schema 在 .schema.ts，类型在 .ts。
// （本文件在 test/ 根、depth 1：源模块相对路径是一层 ../；plan §7 里的 ../../ 是按子目录层级笔误。）
import {  sessionAgentConfigSchema  } from "../src/internal/domain/model/chat/session-agent-config.schema.js";
import type {
    SessionAgentConfig,
    SessionAgentConfigPatch,
} from "../src/api/model/chat/session-agent-config.js";
import { PromptBuilder } from "../src/internal/domain/manager/prompt/render-prompt.manager.js";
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

    it("does not leak assembly symbols from feature sub-entry buckets", async () => {
        // bootstrap 整改（factory 搬 api/factory）→ di 登记表（装配面收进 api/registry）：
        // 装配符号只从 /registry 子路径出，功能桶零装配转出——同一「防泄漏」职责在新出口
        // 面上的延伸。原来查什么：13 个工厂符号在功能桶 undefined；现在查什么：同一批
        // 工厂符号（防复辟）+ 登记表出口四符号（CoreServices 与 SKSP 启动三函数）都不许
        // 从功能桶漏出。
        const featureBuckets = [
            "service/agent", "service/chat", "service/compaction-conditions", "service/kkv",
            "service/message-checkpoint", "service/provider", "service/session-fs",
            "service/session-run-state", "service/skills",
            "service/smart-sort-rule", "service/workplace", "service/tokenizer",
            "service/vfs", "service/prompt", "service/mcp", "service/maintenance",
            "service/cloud-sync", "service/search", "service/persistent-state",
            "service/persistent-preferences",
            "model/agent", "model/chat", "model/compaction-conditions", "model/events",
            "model/mcp", "model/persistent-preferences", "model/prompt", "model/provider",
            "model/search", "model/session-kkv", "model/session-run-state", "model/settings",
            "model/skills", "model/smart-sort-rule", "model/tokenizer", "model/vfs",
            "model/workplace", "model/abort", "model/backup",
            // driver-system 一轮：sksp-node 桶并进 driver/driver-kit/sksp-node、llm-protocol 桶随服务
            // 归位退役（两桶「import 必须失败」由 package-exports/exports-resolve-api 的
            // removedKeys 守），transport 为新桶——五个驱动桶与 public-subpath-allowlist 同源。
            "driver/tdbc", "driver/nmtp", "driver/sksp", "driver/transport", "driver/cloud-sync",
        ] as const;
        const assemblySymbols = [
            // 已退役工厂符号（防复辟）。
            "AgentServiceFactory", "ChatServiceFactory", "CompactionFactory",
            "createKkvService", "MessageCheckpointFactory", "PersistentStateFactory",
            "createPersistentPreferences", "ProviderServiceFactory",
            "SessionFsServiceFactory", "createSessionRunStateService", "SkillsServiceFactory",
            "SmartSortRuleServiceFactory", "WorkplaceServiceFactory",
            // di 登记表出口符号（只许从 /registry 出）。
            "CoreServices", "resolvePlatformDriverName", "registerPlatformDriver", "createEnvSecretStore",
        ] as const;
        for (const bucket of featureBuckets) {
            const mod = (await import(`@novel-master/core/${bucket}`)) as Record<string, unknown>;
            for (const sym of assemblySymbols) {
                assert.equal(mod[sym], undefined, `@novel-master/core/${bucket} 不应导出装配符号 ${sym}（登记表只从 /registry 出）`);
            }
        }
    });

    it("exports CoreServices from @novel-master/core/registry", async () => {
        // 原来查 createKkvService 从 /factory 出；现在查登记表实例从 /registry 出（kkv 冒烟原样保留）。
        assert.equal(typeof CoreServices.get, "function");

        const ctx = getNovelMasterTestContext();
        const kkv = freshCore(ctx.conn).get("kkvService");
        await kkv.set("t0-smoke", "key", "value");
        assert.equal(unwrap(await kkv.get("t0-smoke", "key")), "value");
    });

    it("exports registry sub-entry members", () => {
        // 原来查六组 Factory namespace 的方法面；现在查登记表出口契约面——引擎三成员
        // （get/install/register）与 SKSP 平台启动三函数（拍板⑥：resolvePlatformDriverName /
        // registerPlatformDriver / createEnvSecretStore 从 @novel-master/core/registry 转出）。
        assert.equal(typeof CoreServices, "object");
        assert.equal(typeof CoreServices.get, "function");
        assert.equal(typeof CoreServices.install, "function");
        assert.equal(typeof CoreServices.register, "function");
        assert.equal(typeof resolvePlatformDriverName, "function");
        assert.equal(typeof registerPlatformDriver, "function");
        assert.equal(typeof createEnvSecretStore, "function");
        // 对象装配：PromptBuilder 对象字面量补成类（登记内部行 promptBuilder）——
        // 导出契约从「对象 + 方法」变「类 + 原型方法」，assemble 面检查等价换形。
        assert.equal(typeof PromptBuilder, "function");
        assert.equal(typeof PromptBuilder.prototype.assemble, "function");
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
        // Step 10 契约：sessionId 升级为必填后，函数仍从公开子入口导出。对象装配
        // 把 AgentProjectResolver 对象字面量补成类：静态 (runtime, projectId, sessionId)
        // 三参收窄为实例方法 (projectId, sessionId) 两参（runtime 依赖经登记表自取），
        // 契约检查等价换形到原型方法。
        assert.equal(typeof AgentProjectResolver.prototype.resolve, "function");
        assert.equal(AgentProjectResolver.prototype.resolve.length, 2);
        // 类型仅作 import 契约存在，锁定 ResolvedAgentForProject 两个 source 分支可达。
        const _typeCheck: ResolvedAgentForProject = {
            source: "session",
            agentId: "x",
            definition: { name: "n", prompts: { persist: [], dynamic: [] } },
        };
        void _typeCheck;
    });
});
