/**
 * 按模型读写 token 估算累加器。
 *
 * 读侧（rates）：读模型列的累加器 JSON 解出当前权重，读不到、读失败或
 * JSON 坏了一律回 gpt 起点权重，不阻断读数。写侧（observe）：叠加一次
 * 观测后写回模型列；同一模型的写回在进程内串行（一个按 id 挂链的
 * promise 链），链节里重读最新累加器再叠加，主运行与子代理之间不互相
 * 覆盖。指纹（服务商 id + 厂商模型名 + 结构版本）与存量不一致时旧累加
 * 器作废、从空状态重学。两侧都是 best-effort：失败只记日志，不抛、不
 * 影响运行。
 *
 * @module domain/manager/usage/token-estimator-state
 */

import { TOKEN_ESTIMATE_START_RATES, TokenFeatureBuckets, type TokenEstimateRates } from "@/api/common/token-estimate/token-feature-buckets.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import type { LlmRequestContent } from "@/api/model/llm/index.js";
import type { Model } from "@/api/model/provider/model.js";
import { TokenEstimatorAccumulator } from "@/internal/infra/token-estimator/logic/token-estimator-accumulator.js";
import { TokenEstimatorJson } from "@/internal/infra/token-estimator/logic/token-estimator-json.js";
import { TokenEstimatorSolver } from "@/internal/infra/token-estimator/logic/token-estimator-solver.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("usage.token-estimator-state");

/** 指纹里的结构版本号：特征口径或累加器结构变化时递增，旧数据自动作废重学。 */
const FINGERPRINT_SCHEMA_VERSION = 1;

export class TokenEstimatorStateManager extends BaseManager {
    protected readonly row = "tokenEstimatorStateManager";

    private get modelRepository() { return this.container.get("modelRepository"); }

    /** 每个已观测模型的写回链尾：下一个 observe 排在它后面，进程内按模型串行。 */
    // 进程内去重状态，不是事务状态：本行在事务范围名单里，事务中新建的实例必须看到同一份，所以挂在类上。
    private static readonly writeChains = new Map<string, Promise<void>>();

    /** 解出该模型当前权重；无记录、坏 JSON、读失败都回 gpt 起点权重。 */
    async rates(savedModelId: string): Promise<TokenEstimateRates> {
        const found = await this.modelRepository.queryEstimatorById(savedModelId);
        if (!found.ok) {
            log.error("token_estimator_read_failed", { stage: "rates", savedModelId, error: found.error });
            return { ...TOKEN_ESTIMATE_START_RATES };
        }
        return TokenEstimatorSolver.solve(TokenEstimatorJson.parse(found.value));
    }

    /**
   * 叠加一次观测并写回模型列（best-effort，失败只记日志）。离群样本
   * （与当前权重估算之比超出带宽）直接丢弃，不污染矩阵。
   */
    async observe(savedModel: Model, content: LlmRequestContent, inputTokens: number): Promise<void> {
        const savedModelId = savedModel.id;
        const previous = TokenEstimatorStateManager.writeChains.get(savedModelId) ?? Promise.resolve();
        const run = previous.then(async () => {
            try {
                const fingerprint = `${savedModel.providerId}:${savedModel.vendorModelId}:${FINGERPRINT_SCHEMA_VERSION}`;
                const found = await this.modelRepository.queryEstimatorById(savedModelId);
                if (!found.ok) {
                    log.error("token_estimator_read_failed", { stage: "observe", savedModelId, error: found.error });
                    return;
                }
                const parsed = TokenEstimatorJson.parse(found.value);
                // 坏 JSON 或指纹不符（模型改绑服务商 / 改厂商模型名 / 结构升级）都当没学过，从空状态重学。
                const state = parsed != null && parsed.fingerprint === fingerprint ? parsed : TokenEstimatorAccumulator.empty(fingerprint);
                const features = TokenFeatureBuckets.extractFeatures(content);
                if (TokenEstimatorSolver.isOutlier(state, features, inputTokens)) {
                    log.warn("token_estimator_outlier_skipped", { stage: "observe", savedModelId, inputTokens });
                    return;
                }
                const serialized = TokenEstimatorJson.serialize(TokenEstimatorAccumulator.observe(state, features, inputTokens));
                const written = await this.modelRepository.updateByParams({ id: savedModelId, tokenEstimatorJson: serialized });
                if (!written.ok) {
                    log.error("token_estimator_write_failed", { stage: "observe", savedModelId, error: written.error });
                }
            } catch (e) {
                // 旁路通道：解析 / 序列化的不变量异常也只记日志，一次成功的模型响应不能变成运行失败。
                log.error("token_estimator_observe_failed", { stage: "observe", savedModelId, error: e });
            }
        });
        TokenEstimatorStateManager.writeChains.set(savedModelId, run);
        await run;
    }
}
