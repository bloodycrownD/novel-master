/**
 * 搜索请求分发：按 `ResolvedEngineConfig.engine` 选择执行器——`duckduckgo` 走内置
 * 代码适配器，其余引擎走模板执行器（模板随链解析结果携带在 `resolved.template`）。
 * 同时提供链空时的提示文案（search 工具把它当成功输出返回）。
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SearchEngineValidator, type ResolvedEngineConfig, type SearchResponse, type SearchToolOptions, type ToolParams } from "../../../../component/tool/search/search-engine.validator.js";
import { Duckduckgo } from "./duckduckgo.manager.js";
import { TemplateEngine } from "./template-engine.manager.js";

/** 没有可用已启用引擎时返回给模型的提示文案。 */
export const SEARCH_NOT_CONFIGURED_MESSAGE = "当前没有可用的已启用搜索引擎，请在 设置 → 搜索配置 开启或配置引擎";

/** {@link SearchDispatch.dispatch} 入参：链解析结果 + 工具层求值输入。 */
type SearchDispatchParams = {
    readonly resolved: ResolvedEngineConfig;
    readonly query: string;
    readonly options: SearchToolOptions;
    readonly params: ToolParams;
    readonly signal?: AbortSignal;
};

export const SearchDispatch = {
    /** 按引擎路由：DuckDuckGo 走代码适配器，其余要求已解析模板后走模板执行器。 */
    async dispatch(p: SearchDispatchParams): Promise<Result<SearchResponse, AppError>> {
        const { resolved, query, options, params, signal } = p;
        if (resolved.engine !== "duckduckgo") {
            const template = resolved.template;
            if (template == null) {
                return Result.err(SearchEngineValidator.failed(`unknown search engine: ${resolved.engine} (no template resolved)`));
            }
            return TemplateEngine.run({ template, resolved, query, options, params, signal });
        }
        return Duckduckgo.search({ resolved, query, options, signal });
    },
} as const;
