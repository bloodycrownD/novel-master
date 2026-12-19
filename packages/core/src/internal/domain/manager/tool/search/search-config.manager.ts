/**
 * 搜索引擎配置存储与引擎链解析：读 KKV 配置（启用开关 / 排序 / 自定义实例 /
 * 预置覆盖 / 实例地址）与密钥管理器里的 API key，归一成读模型并解析可用引擎链。
 *
 * 存储键：`enabledEngines`、`engineOrderV2`、`customEngines`、`presetOverrides`、
 * `engineBaseUrls`（KKV 模块 `nm-search`）；API key 存在密钥管理器
 * `search/{engineId}/apiKey` ref。读路径容错归一（未知 id 丢弃、缺失项补尾），
 * 写路径校验失败沿 Result.err 返回，KKV / 密钥基础设施失败原样接力。
 */

import { Arrays } from "@/api/common/util/arrays.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { Kkv } from "@/api/model/kkv/kkv.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { CurlImportParser } from "@/internal/domain/component/tool/search/curl-import.parser.js";
import { DUCKDUCKGO_ENGINE_META, PRESET_ENGINE_TEMPLATES } from "@/api/model/search/preset-templates.js";
import { SearchEngineValidator, type ResolvedEngineConfig } from "../../../component/tool/search/search-engine.validator.js";
import type { CustomEngineDef, SearchEngineTemplate } from "@/api/model/search/search-engine-template.js";
import type { CreateCustomEngineInput, SearchConfigPublic, SearchConfigSaveError, UpdateCustomEngineInput } from "@/api/model/search/search-config-store.js";

/**
 * KKV 模块名。
 * nm-style: keep-public — index.ts 再导出（三端共享的 KKV 模块名契约，测试直引）。
 */
export const SEARCH_KKV_MODULE = "nm-search";

/** KKV 键：启用的引擎实例 id。 */
export const KEY_ENABLED_ENGINES = "enabledEngines";
/** KKV 键：全部已知引擎 id 的排序（顺序即串行降级链）。 */
export const KEY_ENGINE_ORDER_V2 = "engineOrderV2";
/** KKV 键：自定义引擎实例定义列表。 */
export const KEY_CUSTOM_ENGINES = "customEngines";
/** KKV 键：预置模板覆盖副本（按预置 id 索引）。 */
export const KEY_PRESET_OVERRIDES = "presetOverrides";
/** KKV 键：引擎实例地址（按引擎 id 索引）。 */
export const KEY_ENGINE_BASE_URLS = "engineBaseUrls";

const DUCKDUCKGO_ENGINE_ID = "duckduckgo";
const SEARXNG_ENGINE_ID = "searxng";
const PRESET_ENGINE_IDS: readonly string[] = Object.keys(PRESET_ENGINE_TEMPLATES);
const PRESET_TEMPLATES: Readonly<Record<string, SearchEngineTemplate>> = PRESET_ENGINE_TEMPLATES;
const DEFAULT_ENGINE_ORDER: readonly string[] = [...PRESET_ENGINE_IDS, DUCKDUCKGO_ENGINE_ID];
const DEFAULT_ENABLED_ENGINES: readonly string[] = [DUCKDUCKGO_ENGINE_ID];
const CUSTOM_ENGINE_ID_PATTERN = /^custom:[A-Za-z0-9_-]{1,64}$/;
const CUSTOM_ENGINE_PREFIX = "custom:";

