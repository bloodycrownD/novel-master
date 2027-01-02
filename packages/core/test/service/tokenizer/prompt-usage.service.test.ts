/**
 * PromptUsageManager.estimateSession（收窄后的会话 token 读口）：
 * build → 会话当前模型（modelManager.queryBySession；钉模型/会话兜底的
 * 优先级在该读口内单点判定）→ sessionUsageManager.contextUsage → 权重随
 * 读数带出；build 分段弃权沿 null、已知失败沿 err、解析不出模型
 * （AGENT_MODEL_NOT_SET）按无模型走起点权重；服务行 estimateSession 同一转调。
 *
 * 依赖全部登记行假件——build 全链与占用算法分别由 session-prompt-input 与
 * test/usage/session-usage 覆盖，本文件只锁编排壳的转调与通道语义。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PromptUsageManager } from "../../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";
import { DefaultPromptUsageService } from "../../../src/api/service/tokenizer/impl/default-prompt-usage.service.js";
import type { SessionRepository } from "../../../src/internal/domain/repository/session/impl/session.repository.js";
import type { SessionPromptInputManager } from "../../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { SessionUsageManager } from "../../../src/internal/domain/manager/usage/session-usage.manager.js";
import type { TokenEstimatorStateManager } from "../../../src/internal/domain/manager/usage/token-estimator-state.manager.js";
/** 夹具形状：与历史上提示词拼装产物的外壳同形（这两个用例在更早的接口变更后就已失效，这里只保证 import 存在）。 */
type SessionPromptInputBundle = { readonly definition: Record<string, unknown>; readonly layout: unknown; readonly ctx: { readonly workplaceDisplay: string; readonly messages: readonly NovelMasterChatMessage[] }; readonly input: { readonly messages: readonly NovelMasterChatMessage[] } };
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import { Session } from "../../../src/api/model/session/session.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { TOKEN_ESTIMATE_START_RATES } from "../../../src/api/common/token-estimate/token-feature-buckets.js";
import { AppError } from "../../../src/api/common/errors/app-error.js";
import { freshCore, getInternalRow, registerInternalRow } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

freshCore({} as TdbcConnection);

const MODEL_ID = "model-estimate-session";

/** build 假件的可编程行为。 */
interface BuildFake {
    readonly bail?: boolean;
}

let lastBuildOptions: { readonly shouldBail?: () => boolean } | undefined;
let lastRatesModelId: string | undefined;

function mount(options: { readonly build?: BuildFake; readonly modelErr?: boolean; readonly modelId?: string; readonly usage?: { readonly tokenCount: number; readonly contextWindow: number | null; readonly source: "provider" | "heuristic" } }): void {
    lastBuildOptions = undefined;
    lastRatesModelId = undefined;
    const messages: readonly NovelMasterChatMessage[] = [];
    const bundle: SessionPromptInputBundle = { definition: { name: "test", prompts: { system: "", persist: [], dynamic: [] }, ...(options.definitionModelId != null ? { model: options.definitionModelId } : {}) }, layout: { system: "", persist: [], dynamic: [] }, ctx: { workplaceDisplay: "", messages }, input: { messages } };
    const build = options.build ?? {};
    registerInternalRow("sessionPromptInputManager", {
        build: async (_scope: unknown, _definition: unknown, buildOptions?: { readonly shouldBail?: () => boolean }) => {
            lastBuildOptions = buildOptions;
            if (build.bail === true) {
                return Result.ok(null);
            }
            return Result.ok(bundle);
        },
    } as unknown as SessionPromptInputManager);
    registerInternalRow("sessionRepository", { queryById: async () => Result.ok(new Session("project-x", null, null, "agent-x", MODEL_ID)) } as unknown as SessionRepository);
    // 会话当前模型读口假件：queryBySession 由 options.modelControl 可编程（默认回 MODEL_ID）。
    registerInternalRow("modelManager", {
        queryBySession: async () => (options.modelErr === true
            ? Result.err(new AppError("AGENT_MODEL_NOT_SET"))
            : Result.ok({ id: options.modelId ?? MODEL_ID })),
    } as unknown as { queryBySession(sessionId: string): Promise<Result<{ id: string }, never>> });
    registerInternalRow("sessionUsageManager", {
        contextUsage: async () => Result.ok(options.usage ?? { tokenCount: 123, contextWindow: 128_000, source: "provider" }),
    } as unknown as SessionUsageManager);
    registerInternalRow("tokenEstimatorStateManager", {
        rates: async (savedModelId: string) => {
            lastRatesModelId = savedModelId;
            return { han: 2, latin: 1, digit: 1, hangul: 1, cyrillic: 1, emoji: 1, other: 1, message: 1, image: 1 };
        },
    } as unknown as TokenEstimatorStateManager);
}

