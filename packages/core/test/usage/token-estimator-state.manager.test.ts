/**
 * TokenEstimatorStateManager：rates 三情形（无记录 / 坏 JSON / 正常记录）与
 * observe 四情形（正常写入、并发串行叠加、离群跳过、指纹不符重学、写库失败不抛）。
 *
 * 用手写可变假 ModelPort（Map 存估算列）+ bindContainer 直挂取件口，不走
 * CoreServices 装载链；估算列的真库往返由存储线 sqlite-model.repository 测试钉住。
 *
 * @module test/usage/token-estimator-state.manager
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from "@novel-master/core/model/message";
import { TokenFeatureBuckets, type TokenEstimateRequestView } from "../../src/api/common/token-estimate/token-feature-buckets.js";
import { Model } from "../../src/api/model/provider/model.js";
import type { ModelChanges } from "../../src/internal/domain/repository/model/port/model.port.js";
import { ModelDefaultSettingsFactory } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import { TokenEstimatorStateManager } from "../../src/internal/domain/manager/usage/token-estimator-state.manager.js";
import { TokenEstimatorAccumulator } from "../../src/internal/infra/token-estimator/logic/token-estimator-accumulator.js";
import { TokenEstimatorJson } from "../../src/internal/infra/token-estimator/logic/token-estimator-json.js";
import { TokenEstimatorSolver } from "../../src/internal/infra/token-estimator/logic/token-estimator-solver.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { ModelPort } from "../../src/internal/domain/repository/model/port/model.port.js";
import type { Pickup } from "../../src/api/registry/core-container.js";

/** 手写可变假仓储：只管估算列读写，写入记录留在 written 供断言。 */
function fakeModelRepository(initial: Record<string, string> = {}): ModelPort & { readonly written: ModelChanges[] } {
    const store = new Map<string, string | null>(Object.entries(initial));
    const written: ModelChanges[] = [];
    return {
        written,
        queryByParams: async () => Result.ok([]),
        queryById: async () => Result.ok(null),
        queryEstimatorById: async (id) => Result.ok(store.get(id) ?? null),
        insert: async () => Result.ok(undefined),
        updateByParams: async (changes) => {
            written.push(changes);
            if (changes.tokenEstimatorJson !== undefined) { store.set(changes.id, changes.tokenEstimatorJson); }
            return Result.ok(1);
        },
        deleteByParams: async () => Result.ok(0),
    } as unknown as ModelPort & { readonly written: ModelChanges[] };
}

/** 管理器直构 + bindContainer 挂假仓储：任何行名都取到同一个 repo（管理器只取 modelRepository 一行）。 */
function managerWith(repo: ModelPort): TokenEstimatorStateManager {
    const manager = new TokenEstimatorStateManager();
    manager.bindContainer({ get: () => repo } as unknown as Pickup);
    return manager;
}

function makeModel(): Model {
    return new Model("est-model", "provider-est", "vendor-est", "估算测试模型", ModelDefaultSettingsFactory.of("vendor-est"), true, 0, 0);
}

function view(text: string): TokenEstimateRequestView {
    return { messages: [NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).build()] };
}

/** 按起点权重现算与估算同量级的观测值（比率 ≈ 1，落在离群带宽内）。 */
function inBandTokens(text: string): number {
    return Math.max(1, Math.round(TokenFeatureBuckets.estimateRaw(text, TokenEstimatorSolver.GPT_START_RATES)));
}

describe("TokenEstimatorStateManager.rates", () => {
    it("无累加器记录 → gpt 起点权重", async () => {
        assert.deepEqual(await managerWith(fakeModelRepository()).rates("est-model"), TokenEstimatorSolver.GPT_START_RATES);
    });

    it("坏 JSON（解析失败 / 结构不对）→ gpt 起点权重", async () => {
        const manager = managerWith(fakeModelRepository({ "est-model": "not-json{", "est-bad-shape": JSON.stringify({ garbage: true }) }));
        assert.deepEqual(await manager.rates("est-model"), TokenEstimatorSolver.GPT_START_RATES);
        assert.deepEqual(await manager.rates("est-bad-shape"), TokenEstimatorSolver.GPT_START_RATES);
    });

    it("正常累加器记录 → 解出的当前权重", async () => {
        const model = makeModel();
        const state = TokenEstimatorAccumulator.observe(TokenEstimatorAccumulator.empty(`${model.providerId}:${model.vendorModelId}:1`), TokenFeatureBuckets.extractFeatures(view("你好 hello 123")), 500);
        const manager = managerWith(fakeModelRepository({ "est-model": TokenEstimatorJson.serialize(state) }));
        assert.deepEqual(await manager.rates("est-model"), TokenEstimatorSolver.solve(state));
    });
});

