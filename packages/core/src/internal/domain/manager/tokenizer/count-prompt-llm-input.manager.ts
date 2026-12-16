/**
 * 统一 prompt token 计数编排（manager）——拼串 → 家族解析 → L1 整串缓存 →
 * 家族计数器 → 口径归一 → L1 写回，取消沿异常通道穿透。
 *
 * gpt 系「用哪张编码表」的查表是 tiktoken 计数器的内部细节
 * （`TokenizerFamilyResolver.toTiktokenModel`），编排层与上层调用方都不调用（D3）。计数器实现方的降级
 * （资产失败退 cl100k 近似）由各实现自行处理并以读数的 `estimated` 如实标记；实现
 * 内未防护的 encode 运行时异常在本层退 heuristic 兜底档（旧驱动 catch-all 语义随
 * 编排上移）；本层只按 `counterKind = estimated ? "heuristic" : counter.family` 归一口径。
 *
 * @module domain/manager/tokenizer/count-prompt-llm-input
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { TokenCountCancelledError, TokenizerRegistry, type TokenCountReading } from "@/api/driver/nmtp.js";
import { TokenizerFamilyResolver } from "@/api/common/tokenizer/resolve-tokenizer-family.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { TokenCountTools } from "@/internal/domain/component/tokenizer/serialize-tools-for-token-count.js";
import type { PromptWholeCache } from "@/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import { TokenChunkCache } from "@/internal/domain/manager/tokenizer/token-chunk-cache.manager.js";
import type { PromptUsageApprox } from "@/internal/domain/manager/tokenizer/prompt-usage-approx.manager.js";
import type { TokenChunkCachePort } from "@/api/model/tokenizer/token-chunk-cache.js";
import { SqliteSavedModelRepository } from "@/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import type { PromptTokenCountResult } from "@/internal/domain/repository/tokenizer/port/count-prompt-llm-input.port.js";
// 计数契约类型经管理器转出（服务层不碰存储守卫：api/service 不直取 repo 面类型，
// 管理器是编排归属，服务经这里取同一类型，单一语义源不变）。
export type { PromptTokenCountResult };

import type { CountPromptLlmInputParams } from "@/api/model/tokenizer/count-prompt-llm-input-params.js";

/**
 * 统一 prompt token 计数编排（原 PromptLlmInputCount 对象字面量补成类，登记
 * 内部行 promptLlmInputCount）：依赖构造参数改取值属性（对象装配拍板②）——
 * 家族注册中心直用驱动出口的 TokenizerRegistry 登记表常量（行
 * tokenizerFamilyRegistry 退役）；vendor model 解析旗标 params.resolveVendorModelId
 * 是上游装配语义（缺省 false 跳过解析、savedModelId 原样作 vendor 身份，true 才经
 * 取值属性现取 savedModel 仓储解析——恒取会改压缩评估路径的计数口径）。
 * 无内存状态，方法体逐字保留（成员互调从对象名改 this），与原单例语义一致。
 */
export class PromptLlmInputCount {
    // 两层 token 缓存（常驻内部行，对象装配拍板②）：依赖经取值属性取，缓存键/scope/载荷契约经 TokenChunkCache 静态成员。
    private get promptWholeCache(): PromptWholeCache { return CoreContainer.get("promptWholeCache"); }
    private get tokenChunkCache(): TokenChunkCache { return CoreContainer.get("tokenChunkCache"); }
    private get promptUsageApprox(): PromptUsageApprox { return CoreContainer.get("promptUsageApprox"); }