/** 配置存储读口契约（store 不出厂，经 SearchConfigService 服务端口消费）。 */
export interface SearchConfigStore {
    /** 读取对外配置（不含 key 明文）。 */
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;
    /** 解析串行引擎链。 */
    resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>>;
    /** 保存引擎 API key（未知 engineId / 空串拒绝）。 */
    saveEngineKey(engineId: string, apiKey: string): Promise<Result<void, AppError>>;
    /** 清除引擎 API key（未知 engineId 拒绝）。 */
    clearEngineKey(engineId: string): Promise<Result<void, AppError>>;
    /** 保存引擎顺序：动态已知 id 的不重复序列（未知 id 拒绝，缺项容忍）。 */
    setEngineOrder(order: readonly string[]): Promise<Result<void, AppError>>;
    /** 开关引擎（只动 enabledEngines；未知 id 拒绝）。 */
    setEnabled(engineId: string, on: boolean): Promise<Result<void, AppError>>;
    /** 保存实例地址：空串清除；非空规范化（非法返回 err）。 */
    setEngineBaseUrl(engineId: string, baseUrl: string): Promise<Result<void, AppError>>;
    /** 新建自定义引擎：校验模板 + 明文检测 + append engineOrderV2 + key/baseUrl 拆分落库。 */
    createCustomEngine(input: CreateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;
    /** 更新自定义引擎：模板重校验；apiKey/baseUrl 缺省保留、空串清除、非空覆盖。 */
    updateCustomEngine(engineId: string, input: UpdateCustomEngineInput): Promise<Result<void, SearchConfigSaveError | AppError>>;
    /** 删除自定义引擎：prune 自定义列表 / 排序 / 启用集 / 地址并清密钥 ref。 */
    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>>;
    /** 写入预置模板覆盖（浅合并、嵌套对象整体替换；保存前校验 + 明文检测）。 */
    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<Result<void, SearchConfigSaveError | AppError>>;
    /** 恢复预置模板默认（删除覆盖条目）。 */
    resetPresetOverride(engineId: string): Promise<Result<void, AppError>>;
}

/** 一次读取归一后的存储状态（读模型与链解析共用）。 */
interface SearchEngineState {
    readonly order: readonly string[];
    readonly enabled: readonly string[];
    readonly customEngines: readonly CustomEngineDef[];
    readonly presetOverrides: Readonly<Record<string, Partial<SearchEngineTemplate>>>;
    readonly baseUrls: Readonly<Record<string, string>>;
}

/** 引擎模板唯一查表点（预置 ∪ presetOverrides 浅合并 ∪ customEngines；DDG 无模板）。 */
function effectiveTemplate(state: SearchEngineState, engineId: string): SearchEngineTemplate | undefined {
    if (engineId === DUCKDUCKGO_ENGINE_ID) {
        return undefined;
    }
    if (PRESET_ENGINE_IDS.includes(engineId)) {
        const preset = PRESET_TEMPLATES[engineId];
        if (preset == null) {
            return undefined;
        }
        const override = state.presetOverrides[engineId];
        return override == null ? preset : { ...preset, ...override };
    }
    return state.customEngines.find((def) => def.id === engineId)?.template;
}

/** 模板是否引用某占位符（url / headers 值 / defaultBody 任一命中）。 */
function templateReferences(template: SearchEngineTemplate, placeholder: "apiKey" | "baseUrl"): boolean {
    const token = `{{${placeholder}}}`;
    if (template.url.includes(token)) {
        return true;
    }
    if (Object.values(template.headers).some((value) => value.includes(token))) {
        return true;
    }
    return template.defaultBody?.includes(token) === true;
}

/** searxng 出厂示例地址未改 = 实例地址未配置（readConfig 与链解析同源判定）。 */
function isUnconfiguredSearxng(engineId: string, template: SearchEngineTemplate): boolean {
    return engineId === SEARXNG_ENGINE_ID && template.url === PRESET_ENGINE_TEMPLATES.searxng.url;
}

/** JSON 解析（损坏值归一为 undefined）。 */
function parseJson(raw: string | undefined): unknown {
    if (raw == null) {
        return undefined;
    }
    const parsed = Json.parseText(raw);
    return parsed.ok ? parsed.value : undefined;
}

/** 读取并归一全部存储状态（5 次 KKV 并行读；失败沿 Result.err 接力）。 */
async function readEngineState(): Promise<Result<SearchEngineState, AppError>> {
    const kkv = CoreContainer.get("kkvService");
    const results = await Promise.all([
        Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENGINE_ORDER_V2),
        Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENABLED_ENGINES),
        Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_CUSTOM_ENGINES),
        Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_PRESET_OVERRIDES),
        Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENGINE_BASE_URLS),
    ]);
    for (const result of results) {
        if (!result.ok) {
            return Result.err(result.error);
        }
    }
    const [orderValue, enabledValue, customValue, overridesValue, baseUrlsValue] = results.map((result) => (result.ok ? result.value : undefined));

    const parsedCustom = parseJson(customValue);
    const customEngines: CustomEngineDef[] = [];
    if (Array.isArray(parsedCustom)) {
        for (const item of parsedCustom) {
            if (!Guards.isRecord(item) || typeof item.id !== "string" || !item.id.startsWith(CUSTOM_ENGINE_PREFIX)) {
                continue;
            }
            if (customEngines.some((def) => def.id === item.id)) {
                continue;
            }
            const template = SearchEngineValidator.validateTemplate(item.template);
            if (!template.ok) {
                continue;
            }
            const name = typeof item.name === "string" && item.name.trim().length > 0 ? item.name.trim() : template.value.name;
            customEngines.push({ id: item.id, name, template: template.value, createdAt: typeof item.createdAt === "string" ? item.createdAt : "" });
        }
    }
    const knownIds = new Set<string>([...PRESET_ENGINE_IDS, DUCKDUCKGO_ENGINE_ID, ...customEngines.map((def) => def.id)]);

    const order: string[] = [];
    const parsedOrder = parseJson(orderValue);
    if (Array.isArray(parsedOrder)) {
        for (const item of parsedOrder) {
            if (typeof item === "string" && knownIds.has(item) && !order.includes(item)) {
                order.push(item);
            }
        }
    }
    for (const engineId of DEFAULT_ENGINE_ORDER) {
        if (knownIds.has(engineId) && !order.includes(engineId)) {
            order.push(engineId);
        }
    }
    for (const engineId of knownIds) {
        Arrays.pushIfAbsent(order, engineId);
    }

    const parsedEnabled = parseJson(enabledValue);
    const enabled: string[] = [];
    if (!Array.isArray(parsedEnabled)) {
        enabled.push(...DEFAULT_ENABLED_ENGINES);
    }
    else {
        for (const item of parsedEnabled) {
            if (typeof item === "string" && knownIds.has(item) && !enabled.includes(item)) {
                enabled.push(item);
            }
        }
    }

    const parsedOverrides = parseJson(overridesValue);
    const presetOverrides: Record<string, Partial<SearchEngineTemplate>> = {};
    if (Guards.isRecord(parsedOverrides)) {
        for (const engineId of PRESET_ENGINE_IDS) {
            const value = parsedOverrides[engineId];
            if (Guards.isRecord(value)) {
                presetOverrides[engineId] = value as Partial<SearchEngineTemplate>;
            }
        }
    }

    const parsedBaseUrls = parseJson(baseUrlsValue);
    const baseUrls: Record<string, string> = {};
    if (Guards.isRecord(parsedBaseUrls)) {
        for (const [engineId, value] of Object.entries(parsedBaseUrls)) {
            if (typeof value !== "string") {
                continue;
            }
            const normalized = SearchConfig.normalizeEngineBaseUrl(value);
            if (normalized != null) {
                baseUrls[engineId] = normalized;
            }
        }
    }

    return Result.ok({ order, enabled, customEngines, presetOverrides, baseUrls });
}

