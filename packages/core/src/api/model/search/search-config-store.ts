import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { ResolvedEngineConfig } from "@/internal/domain/component/tool/search/types.js";
import type { CustomEngineDef, SearchEngineTemplate } from "./search-engine-template.js";

/** 对外公开的搜索配置（DTO 不含 key 明文，双端 UI / IPC / 描述快照共用）。 */
export interface SearchConfigPublic {
    /** 全部已知引擎，按 engineOrderV2 归一后顺序（含 DDG、预置与自定义实例）。 */
    readonly engines: readonly {
        readonly id: string;
        readonly name: string;
        readonly enabled: boolean;
        readonly needsKey: boolean;
        readonly hasKey: boolean;
        readonly needsBaseUrl: boolean;
        readonly baseUrl?: string;
        readonly isCustom: boolean;
        /** 参数说明（合并 presetOverrides 后的生效模板；DDG 取展示常量）——描述快照逐引擎段用。 */
        readonly paramHint: string;
    }[];
    /** 自定义实例定义（模板只含占位符）。 */
    readonly customEngines: readonly CustomEngineDef[];
    /** 预置模板覆盖状态回显（恢复默认按钮可见性；键 = 预置 id）。 */
    readonly presetOverrides: Readonly<Record<string, boolean>>;
    /** enabled ∩ 配置完整（= 串行链成员），按 engineOrderV2 序。 */
    readonly canRun: readonly string[];
}

/** 新建自定义引擎入参：`def` 由调用方生成（id 形如 `custom:{nanoid8}`），apiKey/baseUrl 拆分落库。 */
export interface CreateCustomEngineInput {
    readonly def: CustomEngineDef;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

/** 更新自定义引擎入参：apiKey/baseUrl 缺省保留、空串清除、非空覆盖。 */
export interface UpdateCustomEngineInput {
    readonly name?: string;
    readonly template?: SearchEngineTemplate;
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

/** 保存路径域校验的失败载荷：TOOL_SEARCH 两 key 的并集（参数类 + 模板类）。 */
export type SearchConfigSaveError = AppError<"TOOL_SEARCH_INVALID_ARGUMENT"> | AppError<"TOOL_SEARCH_TEMPLATE_INVALID">;

/**
 * 搜索配置存储（desktop / mobile runtime 用 core 导出的本工厂包
 * `kkv + secretStore` 装配；CLI 无 kkv 不装配）。写方法域校验失败经
 * `Result.err` 返回（v3 拍板：测试搜索按钮退役，`testEngine` 整链随撤，
 * 配置正确性由「保存即校验」+ 用户改 URL 后 canRun / 链解析同源判定兜底）；
 * 调用方（apps runtime / IPC 边界）负责把 err 转码为各自的失败形态。
 */
export interface SearchConfigStore {
    /** 读取对外配置（不含 key 明文）；KKV infra 失败沿 Err 接力（四期门⑦）。 */
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;
    /** 解析串行引擎链（语义同 {@link SearchConfig.resolveEngineChain}）。 */
    resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>>;
    /** 保存引擎 API key（预置与自定义统一通道；未知 engineId / 空串拒绝，防 dangling SKSP ref）。 */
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
    /** 删除自定义引擎：从 customEngines / engineOrderV2 / enabledEngines / engineBaseUrls prune 并清 SKSP ref。 */
    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>>;
    /** 写入预置模板覆盖（浅合并、嵌套对象整体替换；保存前校验 + 明文检测）。 */
    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<Result<void, SearchConfigSaveError | AppError>>;
    /** 恢复预置模板默认（删除覆盖条目）。 */
    resetPresetOverride(engineId: string): Promise<Result<void, AppError>>;
}