    /** 事务外仓储取件口（内部行 repos）：vendor model 解析的 savedModel findById 段经它按当代连接现取。 */
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /**
   * 唯一计数入口：savedModel → vendorModel、override 解析、家族解析、提示词拼串
   * （含 tools）、L1 整串缓存、家族计数器调用、口径归一、L1 写回。取消
   * （TokenCountCancelledError）原样上抛，不 catch 成兜底（C3）——取消轮到不了
   * L1 写回那一行；其余计数异常退 heuristic 兜底档（近似读数、压缩评估照常，
   * 不因一次 WASM encode 异常打挂整轮 run）。
   */
    async count(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        const { savedModelId, layout, ctx } = params;
        // 1. savedModelId → vendorModelId（现状逻辑）。
        const vendorModelId = await this.resolveVendorModelIdFromSaved(savedModelId, params.resolveVendorModelId);
        // 2. override 解析：显式实参优先，其次注册中心的偏好读口槽，缺省 auto。
        const override = params.tokenizerOverride ?? (await TokenizerRegistry.getTokenizerOverride?.()) ?? "auto";
        // 3. 家族解析（core 单源，不动）。
        const family = TokenizerFamilyResolver.resolve(vendorModelId, override);
        // 4. 拼串：提示词 + tools 段同串（空 tools 拼接恒等；压缩评估必须传 tools 的约定见 port 注释）。
        const serializedResolved = await CoreContainer.get("promptBuilder").cliText(layout, ctx);
        if (!serializedResolved.ok) {
            return Result.err(serializedResolved.error);
        }
        const serialized = serializedResolved.value + TokenCountTools.serialize(params.tools);
        // 5. L1 整串缓存（从两驱动的 count() 上移）：scope 四段身份 + 整串指纹；驱动
        // 内部查缓存一律传空 sessionId（键含内容指纹，跨会话共享安全；会话语义由读口层决定）。
        const scope = TokenChunkCache.buildCounterScope({ vendorModelId, tokenizerOverride: override, tokenizerFamily: family, driverName: TokenizerRegistry.driverName });
        const contentHash = TokenChunkCache.chunkHash16(serialized);
        const cached = this.promptWholeCache.lookup("", scope, contentHash);
        if (cached != null) {
            return Result.ok(pack(savedModelId, vendorModelId, family, cached.tokenCount, cached.counterKind, cached.estimated));
        }
        // 6. L1 miss → 家族计数器；未注册的家族回落 approximation（驱动注册表即路由表）。
        // 构造注入：编码表选择内聚在工厂解析里（countText 只数文本）；L2 块缓存端口
        // 由 manager 拼好 scope 绑定后交给实现切块消费（实现不拼键、生命周期归 manager）。
        const chunks: TokenChunkCachePort = {
            lookup: (chunk) => this.tokenChunkCache.lookup(TokenChunkCache.chunkHash16(chunk), scope),
            record: (chunk, count) => this.tokenChunkCache.record(TokenChunkCache.chunkHash16(chunk), scope, count),
        };
        const counterModel = { vendorModelId, tokenizerOverride: override, ...(params.sessionId != null ? { sessionId: params.sessionId } : {}) };
        const counter = TokenizerRegistry.forFamily(family, { model: counterModel, chunks }) ?? this.promptUsageApprox.approximationCounter();
        // 7/9. 计数 + 取消穿透 + 异常兜底：TokenCountCancelledError 原样上抛（C3——
        // 取消轮到不了第 8 步写回，也不落兜底重算）；其余计数异常沿旧驱动 catch-all
        // 语义退 heuristic 兜底档（cl100k 优先 → 字符折算最后一级，读数恒 estimated:true
        // → 归一 heuristic），压缩评估照常拿到读数。兜底消费注册表里的 heuristic 工厂
        // （驱动 cl100k 口径），无驱动才落近似链管理器的字符折算 approximation。
        let reading: TokenCountReading;
        try {
            reading = await counter.countText(serialized);
        } catch (error) {
            // nm-throw: keep — 本项目内部约定（C3 取消哨兵）：RN 驱动桥与家族计数器实现抛
            // TokenCountCancelledError，本 manager 原样穿透、不得吞成兜底；依赖方是 mobile
            // chat-prompt-tokens.service 的 instanceof catch（取消轮收场），SDK 不检查该型。
            if (error instanceof TokenCountCancelledError) {
                throw error;
            }
            reading = await (TokenizerRegistry.forFamily("heuristic", { model: counterModel, chunks }) ?? this.promptUsageApprox.approximationCounter()).countText(serialized);
        }
        // 口径归一（D5）：estimated 只在「该家族自己的真分词器」时为 false，此时 kind
        // 才配报家族名；强制档/降级近似一律归 heuristic。
        const counterKind = reading.estimated ? "heuristic" : family;
        // 8. L1 写回（精确档由 record 内部收进 KKV pending，估算档不落盘）。
        this.promptWholeCache.record("", scope, contentHash, { tokenCount: reading.tokenCount, counterKind, estimated: reading.estimated });
        return Result.ok(pack(savedModelId, vendorModelId, family, reading.tokenCount, counterKind, reading.estimated));
    }

    async resolveVendorModelIdFromSaved(savedModelId: string, resolveVendorModelId?: boolean): Promise<string> {
        if (resolveVendorModelId !== true) {
            return savedModelId;
        }
        const saved = await this.repos.get(SqliteSavedModelRepository).findById(savedModelId.trim());
        if (!saved.ok || saved.value == null) {
            return savedModelId;
        }
        return saved.value.vendorModelId;
    }

    /**
   * 无驱动/异常兜底（取代 countHeuristicOnly）：serialize + approximation，
   * 不进任何缓存。nm-style: keep-public — desktop 跨包消费（fallback 档）。
   */
    async countApproximate(params: CountPromptLlmInputParams): Promise<Result<PromptTokenCountResult, AppError>> {
        const { savedModelId, layout, ctx } = params;
        const vendorModelId = await this.resolveVendorModelIdFromSaved(savedModelId, params.resolveVendorModelId);
        const family = TokenizerFamilyResolver.resolve(vendorModelId, "auto");
        const serializedResolved = await CoreContainer.get("promptBuilder").cliText(layout, ctx);
        if (!serializedResolved.ok) {
            return Result.err(serializedResolved.error);
        }
        const reading = await this.promptUsageApprox.approximationCounter().countText(serializedResolved.value + TokenCountTools.serialize(params.tools));
        return Result.ok(pack(savedModelId, vendorModelId, family, reading.tokenCount, "heuristic", true));
    }
}

function pack(savedModelId: string, vendorModelId: string, tokenizerFamily: PromptTokenCountResult["tokenizerFamily"], tokenCount: number, counterKind: PromptTokenCountResult["counterKind"], estimated: boolean): PromptTokenCountResult {
    return { tokenCount, counterKind, estimated, savedModelId, vendorModelId, tokenizerFamily };
}
