/**
 * Search config service port（对外服务接口）：搜索引擎配置读写的唯一入口
 * （service-rules §4.1——SearchConfigStore 收回为内部存储，应用经本服务方法
 * 读写；方法面从 store 接口逐字转录，错误码与 `Result` 通道不变，
 * 两端 handler / deps 调用点方法名不变故零改动）。
 *
 * @module api/service/search/port/search-config.port
 */

import type { ResolvedEngineConfig } from "@/internal/domain/component/tool/search/search-engine.validator.js";
import type { SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { CreateCustomEngineInput, SearchConfigPublic, SearchConfigSaveError, UpdateCustomEngineInput } from "@/api/model/search/search-config-store.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * 搜索引擎配置服务（service-rules §4.1 新类；工厂 `SearchConfigFactory.createStore`
 * 返回本接口）。
 */
export interface SearchConfigService {
    /** 读取对外配置（不含 key 明文）；KKV infra 失败沿 Err 接力（四期门⑦）。 */
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;

    /** 解析串行引擎链（语义同 core 管理器 `SearchConfig.resolveEngineChain`）。 */
    resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>>;

    /** 保存引擎 API key（预置与自定义统一通道；未知 engineId / 空串拒绝，防 dangling secret 表里的名字）。 */
    saveEngineKey(engineId: string, apiKey: string): Promise<Result<void, AppError>>;

    /** 清除引擎 API key（未知 engineId 拒绝）。 */
    clearEngineKey(engineId: string): Promise<Result<void, AppError>>;

    /** 保存引擎顺序：动态已知 id 的不重复序列（未知 id 拒绝、缺项容忍，读侧归一补齐）。 */
    setEngineOrder(order: readonly string[]): Promise<Result<void, AppError>>;

    /** 开关引擎（只动 enabledEngines；未知 id 拒绝）。 */
    setEnabled(engineId: string, on: boolean): Promise<Result<void, AppError>>;

    /** 保存实例地址：空串清除；非空规范化（非法返回 err），服务 `{{baseUrl}}` 模板。 */
    setEngineBaseUrl(engineId: string, baseUrl: string): Promise<Result<void, AppError>>;

    /** 新建自定义引擎：校验模板 + 明文检测 + append engineOrderV2 + key/baseUrl 拆分落库。 */
    createCustomEngine(input: CreateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;

    /** 更新自定义引擎：模板重校验；apiKey/baseUrl 缺省保留、空串清除、非空覆盖。 */
    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;

    /** 删除自定义引擎：从 customEngines / engineOrderV2 / enabledEngines / engineBaseUrls prune 并清 secret 表里的名字。 */
    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>>;

    /** 写入预置模板覆盖（浅合并、嵌套对象整体替换；保存前校验 + 明文检测）。 */
    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<Result<void, SearchConfigSaveError | AppError>>;

    /** 恢复预置模板默认（删除覆盖条目）。 */
    resetPresetOverride(engineId: string): Promise<Result<void, AppError>>;
}
