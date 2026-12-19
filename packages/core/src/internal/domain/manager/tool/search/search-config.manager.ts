/**
 * 搜索引擎配置存储（core 纯逻辑，kkv 与密钥管理器经容器取登记行）：key 明文经
 * 密钥管理器存储于 `search/{engineId}/apiKey` ref，其余配置（启用开关 / 排序 / 自定义
 * 实例 / 预置覆盖 / 实例地址）存 KKV 模块 `nm-search`——形态照云同步先例。
 *
 * 存储布局（SPEC web-search-curl §5，全部新键；旧 `engineOrder` /
 * `searxngBaseUrl` 读路径已删除，存量丢弃）：
 * - `enabledEngines`：启用的实例 id，缺省 `["duckduckgo"]`；
 * - `engineOrderV2`：全部已知 id 的排序，缺省六预置 + DDG 出厂序（DDG 队尾）；
 * - `customEngines`：自定义实例定义（模板只含占位符，明文 key / baseUrl 另存）；
 * - `presetOverrides`：预置模板覆盖副本（恢复默认 = 删除该键下条目）；
 * - `engineBaseUrls`：自定义实例 `{{baseUrl}}` 模板的实例地址槽位（v3 起出厂
 *   模板零 `{{baseUrl}}` 引用——searxng 已改完整端点，未配置判定见 isUnconfiguredSearxng）。
 *
 * 动态已知全集 = 六预置 id ∪ {duckduckgo} ∪ customEngines 现存 id：顺序归一、
 * 开关归一、显式 engine 已知性判定、模板查找全部以它为准。读路径容错归一
 * （未知 id 丢弃、缺失项补尾），写路径校验失败经 `Result.err` 返回（错误码 +
 * i18n descriptor 不变）；KKV 非 NOT_FOUND 的基础设施失败沿 `Result.err`
 * 接力（四期门⑦），由调用边界转码各自的失败形态。
 *
 * @module domain/manager/tool/search/search-config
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
// 对外配置 DTO 住 api/model/search（对外数据契约）；实现与存储读口契约留本文件。
import type { CreateCustomEngineInput, SearchConfigPublic, SearchConfigSaveError, UpdateCustomEngineInput } from "@/api/model/search/search-config-store.js";

/**
 * KKV 模块名（照 nm-cloud-sync 命名先例）。
 *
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

/** KKV 键：引擎实例地址（按引擎 id 索引；自定义实例 {{baseUrl}} 模板的实例地址槽位）。 */
export const KEY_ENGINE_BASE_URLS = "engineBaseUrls";

/** DDG 内置代码引擎 id。 */
const DUCKDUCKGO_ENGINE_ID = "duckduckgo";

/** searxng 引擎 id（出厂 URL 即示例实例地址，未改即视为未配置）。 */
const SEARXNG_ENGINE_ID = "searxng";

/** 出厂预置 id 列表（对象声明序即出厂序）。 */
const PRESET_ENGINE_IDS: readonly string[] = Object.keys(PRESET_ENGINE_TEMPLATES);

/** 出厂预置模板表（只读索引视图，免去逐处字面量断言）。 */
const PRESET_TEMPLATES: Readonly<Record<string, SearchEngineTemplate>> = PRESET_ENGINE_TEMPLATES;

/** 出厂缺省排序：六预置 + DDG 队尾。 */
const DEFAULT_ENGINE_ORDER: readonly string[] = [...PRESET_ENGINE_IDS, DUCKDUCKGO_ENGINE_ID];

/** 出厂缺省启用集：仅 DDG（开箱即用，PRD R1.2）。 */
const DEFAULT_ENABLED_ENGINES: readonly string[] = [DUCKDUCKGO_ENGINE_ID];

/** 自定义实例 id 形态：`custom:{nanoid8}`（进密钥 ref，禁斜杠）。 */
const CUSTOM_ENGINE_ID_PATTERN = /^custom:[A-Za-z0-9_-]{1,64}$/;

/** 自定义实例 id 前缀。 */
const CUSTOM_ENGINE_PREFIX = "custom:";