/** 单引擎解析（未配置返回 null 不入链）。 */
async function resolveOneEngine(state: SearchEngineState, apiKeys: Readonly<Record<string, string>>, engineId: string): Promise<ResolvedEngineConfig | null> {
    if (engineId === DUCKDUCKGO_ENGINE_ID) {
        return { engine: engineId };
    }
    const template = effectiveTemplate(state, engineId);
    if (template == null) {
        return null;
    }
    if (isUnconfiguredSearxng(engineId, template)) {
        return null;
    }
    let apiKey: string | undefined;
    if (templateReferences(template, "apiKey")) {
        const stored = apiKeys[SearchConfig.apiKeyRef(engineId)];
        if (stored == null || stored.length === 0) {
            return null;
        }
        apiKey = stored;
    }
    let baseUrl: string | undefined;
    if (templateReferences(template, "baseUrl")) {
        const stored = state.baseUrls[engineId];
        const normalized = stored == null ? null : SearchConfig.normalizeEngineBaseUrl(stored);
        if (normalized == null) {
            return null;
        }
        baseUrl = normalized;
    }
    return { engine: engineId, ...(apiKey == null ? {} : { apiKey }), ...(baseUrl == null ? {} : { baseUrl }), template };
}

/** 写入一个 KKV 键（JSON 序列化）。 */
const writeSearchKkv = (key: string, value: object): Promise<Result<void, AppError>> => Kkv.setJson(CoreContainer.get("kkvService"), SEARCH_KKV_MODULE, key, value);