describe("TokenEstimatorStateManager.observe", () => {
    it("正常样本写回：观测数 +1，指纹 = 服务商 id + 厂商模型名 + 结构版本", async () => {
        const model = makeModel();
        const repo = fakeModelRepository();
        await managerWith(repo).observe(model, view("你好 world 试试"), inBandTokens("你好 world 试试"));
        const state = TokenEstimatorJson.parse(repo.written[0]!.tokenEstimatorJson);
        assert.ok(state != null);
        assert.equal(state.observations, 1);
        assert.equal(state.fingerprint, `${model.providerId}:${model.vendorModelId}:1`);
    });

    it("同模型并发两次观测串行叠加，结果与一次性按序叠加相同", async () => {
        const model = makeModel();
        const repo = fakeModelRepository();
        const manager = managerWith(repo);
        const first = view("中文内容 abc");
        const second = view("more text 喵");
        const firstTokens = inBandTokens("中文内容 abc");
        const secondTokens = inBandTokens("more text 喵");
        await Promise.all([manager.observe(model, first, firstTokens), manager.observe(model, second, secondTokens)]);
        const state = TokenEstimatorJson.parse(repo.written.at(-1)!.tokenEstimatorJson);
        assert.ok(state != null);
        assert.equal(state.observations, 2, "并发调用被串行链排平，不互相覆盖");
        const expected = TokenEstimatorAccumulator.observe(TokenEstimatorAccumulator.observe(TokenEstimatorAccumulator.empty(state.fingerprint), TokenFeatureBuckets.extractFeatures(first), firstTokens), TokenFeatureBuckets.extractFeatures(second), secondTokens);
        assert.deepEqual(state, expected);
    });

    it("离群样本（与当前估算比超出带宽）跳过，不发生写回", async () => {
        const model = makeModel();
        const repo = fakeModelRepository();
        const manager = managerWith(repo);
        await manager.observe(model, view("普通文本一下"), inBandTokens("普通文本一下"));
        assert.equal(repo.written.length, 1);
        await manager.observe(model, view("普通文本一下"), 999_999_999);
        assert.equal(repo.written.length, 1, "离群观测丢弃，不写库");
    });

    it("存量指纹不符（模型改绑服务商 / 厂商模型名）→ 旧累加器作废从空开始", async () => {
        const model = makeModel();
        const stale = TokenEstimatorAccumulator.observe(TokenEstimatorAccumulator.empty("old-provider:old-vendor:1"), TokenFeatureBuckets.extractFeatures(view("旧数据")), 1000);
        const repo = fakeModelRepository({ "est-model": TokenEstimatorJson.serialize(stale) });
        const text = "新的观测内容";
        await managerWith(repo).observe(model, view(text), inBandTokens(text));
        const state = TokenEstimatorJson.parse(repo.written[0]!.tokenEstimatorJson);
        assert.ok(state != null);
        assert.equal(state.observations, 1, "旧观测数不带入");
        assert.equal(state.fingerprint, `${model.providerId}:${model.vendorModelId}:1`);
    });

    it("读失败 / 写失败都不抛（best-effort 只记日志），rates 读失败回起点", async () => {
        const repo: ModelPort = {
            queryByParams: async () => Result.ok([]),
            queryById: async () => Result.ok(null),
            queryEstimatorById: async () => Result.err({ key: "INFRA_UNEXPECTED_ERROR" } as never),
            insert: async () => Result.ok(undefined),
            updateByParams: async () => Result.err({ key: "INFRA_UNEXPECTED_ERROR" } as never),
            deleteByParams: async () => Result.ok(0),
        };
        const manager = managerWith(repo);
        const model = makeModel();
        await assert.doesNotReject(() => manager.observe(model, view("hello"), 10));
        assert.deepEqual(await manager.rates("est-model"), TokenEstimatorSolver.GPT_START_RATES);
    });
});