describe("PromptUsageManager.estimateSession", () => {
    it("转调 contextUsage 并带出权重、模型身份与上下文窗口", async () => {
        mount({ usage: { tokenCount: 456, contextWindow: 200_000, source: "heuristic" } });
        const manager = getInternalRow("promptUsageManager");

        const stats = unwrapStats(await manager.estimateSession({ projectId: "project-x", sessionId: "sess-x" }));
        assert.equal(stats.tokenCount, 456);
        assert.equal(stats.contextWindow, 200_000);
        assert.equal(stats.source, "heuristic");
        assert.equal(stats.savedModelId, MODEL_ID);
        assert.equal(lastRatesModelId, MODEL_ID, "权重按解析出的模型取");
        assert.equal(stats.rates.han, 2);
    });

    // 「definition.model 优先于 agentConfig.modelId」用例已删：钉模型/会话兜底的
    // 优先级判定已下沉到 modelManager.queryBySession（definition.model ||
    // session.modelId 单点），由 model-manager 用例守着；本单元只消费它的读数。

    it("解析不出模型（AGENT_MODEL_NOT_SET）→ savedModelId 为空、权重走起点表", async () => {
        mount({ modelErr: true });
        const manager = getInternalRow("promptUsageManager");

        const stats = unwrapStats(await manager.estimateSession({ projectId: "project-x", sessionId: "sess-x" }));
        assert.equal(stats.savedModelId, undefined);
        assert.equal(lastRatesModelId, undefined, "无模型不按模型读权重");
        assert.deepEqual(stats.rates, TOKEN_ESTIMATE_START_RATES);
    });

    it("build 分段弃权（run 在途）沿 Result.ok(null)", async () => {
        mount({ build: { bail: true } });
        const manager = getInternalRow("promptUsageManager");

        const stats = await manager.estimateSession({ projectId: "project-x", sessionId: "sess-x" });
        assert.ok(stats.ok && stats.value === null);
    });

    it("shouldBail 透传 build 分段检查点", async () => {
        const shouldBail = (): boolean => false;
        mount({});
        const manager = getInternalRow("promptUsageManager");

        await manager.estimateSession({ projectId: "project-x", sessionId: "sess-x", shouldBail });
        assert.ok(lastBuildOptions?.shouldBail === shouldBail);
    });

    it("contextUsage 失败沿 Result.err 上行", async () => {
        mount({});
        registerInternalRow("sessionUsageManager", {
            contextUsage: async () => Result.err({ code: "TEST_READ_FAILED", message: "读口失败" } as never),
        } as unknown as SessionUsageManager);
        const manager = getInternalRow("promptUsageManager");

        const stats = await manager.estimateSession({ projectId: "project-x", sessionId: "sess-x" });
        assert.equal(stats.ok, false);
    });
});

describe("DefaultPromptUsageService.estimateSession", () => {
    it("服务行逐方法转调 promptUsageManager 行实例", async () => {
        mount({ usage: { tokenCount: 7, contextWindow: null, source: "provider" } });
        const service = new DefaultPromptUsageService();

        const stats = unwrapStats(await service.estimateSession({ projectId: "project-x", sessionId: "sess-x" }));
        assert.equal(stats.tokenCount, 7);
        assert.equal(stats.contextWindow, undefined);
        assert.equal(stats.source, "provider");
    });
});

/** 解包 Result 的 ok 值（err 即抛；弃权 null 也算意外）。 */
function unwrapStats(result: Awaited<ReturnType<PromptUsageManager["estimateSession"]>>) {
    if (!result.ok) {
        throw result.error;
    }
    assert.ok(result.value != null, "预期非弃权读数");
    return result.value;
}