/** 写入实例地址表：空对象删除键，否则整体覆盖。 */
const writeEngineBaseUrls = (baseUrls: Readonly<Record<string, string>>): Promise<Result<void, AppError>> => {
    if (Object.keys(baseUrls).length === 0) {
        return Kkv.deleteIfPresent(CoreContainer.get("kkvService"), SEARCH_KKV_MODULE, KEY_ENGINE_BASE_URLS);
    }
    return writeSearchKkv(KEY_ENGINE_BASE_URLS, baseUrls);
};

/** 保存路径模板校验：结构 + 明文密钥检测（含 paramHint）。 */
function validateTemplateForSave(raw: unknown): Result<SearchEngineTemplate, AppError<"TOOL_SEARCH_TEMPLATE_INVALID">> {
    const validated = SearchEngineValidator.validateTemplate(raw);
    if (!validated.ok) {
        return Result.err(validated.error);
    }
    if (CurlImportParser.findPlaintextSecrets(validated.value.paramHint).length === 0) {
        return Result.ok(validated.value);
    }
    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_secret_detected", params: { field: "paramHint" } } }));
}

/** 实例地址写入值归一：缺省 / 空白 = 清除（null）；非空非法 = err；合法 = 归一地址。 */
function normalizeBaseUrlForSave(baseUrl: string | undefined): Result<string | null, AppError<"TOOL_SEARCH_INVALID_ARGUMENT">> {
    if (baseUrl == null || baseUrl.trim().length === 0) {
        return Result.ok(null);
    }
    const normalized = SearchConfig.normalizeEngineBaseUrl(baseUrl);
    if (normalized != null) {
        return Result.ok(normalized);
    }
    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_searxng_base_url_invalid" } }));
}

function apiKeyRef(engineId: string): string {
    return `search/${engineId}/apiKey`;
}

/** 引擎实例地址规范化：仅 http/https、禁 userinfo、剥尾部斜杠与 search/hash；非法返回 null。 */
function normalizeEngineBaseUrl(value: string): string | null {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
        return null;
    }
    try {
        const url = new URL(trimmed);
        if (url.protocol !== "http:" && url.protocol !== "https:") {
            return null;
        }
        if (url.username || url.password) {
            return null;
        }
        url.pathname = url.pathname.replace(/\/+$/, "");
        url.search = "";
        url.hash = "";
        return url.toString().replace(/\/+$/, "");
    } catch {
        return null;
    }
}

