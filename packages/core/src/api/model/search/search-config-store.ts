import type { AppError } from "@/api/common/errors/app-error.js";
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