/**
 * 搜索配置存储（desktop / mobile runtime 用 core 导出的本工厂包
 * `kkv + 密钥管理器` 装配；CLI 无 kkv 不装配）。写方法域校验失败经
 * `Result.err` 返回（v3 拍板：测试搜索按钮退役，`testEngine` 整链随撤，
 * 配置正确性由「保存即校验」+ 用户改 URL 后 canRun / 链解析同源判定兜底）；
 * 调用方（apps runtime / IPC 边界）负责把 err 转码为各自的失败形态。
 * 存储读口契约真源住本文件（自 api/model/search/search-config-store.ts 归位：
 * 纯逻辑层类型上不许有返回 Promise 的函数成员；store 不出厂，经
 * `SearchConfigService` 服务端口消费）。
 */
export interface SearchConfigStore {
    /** 读取对外配置（不含 key 明文）；KKV infra 失败沿 Err 接力（四期门⑦）。 */
    readConfig(): Promise<Result<SearchConfigPublic, AppError>>;
    /** 解析串行引擎链（语义同 {@link SearchConfig.resolveEngineChain}）。 */
    resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>>;
    /** 保存引擎 API key（预置与自定义统一通道；未知 engineId / 空串拒绝，防 dangling 密钥 ref）。 */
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
    /** 删除自定义引擎：从 customEngines / engineOrderV2 / enabledEngines / engineBaseUrls prune 并清密钥 ref。 */
    deleteCustomEngine(engineId: string): Promise<Result<void, AppError>>;
    /** 写入预置模板覆盖（浅合并、嵌套对象整体替换；保存前校验 + 明文检测）。 */
    updatePresetOverride(engineId: string, patch: Partial<SearchEngineTemplate>): Promise<Result<void, SearchConfigSaveError | AppError>>;
    /** 恢复预置模板默认（删除覆盖条目）。 */
    resetPresetOverride(engineId: string): Promise<Result<void, AppError>>;
}

/** 一次读取归一后的存储状态（读模型与链解析共用，避免两份归一逻辑）。 */
interface SearchEngineState {
    readonly order: readonly string[];
    readonly enabled: readonly string[];
    readonly customEngines: readonly CustomEngineDef[];
    readonly presetOverrides: Readonly<Record<string, Partial<SearchEngineTemplate>>>;
    readonly baseUrls: Readonly<Record<string, string>>;
}

/** 单引擎解析（key / baseUrl 就绪判据；未配置返回 null 不入链）。view 即 state.value，参数只收 state。 */
const resolveOneEngine = async (state: SearchEngineState, apiKeys: Readonly<Record<string, string>>, engineId: string): Promise<ResolvedEngineConfig | null> => {
    if (engineId === DUCKDUCKGO_ENGINE_ID) {
        return { engine: engineId };
    }
    const template = SearchConfig.effectiveTemplate(state, engineId);
    if (template == null) {
        return null;
    }
    // searxng 无密钥且 URL 是完整端点：URL 仍等于出厂示例实例地址时视为未配置，不入链
    // （与 readConfig 的 needsBaseUrl 同源判定）。
    if (SearchConfig.isUnconfiguredSearxng(engineId, template)) {
        return null;
    }
    let apiKey: string | undefined;
    if (SearchConfig.templateReferences(template, "apiKey")) {
        const stored = apiKeys[SearchConfig.apiKeyRef(engineId)];
        if (stored == null || stored.length === 0) {
            return null;
        }
        apiKey = stored;
    }
    let baseUrl: string | undefined;
    if (SearchConfig.templateReferences(template, "baseUrl")) {
        const stored = state.baseUrls[engineId];
        const normalized = stored == null ? null : SearchConfig.normalizeEngineBaseUrl(stored);
        if (normalized == null) {
            return null;
        }
        baseUrl = normalized;
    }
    return {
        engine: engineId,
        ...(apiKey == null ? {} : { apiKey }),
        ...(baseUrl == null ? {} : { baseUrl }),
        template,
    };
};

/** KKV 写入句柄（模块名固定 `nm-search`，值 JSON 序列化；行经取值属性取）。 */
const writeSearchKkv = (key: string, value: object): Promise<Result<void, AppError>> => Kkv.setJson(CoreContainer.get("kkvService"), SEARCH_KKV_MODULE, key, value);

