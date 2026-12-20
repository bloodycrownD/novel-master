/**
 * DuckDuckGo 网站管理器（登记行 `duckduckgoManager`）：内置免费兜底站点，
 * 不走请求模板，直接抓 `https://html.duckduckgo.com/html/`，用 parse5 解析成 DOM
 * 后抽结果，输出结果数组的 JSON 文本。
 *
 * 参数口径沿用旧 search 工具：搜索词按 q / query / search_query 取第一个非空
 * string，条数按 count / max_results / maxResults 归一（缺省 5，clamp 1..20）。
 * 请求 30 秒超时，支持父级取消；空参数 / 解析不出结果按站点失败。
 *
 * @module domain/manager/website/duckduckgo.manager
 */

import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { AppError } from "@/api/common/errors/app-error.js";
import { Cancelled, Completed, Failed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
import { HttpUtil } from "@/api/common/net/http-util.js";
import { Number } from "@/api/common/util/number.js";
import { WebsiteSiteValidator } from "@/internal/domain/component/website/website-site.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const DUCKDUCKGO_SEARCH_URL = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_TIMEOUT_MS = 30_000;
const DUCKDUCKGO_USER_AGENT = "Mozilla/5.0 (compatible; novel-master/1.0; +https://github.com/bloodycrownD/novel-master)";
const DUCKDUCKGO_DEFAULT_MAX_RESULTS = 5;
const DUCKDUCKGO_MAX_RESULTS_LIMIT = 20;

/** 一条 DuckDuckGo 结果。 */
interface DuckduckgoResult {
    readonly title: string;
    readonly url: string;
    readonly snippet: string;
}

export class DuckduckgoManager extends BaseManager {
    protected readonly row = "duckduckgoManager";

    /** 节点的全部后代文本（实体已在解析时解码）。 */
    private textContent(node: DefaultTreeAdapterTypes.Node): string {
        if (node.nodeName === "#text") {
            return (node as DefaultTreeAdapterTypes.TextNode).value;
        }
        if ("childNodes" in node) {
            return node.childNodes.map((child) => this.textContent(child)).join("");
        }
        return "";
    }

    /** 按文档顺序列出满足条件的元素。 */
    private findElements(root: DefaultTreeAdapterTypes.Node, accept: (element: DefaultTreeAdapterTypes.Element) => boolean): DefaultTreeAdapterTypes.Element[] {
        const matched: DefaultTreeAdapterTypes.Element[] = [];
        const pending: DefaultTreeAdapterTypes.Node[] = [root];
        while (pending.length > 0) {
            const node = pending.pop()!;
            if ("tagName" in node && accept(node)) {
                matched.push(node);
            }
            if ("childNodes" in node) {
                for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
                    pending.push(node.childNodes[index]!);
                }
            }
        }
        return matched;
    }

    /** 元素的 class 属性里是否有这个 token。 */
    private hasClass(element: DefaultTreeAdapterTypes.Element, className: string): boolean {
        const classAttr = element.attrs.find((attr) => attr.name === "class");
        return classAttr != null && classAttr.value.split(/\s+/).includes(className);
    }

    /** 折叠空白并去首尾空白。 */
    private cleanText(value: string): string {
        return value.replace(/\s+/g, " ").trim();
    }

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
                let query = "";
                for (const termKey of ["q", "query", "search_query"]) {
                    const termValue = params[termKey];
                    if (typeof termValue === "string" && termValue.trim().length > 0) {
                        query = termValue;
                        break;
                    }
                }
                // nm-style: keep-branch — 参数不合法提前返回，保持抓取与解析的主流程平铺。
                if (query.length === 0) {
                    return new Failed(new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", {
                        descriptor: { key: "error.tool.website_invalid_argument", params: { reason: "params 缺少搜索词：请传 q / query / search_query 之一" } },
                    }));
                }
                const requestedCount = params.count ?? params.max_results ?? params.maxResults;
                const numResults = Number.clampIntOrDefault(typeof requestedCount === "number" ? requestedCount : undefined, {
                    fallback: DUCKDUCKGO_DEFAULT_MAX_RESULTS,
                    min: 1,
                    max: DUCKDUCKGO_MAX_RESULTS_LIMIT,
                });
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
                const documentNode = parse(html);
                const blocks = this.findElements(documentNode, (element) => element.tagName === "div" && this.hasClass(element, "result") && !this.hasClass(element, "result--ad"));

                const results: DuckduckgoResult[] = [];
                let parseableResults = 0;
                for (const block of blocks) {
                    const anchor = this.findElements(block, (element) => element.tagName === "a" && this.hasClass(element, "result__a"))[0];
                    const title = anchor == null ? "" : this.cleanText(this.textContent(anchor));
                    const href = anchor?.attrs.find((attr) => attr.name === "href")?.value ?? "";
                    let resultUrl: string | null = null;
                    if (href.length > 0) {
                        try {
                            const link = new URL(href, DUCKDUCKGO_SEARCH_URL);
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
                    const snippetAnchor = this.findElements(block, (element) => element.tagName === "a" && this.hasClass(element, "result__snippet"))[0];
                    results.push({ title, url: resultUrl, snippet: snippetAnchor == null ? "" : this.cleanText(this.textContent(snippetAnchor)) });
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
