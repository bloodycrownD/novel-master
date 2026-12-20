/**
 * DuckDuckGo 网站管理器（登记行 `duckduckgoManager`）：内置免费兜底站点，
 * 不走请求模板，直接抓 `https://html.duckduckgo.com/html/` 并解析成结果数组
 * 的 JSON 文本。
 *
 * 参数口径沿用旧 search 工具：搜索词按 q / query / search_query 取第一个非空
 * string，条数按 count / max_results / maxResults 归一（缺省 5，clamp 1..20）。
 * 请求 30 秒超时，支持父级取消；空参数 / 解析不出结果按站点失败。
 *
 * @module domain/manager/website/duckduckgo.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Number } from "@/api/common/util/number.js";
import { Text } from "@/api/common/util/text.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const DUCKDUCKGO_SEARCH_URL = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_TIMEOUT_MS = 30_000;
const DUCKDUCKGO_USER_AGENT = "Mozilla/5.0 (compatible; novel-master/1.0; +https://github.com/bloodycrownD/novel-master)";
const DUCKDUCKGO_DEFAULT_MAX_RESULTS = 5;
const DUCKDUCKGO_MAX_RESULTS_LIMIT = 20;

/** 锚标签解析结果：属性串 + innerHTML。 */
interface AnchorMatch {
    readonly attrs: string;
    readonly innerHtml: string;
}

/** 一条 DuckDuckGo 结果。 */
interface DuckduckgoResult {
    readonly title: string;
    readonly url: string;
    readonly snippet: string;
}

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

/** 结果条数归一：缺省 / 非有限 / 小于 1 → 5，其余向下取整并 clamp 1..20。 */
function normalizeMaxResults(value: unknown): number {
    return Number.clampIntOrDefault(typeof value === "number" ? value : undefined, {
        fallback: DUCKDUCKGO_DEFAULT_MAX_RESULTS,
        min: 1,
        max: DUCKDUCKGO_MAX_RESULTS_LIMIT,
    });
}

/** 从 params 取搜索词：按 q / query / search_query 找第一个非空 string。 */
function pickQuery(params: Readonly<Record<string, unknown>>): string {
    for (const termKey of ["q", "query", "search_query"]) {
        const termValue = params[termKey];
        if (typeof termValue === "string" && termValue.trim().length > 0) {
            return termValue;
        }
    }
    return "";
}

export class DuckduckgoManager extends BaseManager {
    protected readonly row = "duckduckgoManager";

    /** 发起一次 DuckDuckGo 网页搜索；结果正文为结果数组的 JSON 文本。 */
    run(params: Readonly<Record<string, unknown>>, signal?: AbortSignal): InFlightRequest<string> {
        const controller = new AbortController();
        let cancelReason: AbortReason | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const onParentAbort = (): void => {
            if (cancelReason == null) {
                cancelReason = "parent";
            }
            controller.abort();
        };
        if (signal?.aborted === true) {
            cancelReason = "parent";
            controller.abort();
        } else {
            signal?.addEventListener("abort", onParentAbort, { once: true });
        }

        const result = (async (): Promise<Outcome<string>> => {
            try {
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                const query = pickQuery(params);
                // nm-style: keep-branch — 参数不合法提前返回，保持抓取与解析的主流程平铺。
                if (query.length === 0) {
                    return new Failed(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", {
                        descriptor: { key: "error.tool.website_invalid_argument", params: { reason: "params 缺少搜索词：请传 q / query / search_query 之一" } },
                    }));
                }
                const numResults = normalizeMaxResults(params.count ?? params.max_results ?? params.maxResults);
                const url = new URL(DUCKDUCKGO_SEARCH_URL);
                url.searchParams.set("q", query);

                timer = setTimeout(() => controller.abort(), DUCKDUCKGO_TIMEOUT_MS);
                let response: Response;
                try {
                    const requestInit = {
                        method: "GET",
                        headers: { Accept: "text/html", "User-Agent": DUCKDUCKGO_USER_AGENT },
                        signal: controller.signal,
                    };
                    response = await HttpUtil.fetchFn()(url.toString(), requestInit);
                } catch (e) {
                    // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                    if (cancelReason != null) {
                        return new Cancelled(cancelReason);
                    }
                    return new Failed(WebsiteSiteValidator.timeoutError(e, controller.signal.aborted, "DuckDuckGo", DUCKDUCKGO_TIMEOUT_MS));
                }
                if (!response.ok) {
                    return new Failed(WebsiteSiteValidator.failed(WebsiteSiteValidator.apiErrorMessage("DuckDuckGo", response.status, await response.text())));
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

                const results: DuckduckgoResult[] = [];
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
                    return new Failed(WebsiteSiteValidator.failed("DuckDuckGo returned no parseable results (invalid response)"));
                }
                return new Completed(JSON.stringify(results));
            } catch (e) {
                // nm-style: keep-branch — 多步请求编排：已取消就提前收尾，保持主流程平铺。
                if (cancelReason != null) {
                    return new Cancelled(cancelReason);
                }
                if (e instanceof AppError) {
                    return new Failed(e);
                }
                return new Failed(WebsiteSiteValidator.failed(e instanceof Error ? e.message : String(e)));
            } finally {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onParentAbort);
            }
        })();
        return {
            result,
            abort: () => {
                if (cancelReason == null) {
                    cancelReason = "user-stop";
                }
                controller.abort();
            },
        };
    }
}