/** 实例地址表写入：空 Map 走 deleteIfPresent 清键，否则整体覆盖。 */
const writeEngineBaseUrls = async (baseUrls: Readonly<Record<string, string>>): Promise<Result<void, AppError>> => {
    const kkv = CoreContainer.get("kkvService");
    if (Object.keys(baseUrls).length === 0) {
        return Kkv.deleteIfPresent(kkv, SEARCH_KKV_MODULE, KEY_ENGINE_BASE_URLS);
    }
    return writeSearchKkv(KEY_ENGINE_BASE_URLS, baseUrls);
};

export const SearchConfig = {
    /** 密钥 ref：引擎 API key（预置与自定义统一通道；自定义实例 ref 含 `custom:` 前缀）。 */
    apiKeyRef(engineId: string): string {
        return `search/${engineId}/apiKey`;
    },

    /**
   * 引擎实例地址规范化（原 normalizeSearxngBaseUrl 泛化）：仅 http/https、
   * 禁 userinfo、剥 path 尾部斜杠与 search/hash；非法返回 null。
   */
    normalizeEngineBaseUrl(value: string): string | null {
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
    },

    /** JSON 解析（损坏值归一为 undefined；调用方按缺省语义处理）。 */
    parseJson(raw: string | undefined): unknown {
        if (raw == null) {
            return undefined;
        }
        const parsed = Json.parseText(raw);
        return parsed.ok ? parsed.value : undefined;
    },

    /** 读取并归一全部存储状态（5 次 KKV 并行读；容错归一集中于此，读模型与链解析共用）。失败沿 `Result.err` 接力（四期门⑦）。依赖通道统一收 deps 对象（§8.2 B12）。 */
    async readEngineState(): Promise<Result<SearchEngineState, AppError>> {
        const kkv = CoreContainer.get("kkvService");
        const [orderRaw, enabledRaw] = await Promise.all([Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENGINE_ORDER_V2), Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENABLED_ENGINES)]);
        const [customRaw, overridesRaw, baseUrlsRaw] = await Promise.all([Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_CUSTOM_ENGINES), Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_PRESET_OVERRIDES), Kkv.getOptional(kkv, SEARCH_KKV_MODULE, KEY_ENGINE_BASE_URLS)]);
        for (const raw of [orderRaw, enabledRaw, customRaw, overridesRaw, baseUrlsRaw]) {
            if (!raw.ok) {
                return Result.err(raw.error);
            }
        }
        const [orderValue, enabledValue, customValue, overridesValue, baseUrlsValue] = [orderRaw, enabledRaw, customRaw, overridesRaw, baseUrlsRaw].map((raw) => (raw.ok ? raw.value : undefined));

        // 自定义实例：模板走保存路径同一校验，非法条目跳过；id 必须带 custom: 前缀（防与预置 / DDG 撞名）。
        const parsedCustom = SearchConfig.parseJson(customValue);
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
                customEngines.push({
                    id: item.id,
                    name,
                    template: template.value,
                    createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
                });
            }
        }
        const knownIds = new Set<string>([...PRESET_ENGINE_IDS, DUCKDUCKGO_ENGINE_ID, ...customEngines.map((def) => def.id)]);

        // engineOrderV2：未知项丢弃、已知项保序去重、缺失项按出厂序补尾（自定义实例按存储序补尾），损坏值回出厂序。
        const order: string[] = [];
        const parsedOrder = SearchConfig.parseJson(orderValue);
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

        // enabledEngines：dangling id 丢弃；键缺失 / 损坏回缺省（仅 DDG 启用）。
        const parsedEnabled = SearchConfig.parseJson(enabledValue);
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

        // presetOverrides：只认预置 id 的对象值（写入路径已校验，读路径不做二次校验）。
        const parsedOverrides = SearchConfig.parseJson(overridesValue);
        const presetOverrides: Record<string, Partial<SearchEngineTemplate>> = {};
        if (Guards.isRecord(parsedOverrides)) {
            for (const engineId of PRESET_ENGINE_IDS) {
                const value = parsedOverrides[engineId];
                if (Guards.isRecord(value)) {
                    presetOverrides[engineId] = value as Partial<SearchEngineTemplate>;
                }
            }
        }

        // engineBaseUrls：逐值 normalizeEngineBaseUrl，非法值丢弃（canRun 与 resolveEngineChain 同源判定，脏数据不判可跑）。
        const parsedBaseUrls = SearchConfig.parseJson(baseUrlsValue);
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
    },

    /** 引擎模板唯一查表点（预置 ∪ presetOverrides 浅合并 ∪ customEngines；DDG 无模板返回 undefined）。 */
    effectiveTemplate(state: SearchEngineState, engineId: string): SearchEngineTemplate | undefined {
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
    },

    /** 模板是否引用某占位符（url / headers 值 / defaultBody 任一命中即需要该取值）。 */
    templateReferences(template: SearchEngineTemplate, placeholder: "apiKey" | "baseUrl"): boolean {
        const token = `{{${placeholder}}}`;
        if (template.url.includes(token)) {
            return true;
        }
        if (Object.values(template.headers).some((value) => value.includes(token))) {
            return true;
        }
        return template.defaultBody?.includes(token) === true;
    },

    /** searxng 出厂示例地址未改 = 实例地址未配置（readConfig 的 needsBaseUrl 与链解析同源判定）。 */
    isUnconfiguredSearxng(engineId: string, template: SearchEngineTemplate): boolean {
        return engineId === SEARXNG_ENGINE_ID && template.url === PRESET_ENGINE_TEMPLATES.searxng.url;
    },

    /**
   * 读取对外配置：5 次 KKV 并行读 + 需 key 引擎的密钥批量读。
   * `engines` 按归一后顺序含 DDG / 预置 / 自定义实例；`canRun` 与串行链同源
   * （enabled ∩ 配置完整），UI 列表与描述快照共用该读模型。
   *
   * nm-style: keep-public — spec §5 新读模型 + §7 装配期快照的唯一读取入口（index 再导出）。
   */
    async read(): Promise<Result<SearchConfigPublic, AppError>> {
        const state = await SearchConfig.readEngineState();
        if (!state.ok) {
            return Result.err(state.error);
        }
        // 需 apiKey 的引擎：占位符判据与下面的 needsKey 同源（key 存在性一次批量读完）。
        const keyEngineIds = state.value.order.filter((engineId) => {
            const template = SearchConfig.effectiveTemplate(state.value, engineId);
            return template != null && SearchConfig.templateReferences(template, "apiKey");
        });
        const foundKeys = await CoreContainer.get("secretManager").queryByRefs(keyEngineIds.map((engineId) => SearchConfig.apiKeyRef(engineId)));
        if (!foundKeys.ok) {
            return Result.err(foundKeys.error);
        }
        const hasKeys = new Set(keyEngineIds.filter((engineId) => foundKeys.value[SearchConfig.apiKeyRef(engineId)] != null));
        const engines = state.value.order.map((engineId) => {
            const template = SearchConfig.effectiveTemplate(state.value, engineId);
            const needsKey = template != null && SearchConfig.templateReferences(template, "apiKey");
            // searxng 无密钥且 URL 是完整端点（模板不再用 {{baseUrl}} 宏）：URL 仍等于出厂示例
            // 实例地址时即视为「未配置实例地址」，用户改掉 URL 后自动算已配置。
            const needsBaseUrl = template != null && (SearchConfig.templateReferences(template, "baseUrl") || SearchConfig.isUnconfiguredSearxng(engineId, template));
            const baseUrl = state.value.baseUrls[engineId];
            const customName = state.value.customEngines.find((def) => def.id === engineId)?.name;
            const name = engineId === DUCKDUCKGO_ENGINE_ID ? DUCKDUCKGO_ENGINE_META.name : customName ?? template?.name ?? engineId;
            const paramHint = engineId === DUCKDUCKGO_ENGINE_ID ? DUCKDUCKGO_ENGINE_META.paramHint : template?.paramHint ?? "";
            return {
                id: engineId,
                name,
                enabled: state.value.enabled.includes(engineId),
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
                // searxng 的「未配置」只看 URL 是否已改（needsBaseUrl），不看 baseUrl 凭据槽位。
                if (engine.id === SEARXNG_ENGINE_ID) {
                    return !engine.needsBaseUrl;
                }
                return !engine.needsBaseUrl || engine.baseUrl != null;
            })
            .map((engine) => engine.id);
        const presetOverrides: Record<string, boolean> = {};
        for (const engineId of PRESET_ENGINE_IDS) {
            if (state.value.presetOverrides[engineId] != null) {
            presetOverrides[engineId] = true;
        }
        }
        return Result.ok({
            engines,
            customEngines: state.value.customEngines,
            presetOverrides,
            canRun,
        });
    },

    /**
   * 解析串行引擎链：order → 过滤 enabledEngines ∩ 配置完整（模板就绪 + 占位符判据的
   * key / baseUrl 就绪）→ 显式 engine 三分支。
   *
   * 显式 `inputEngine`：① 已知且通过过滤 → 钉为该引擎单发（失败不降级）；
   * ② 已知但未通过（关闭 / 未配置）→ 沿 order 从该 id 起截尾，取截尾后第一个
   * 通过过滤的引擎（保留顺位回落语义，链空则返回空数组；pinned 已试探过的引擎
   * 记 `pinnedTried` 跳过，不重复读密钥）；③ 不在动态全集 →
   * `Result.err`（`error.tool.search_engine_not_found`，search-tool 边界解包后
   * 照常映射为工具失败）。DDG 只有 enabled 才入链，不再恒在链尾。
   *
   * nm-style: keep-public — spec §5 链解析单一入口（store 方法 + §7 快照同源 + 测试直连）。
   */
    async resolveEngineChain(inputEngine?: string): Promise<Result<ResolvedEngineConfig[], AppError>> {
        const state = await SearchConfig.readEngineState();
        if (!state.ok) {
            return Result.err(state.error);
        }
        const view = state.value;
        const keyEngineIds = view.order.filter((engineId) => {
            const template = SearchConfig.effectiveTemplate(view, engineId);
            return template != null && SearchConfig.templateReferences(template, "apiKey");
        });
        const foundKeys = await CoreContainer.get("secretManager").queryByRefs(keyEngineIds.map((engineId) => SearchConfig.apiKeyRef(engineId)));
        if (!foundKeys.ok) {
            return Result.err(foundKeys.error);
        }
        const apiKeys = foundKeys.value;

        if (inputEngine != null) {
            if (!view.order.includes(inputEngine)) {
                return Result.err(SearchConfig.engineNotFound(inputEngine));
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

    /**
   * 保存路径模板校验：结构 + 明文密钥检测复用 SearchEngineValidator.validateTemplate（create /
   * updateCustomEngine / updatePresetOverride 三入口共用）；paramHint 流入 agent 可见
   * 工具描述，另过 findPlaintextSecrets（name 不扫）。失败进 Result，由 store 方法经 `Result.err` 返回。
   */
    validateTemplateForSave(raw: unknown): Result<SearchEngineTemplate, AppError<"TOOL_SEARCH_TEMPLATE_INVALID">> {
        const validated = SearchEngineValidator.validateTemplate(raw);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        if (CurlImportParser.findPlaintextSecrets(validated.value.paramHint).length === 0) {
            return Result.ok(validated.value);
        }
        return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: { key: "error.tool.search_secret_detected", params: { field: "paramHint" } } }));
    },

    /** 实例地址写入值归一：缺省 / 空白 = 清除（null）；非空非法 = err；合法 = 归一地址。 */
    normalizeBaseUrlForSave(baseUrl: string | undefined): Result<string | null, AppError<"TOOL_SEARCH_INVALID_ARGUMENT">> {
        if (baseUrl == null || baseUrl.trim().length === 0) {
            return Result.ok(null);
        }
        const normalized = SearchConfig.normalizeEngineBaseUrl(baseUrl);
        if (normalized != null) {
            return Result.ok(normalized);
        }
        return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: { key: "error.tool.search_searxng_base_url_invalid" } }));
    },

    /** 引擎未知的统一写路径错误（key `error.tool.search_engine_not_found`）。 */
    engineNotFound(engineId: string): AppError<"TOOL_SEARCH_INVALID_ARGUMENT"> {
        return new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: {key: "error.tool.search_engine_not_found", params: {engine: engineId}} });
    },

    /** 构造搜索配置存储（kkv 与密钥管理器经容器取登记行），读归一与链解析复用模块纯函数。 */
    createStore(): SearchConfigStore {
        return {
            readConfig() {
                return SearchConfig.read();
            },
            resolveEngineChain(inputEngine) {
                return SearchConfig.resolveEngineChain(inputEngine);
            },
            async saveEngineKey(engineId, apiKey) {
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const trimmed = apiKey.trim();
                if (trimmed.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: {key: "error.tool.search_api_key_required"} }));
                }
                const saved = await CoreContainer.get("secretManager").insertByRef(SearchConfig.apiKeyRef(engineId), trimmed);
                if (!saved.ok) {
                    return Result.err(saved.error);
                }
                return Result.ok(undefined);
            },
            async clearEngineKey(engineId) {
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const deleted = await CoreContainer.get("secretManager").deleteByRefs([SearchConfig.apiKeyRef(engineId)]);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            },
            /**
             * 引擎顺序写口：未知 id / 重复项拒绝、合法序列落 KKV（校验不变量在 store 侧单源）。
             * nm-style: keep-public — SearchConfigStore 写口族成员，唯一外部消费是 desktop
             * handler `rt.searchConfigService.setEngineOrder`（跨层端口调用）；内联会把 KKV 键常量
             * 与顺序校验搬进 handler 破坏 store 封装，search-config.test 5 处锁定校验语义。
             */
            async setEngineOrder(order) {
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const knownIds = new Set(state.value.order);
                const seen = new Set<string>();
                for (const engineId of order) {
                    if (!knownIds.has(engineId) || seen.has(engineId)) {
                        return Result.err(new AppError("TOOL_SEARCH_INVALID_ARGUMENT", { descriptor: {key: "error.tool.search_engine_order_invalid", params: {order: JSON.stringify(order)}} }));
                    }
                    seen.add(engineId);
                }
                return writeSearchKkv(KEY_ENGINE_ORDER_V2, order);
            },
            async setEnabled(engineId, on) {
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const enabled = on ? [...new Set([...state.value.enabled, engineId])] : state.value.enabled.filter((id) => id !== engineId);
                return writeSearchKkv(KEY_ENABLED_ENGINES, enabled);
            },
            async setEngineBaseUrl(engineId, baseUrl) {
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.order.includes(engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const normalized = SearchConfig.normalizeBaseUrlForSave(baseUrl);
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
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: {key: "error.tool.search_template_invalid", params: {reason: `invalid custom engine id: ${def.id}`}} }));
                }
                const name = def.name.trim();
                if (name.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: {key: "error.tool.search_template_invalid", params: {reason: "custom engine name is required"}} }));
                }
                const template = SearchConfig.validateTemplateForSave(def.template);
                if (!template.ok) {
                    return Result.err(template.error);
                }
                const baseUrl = SearchConfig.normalizeBaseUrlForSave(input.baseUrl);
                if (!baseUrl.ok) {
                    return Result.err(baseUrl.error);
                }
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (state.value.customEngines.some((existing) => existing.id === def.id)) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: {key: "error.tool.search_template_invalid", params: {reason: `duplicate custom engine id: ${def.id}`}} }));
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
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const existing = state.value.customEngines.find((def) => def.id === engineId);
                if (existing == null) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const validated = input.template == null ? Result.ok(existing.template) : SearchConfig.validateTemplateForSave(input.template);
                if (!validated.ok) {
                    return Result.err(validated.error);
                }
                const template = validated.value;
                let name: string;
                if (input.name != null) {
                    name = input.name.trim();
                } else if (input.template == null) {
                    name = existing.name;
                } else {
                    name = template.name;
                }
                if (name.length === 0) {
                    return Result.err(new AppError("TOOL_SEARCH_TEMPLATE_INVALID", { descriptor: {key: "error.tool.search_template_invalid", params: {reason: "custom engine name is required"}} }));
                }
                // 地址校验必须在任何写入之前（保存路径失败不产生半写状态）。
                const baseUrl = input.baseUrl == null ? undefined : SearchConfig.normalizeBaseUrlForSave(input.baseUrl);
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
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                if (!state.value.customEngines.some((def) => def.id === engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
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
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const state = await SearchConfig.readEngineState();
                if (!state.ok) {
                    return Result.err(state.error);
                }
                const template = SearchConfig.validateTemplateForSave({
                    ...PRESET_TEMPLATES[engineId],
                    ...state.value.presetOverrides[engineId],
                    ...patch,
                });
                if (!template.ok) {
                    return Result.err(template.error);
                }
                return writeSearchKkv(KEY_PRESET_OVERRIDES, {
                    ...state.value.presetOverrides,
                    [engineId]: template.value,
                });
            },
            async resetPresetOverride(engineId) {
                if (!PRESET_ENGINE_IDS.includes(engineId)) {
                    return Result.err(SearchConfig.engineNotFound(engineId));
                }
                const state = await SearchConfig.readEngineState();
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
                } else {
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
