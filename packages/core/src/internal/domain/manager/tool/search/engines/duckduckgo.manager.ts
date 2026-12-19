/**
 * DuckDuckGo 搜索引擎适配器（内置免费引擎，其余引擎走模板执行器）。
 *
 * 请求 GET `https://html.duckduckgo.com/html/?q=...`，无 key / baseUrl，headers 只有
 * `Accept: text/html` 与自报轻客户端 UA；30s 超时，支持父级取消。HTML 端点没有条数
 * 参数，`maxResults` 在客户端截断。
 *
 * 解析：按 `<div class="… result …">` 块切分（跳过 `result--ad` 广告块），取块内
 * `result__a` 锚的标题与 href、`result__snippet` 锚的摘要；href 是
 * `//duckduckgo.com/l/?uddg=...` 重定向时解出 uddg（只接受 http/https）。没有任何
 * 可解析结果时返回引擎失败（invalid response）。
 */

import { TransportRegistry } from "@/api/driver/transport.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Text } from "@/api/common/util/text.js";
import { SearchEngineValidator, type FetchFn, type ResolvedEngineConfig, type SearchResponse, type SearchResult, type SearchToolOptions } from "../../../../component/tool/search/search-engine.validator.js";

const DUCKDUCKGO_SEARCH_URL = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_TIMEOUT_MS = 30_000;
const DUCKDUCKGO_USER_AGENT = "Mozilla/5.0 (compatible; novel-master/1.0; +https://github.com/bloodycrownD/novel-master)";

/** 锚标签解析结果：属性串 + innerHTML。 */
interface AnchorMatch {
    readonly attrs: string;
    readonly innerHtml: string;
}

/** {@link Duckduckgo.search} 入参。 */
type DuckduckgoSearchParams = {
    readonly resolved: ResolvedEngineConfig;
    readonly query: string;
    readonly options: SearchToolOptions;
    readonly signal?: AbortSignal;
};

/** 锚文本清洗：去内嵌标签 → 实体解码 → 折叠空白 → trim。 */
function cleanAnchorText(innerHtml: string): string {
    const stripped = Text.decodeHtmlEntities(innerHtml.replace(/<[^>]*>/g, ""));
    return stripped.replace(/\s+/g, " ").trim();
}

/** 在块内找第一个 class token 精确等于 `className` 的锚。 */
function findAnchorByClass(blockHtml: string, className: string): AnchorMatch | null {
    for (const match of blockHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
        const attrs = match[1] ?? "";
        const classAttr = attrs.match(/\bclass\s*=\s*"([^"]*)"/);
        const tokens = (classAttr?.[1] ?? "").split(/\s+/);
        if (tokens.includes(className)) {
            return { attrs, innerHtml: match[2] ?? "" };
        }
    }
    return null;
}

export const Duckduckgo = {
    /** 网络传输取件：走已登记的传输驱动，未登记回落全局 fetch。 */
    get fetch(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    },

    /** 发起一次 DuckDuckGo HTML 搜索；失败走 Result.err（父级取消返回 TOOL_CANCELLED）。 */
    async search(p: DuckduckgoSearchParams): Promise<Result<SearchResponse, AppError>> {
        const numResults = SearchEngineValidator.normalizeMaxResults(p.options.maxResults);
        const url = new URL(DUCKDUCKGO_SEARCH_URL);
        url.searchParams.set("q", p.query);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), DUCKDUCKGO_TIMEOUT_MS);
        let parentAborted = false;
        const onParentAbort = () => {
            parentAborted = true;
            controller.abort();
        };
        p.signal?.addEventListener("abort", onParentAbort, { once: true });
        try {
            let response: Response;
            try {
                const requestInit = {
                    method: "GET",
                    headers: { Accept: "text/html", "User-Agent": DUCKDUCKGO_USER_AGENT },
                    signal: controller.signal,
                };
                response = await Duckduckgo.fetch(url.toString(), requestInit);
            } catch (e) {
                if (parentAborted) {
                    return Result.err(new AppError("TOOL_CANCELLED", { toolName: "DuckDuckGo" }));
                }
                return Result.err(SearchEngineValidator.timeoutError(e, controller.signal.aborted, "DuckDuckGo", DUCKDUCKGO_TIMEOUT_MS));
            }

            if (!response.ok) {
                return Result.err(SearchEngineValidator.failed(SearchEngineValidator.apiErrorMessage("DuckDuckGo", response.status, await response.text())));
            }

            const html = await response.text();
            const blocks: Array<{ readonly contentStart: number; readonly tagStart: number; readonly isAd: boolean }> = [];
            for (const match of html.matchAll(/<div\b[^>]*>/g)) {
                const classAttr = match[0].match(/\bclass\s*=\s*"([^"]*)"/);
                const tokens = (classAttr?.[1] ?? "").split(/\s+/);
                const tagStart = match.index ?? 0;
                if (tokens.includes("result")) {
                    blocks.push({ contentStart: tagStart + match[0].length, tagStart, isAd: tokens.includes("result--ad") });
                }
            }

            const results: SearchResult[] = [];
            let parseableResults = 0;
            for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
                const block = blocks[blockIndex]!;
                if (block.isAd) {
                    continue;
                }
                const blockHtml = html.slice(block.contentStart, blockIndex + 1 < blocks.length ? blocks[blockIndex + 1]!.tagStart : html.length);
                const anchor = findAnchorByClass(blockHtml, "result__a");
                const title = anchor == null ? "" : cleanAnchorText(anchor.innerHtml);
                const href = anchor?.attrs.match(/\bhref\s*=\s*"([^"]*)"/)?.[1] ?? "";
                let resultUrl: string | null = null;
                if (href.length > 0) {
                    try {
                        const link = new URL(Text.decodeHtmlEntities(href), DUCKDUCKGO_SEARCH_URL);
                        const target = new URL(link.searchParams.get("uddg") ?? link.href);
                        if (target.protocol === "http:" || target.protocol === "https:") {
                            resultUrl = target.href;
                        }
                    } catch {
                        resultUrl = null;
                    }
                }
                if (title.length === 0 || resultUrl == null) {
                    continue;
                }
                parseableResults++;
                const snippetAnchor = findAnchorByClass(blockHtml, "result__snippet");
                results.push({ title, url: resultUrl, snippet: snippetAnchor == null ? "" : cleanAnchorText(snippetAnchor.innerHtml) });
                if (results.length >= numResults) {
                    break;
                }
            }
            if (parseableResults === 0) {
                return Result.err(SearchEngineValidator.failed("DuckDuckGo returned no parseable results (invalid response)"));
            }
            return Result.ok({ engine: "duckduckgo", results });
        } finally {
            clearTimeout(timer);
            p.signal?.removeEventListener("abort", onParentAbort);
        }
    },
} as const;