export const SearchConfig = {
    apiKeyRef,

    normalizeEngineBaseUrl,

    /** 读取对外配置：5 次 KKV 并行读 + 需 key 引擎的密钥批量读。 */
    async read(): Promise<Result<SearchConfigPublic, AppError>> {
        const state = await readEngineState();
        if (!state.ok) {
            return Result.err(state.error);
        }
        const view = state.value;
        const keyEngineIds = view.order.filter((engineId) => {
            const template = effectiveTemplate(view, engineId);
            return template != null && templateReferences(template, "apiKey");
        });
        const foundKeys = await CoreContainer.get("secretManager").queryByRefs(keyEngineIds.map((engineId) => SearchConfig.apiKeyRef(engineId)));
        if (!foundKeys.ok) {
            return Result.err(foundKeys.error);
        }
        const hasKeys = new Set(keyEngineIds.filter((engineId) => foundKeys.value[SearchConfig.apiKeyRef(engineId)] != null));
        const engines = view.order.map((engineId) => {
            const template = effectiveTemplate(view, engineId);
            const needsKey = template != null && templateReferences(template, "apiKey");
            const needsBaseUrl = template != null && (templateReferences(template, "baseUrl") || isUnconfiguredSearxng(engineId, template));
            const baseUrl = view.baseUrls[engineId];
            const customName = view.customEngines.find((def) => def.id === engineId)?.name;
            const name = engineId === DUCKDUCKGO_ENGINE_ID ? DUCKDUCKGO_ENGINE_META.name : customName ?? template?.name ?? engineId;
            const paramHint = engineId === DUCKDUCKGO_ENGINE_ID ? DUCKDUCKGO_ENGINE_META.paramHint : template?.paramHint ?? "";
            return {
                id: engineId,
                name,
                enabled: view.enabled.includes(engineId),
                needsKey,
                hasKey: hasKeys.has(engineId),
                needsBaseUrl,
                ...(baseUrl == null ? {} : { baseUrl }),
                isCustom: engineId.startsWith(CUSTOM_ENGINE_PREFIX),
                paramHint,
            };
        });
        const canRun = engines
            .filter((engine) => {
                if (!engine.enabled) {
                    return false;
                }
                if (engine.needsKey && !engine.hasKey) {
                    return false;
                }
                if (engine.id === SEARXNG_ENGINE_ID) {
                    return !engine.needsBaseUrl;
                }
                return !engine.needsBaseUrl || engine.baseUrl != null;
            })
            .map((engine) => engine.id);
        const presetOverrides: Record<string, boolean> = {};
        for (const engineId of PRESET_ENGINE_IDS) {
            if (view.presetOverrides[engineId] != null) {
                presetOverrides[engineId] = true;
            }
        }
        return Result.ok({ engines, customEngines: view.customEngines, presetOverrides, canRun });
    },

    /** 解析串行引擎链：order → 过滤 enabled ∩ 配置完整 → 显式 engine 三分支。 */
    async resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>> {
        const state = await readEngineState();
        if (!state.ok) {
            return Result.err(state.error);
        }
        const view = state.value;
        const keyEngineIds = view.order.filter((engineId) => {
            const template = effectiveTemplate(view, engineId);
            return template != null && templateReferences(template, "apiKey");
        });
        const foundKeys = await CoreContainer.get("secretManager").queryByRefs(keyEngineIds.map((engineId) => SearchConfig.apiKeyRef(engineId)));
        if (!foundKeys.ok) {
            return Result.err(foundKeys.error);
        }
        const apiKeys = foundKeys.value;

        if (inputEngine != null) {
            if (!view.order.includes(inputEngine)) {
                return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: inputEngine } } }));
            }
            const pinnedTried = view.enabled.includes(inputEngine);
            if (pinnedTried) {
                const pinned = await resolveOneEngine(view, apiKeys, inputEngine);
                if (pinned != null) {
                    return Result.ok([pinned]);
                }
            }
            const startIndex = view.order.indexOf(inputEngine);
            for (const engineId of view.order.slice(startIndex)) {
                if (!view.enabled.includes(engineId)) {
                    continue;
                }
                if (engineId === inputEngine && pinnedTried) {
                    continue;
                }
                const resolved = await resolveOneEngine(view, apiKeys, engineId);
                if (resolved != null) {
                    return Result.ok([resolved]);
                }
            }
            return Result.ok([]);
        }

        const chain: ResolvedEngineConfig[] = [];
        for (const engineId of view.order) {
            if (!view.enabled.includes(engineId)) {
                continue;
            }
            const resolved = await resolveOneEngine(view, apiKeys, engineId);
            if (resolved != null) {
                chain.push(resolved);
            }
        }
        return Result.ok(chain);
    },

    /** 构造搜索配置存储：读写走 KKV 与密钥管理器（经容器取登记行）。 */
    createStore(): SearchConfigStore {
        return {
            readConfig() {
                return SearchConfig.read();
            },
            resolveEngineChain(inputEngine) {
                return SearchConfig.resolveEngineChain(inputEngine);
            },
            async saveEngineKey(engineId, apiKey) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const trimmed = apiKey.trim();
                if (trimmed.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_api_key_required" } }));
                }
                const saved = await CoreContainer.get("secretManager").insertByRef(SearchConfig.apiKeyRef(engineId), trimmed);
                if (!saved.ok) {
                    return Result.err(saved.error);
                }
                return Result.ok(undefined);
            },
            async clearEngineKey(engineId) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const deleted = await CoreContainer.get("secretManager").deleteByRefs([SearchConfig.apiKeyRef(engineId)]);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            },
            async setEngineOrder(order) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const knownIds = new Set(state.value.order);
                const seen = new Set<string>();
                for (const engineId of order) {
                    if (!knownIds.has(engineId) || seen.has(engineId)) {
                        return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_order_invalid", params: { order: JSON.stringify(order) } } }));
                    }
                    seen.add(engineId);
                }
                return writeSearchKkv(KEY_ENGINE_ORDER_V2, order);
            },
            async setEnabled(engineId, on) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const enabled = on ? [...new Set([...state.value.enabled, engineId])] : state.value.enabled.filter((id) => id !== engineId);
                return writeSearchKkv(KEY_ENABLED_ENGINES, enabled);
            },
            async setEngineBaseUrl(engineId, baseUrl) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const normalized = normalizeBaseUrlForSave(baseUrl);
                if (!normalized.ok) {
                    return Result.err(normalized.error);
                }
                const baseUrls = { ...state.value.baseUrls };
                if (normalized.value == null) {
                    delete baseUrls[engineId];
                }
                else {
                    baseUrls[engineId] = normalized.value;
                }
                const written = await writeEngineBaseUrls(baseUrls);
                if (!written.ok) {
                    return Result.err(written.error);
                }
                return Result.ok(undefined);
            },
            async createCustomEngine(input) {
                const { def } = input;
                if (!CUSTOM_ENGINE_ID_PATTERN.test(def.id)) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_template_invalid", params: { reason: `invalid custom engine id: ${def.id}` } } }));
                }
                const name = def.name.trim();
                if (name.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_template_invalid", params: { reason: "custom engine name is required" } } }));
                }
                const template = validateTemplateForSave(def.template);
                if (!template.ok) {
                    return Result.err(template.error);
                }
                const baseUrl = normalizeBaseUrlForSave(input.baseUrl);
                if (!baseUrl.ok) {
                    return Result.err(baseUrl.error);
                }
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (state.value.customEngines.some((existing) => existing.id === def.id)) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_template_invalid", params: { reason: `duplicate custom engine id: ${def.id}` } } }));
                }
                const apiKey = input.apiKey?.trim();
                const customEngine: CustomEngineDef = {
                    id: def.id,
                    name,
                    template: template.value,
                    createdAt: def.createdAt.trim().length > 0 ? def.createdAt : new Date().toISOString(),
                };
                const enginesSaved = await writeSearchKkv(KEY_CUSTOM_ENGINES, [...state.value.customEngines, customEngine]);
                if (!enginesSaved.ok) {
                    return Result.err(enginesSaved.error);
                }
                const orderSaved = await writeSearchKkv(KEY_ENGINE_ORDER_V2, [...state.value.order, def.id]);
                if (!orderSaved.ok) {
                    return Result.err(orderSaved.error);
                }
                if (apiKey != null && apiKey.length > 0) {
                    const saved = await CoreContainer.get("secretManager").insertByRef(SearchConfig.apiKeyRef(def.id), apiKey);
                    if (!saved.ok) {
                        return Result.err(saved.error);
                    }
                }
                if (baseUrl.value != null) {
                    const written = await writeEngineBaseUrls({ ...state.value.baseUrls, [def.id]: baseUrl.value });
                    if (!written.ok) {
                        return Result.err(written.error);
                    }
                }
                return Result.ok(undefined);
            },
            async updateCustomEngine(engineId, input) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const existing = state.value.customEngines.find((def) => def.id === engineId);
                if (existing == null) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const validated = input.template == null ? Result.ok(existing.template) : validateTemplateForSave(input.template);
                if (!validated.ok) {
                    return Result.err(validated.error);
                }
                const template = validated.value;
                let name: string;
                if (input.name != null) {
                    name = input.name.trim();
                }
                else if (input.template == null) {
                    name = existing.name;
                }
                else {
                    name = template.name;
                }
                if (name.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_template_invalid", params: { reason: "custom engine name is required" } } }));
                }
                const baseUrl = input.baseUrl == null ? undefined : normalizeBaseUrlForSave(input.baseUrl);
                if (baseUrl != null && !baseUrl.ok) {
                    return Result.err(baseUrl.error);
                }
                const apiKey = input.apiKey?.trim();
                const updated: CustomEngineDef = { ...existing, name, template };
                const updatedEngines = state.value.customEngines.map((def) => (def.id === engineId ? updated : def));
                const enginesSaved = await writeSearchKkv(KEY_CUSTOM_ENGINES, updatedEngines);
                if (!enginesSaved.ok) {
                    return Result.err(enginesSaved.error);
                }
                if (apiKey != null) {
                    const secretManager = CoreContainer.get("secretManager");
                    if (apiKey.length === 0) {
                        const deleted = await secretManager.deleteByRefs([SearchConfig.apiKeyRef(engineId)]);
                        if (!deleted.ok) {
                            return Result.err(deleted.error);
                        }
                    }
                    else {
                        const saved = await secretManager.insertByRef(SearchConfig.apiKeyRef(engineId), apiKey);
                        if (!saved.ok) {
                            return Result.err(saved.error);
                        }
                    }
                }
                if (baseUrl != null) {
                    const baseUrls = { ...state.value.baseUrls };
                    if (baseUrl.value == null) {
                        delete baseUrls[engineId];
                    }
                    else {
                        baseUrls[engineId] = baseUrl.value;
                    }
                    const written = await writeEngineBaseUrls(baseUrls);
                    if (!written.ok) {
                        return Result.err(written.error);
                    }
                }
                return Result.ok(undefined);
            },
            async deleteCustomEngine(engineId) {
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.customEngines.some((def) => def.id === engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const remainingEngines = state.value.customEngines.filter((def) => def.id !== engineId);
                const remainingOrder = state.value.order.filter((id) => id !== engineId);
                const remainingEnabled = state.value.enabled.filter((id) => id !== engineId);
                const enginesSaved = await writeSearchKkv(KEY_CUSTOM_ENGINES, remainingEngines);
                if (!enginesSaved.ok) {
                    return Result.err(enginesSaved.error);
                }
                const orderSaved = await writeSearchKkv(KEY_ENGINE_ORDER_V2, remainingOrder);
                if (!orderSaved.ok) {
                    return Result.err(orderSaved.error);
                }
                const enabledSaved = await writeSearchKkv(KEY_ENABLED_ENGINES, remainingEnabled);
                if (!enabledSaved.ok) {
                    return Result.err(enabledSaved.error);
                }
                const baseUrls = { ...state.value.baseUrls };
                delete baseUrls[engineId];
                const written = await writeEngineBaseUrls(baseUrls);
                if (!written.ok) {
                    return Result.err(written.error);
                }
                const deleted = await CoreContainer.get("secretManager").deleteByRefs([SearchConfig.apiKeyRef(engineId)]);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            },
            async updatePresetOverride(engineId, patch) {
                if (!PRESET_ENGINE_IDS.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const template = validateTemplateForSave({ ...PRESET_TEMPLATES[engineId], ...state.value.presetOverrides[engineId], ...patch });
                if (!template.ok) {
                    return Result.err(template.error);
                }
                return writeSearchKkv(KEY_PRESET_OVERRIDES, { ...state.value.presetOverrides, [engineId]: template.value });
            },
            async resetPresetOverride(engineId) {
                if (!PRESET_ENGINE_IDS.includes(engineId)) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_engine_not_found", params: { engine: engineId } } }));
                }
                const state = await readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const overrides = { ...state.value.presetOverrides };
                delete overrides[engineId];
                if (Object.keys(overrides).length === 0) {
                    const deleted = await Kkv.deleteIfPresent(CoreContainer.get("kkvService"), SEARCH_KKV_MODULE, KEY_PRESET_OVERRIDES);
                    if (!deleted.ok) {
                        return Result.err(deleted.error);
                    }
                }
                else {
                    const saved = await writeSearchKkv(KEY_PRESET_OVERRIDES, overrides);
                    if (!saved.ok) {
                        return Result.err(saved.error);
                    }
                }
                return Result.ok(undefined);
            },
        };
    },
} as const;
