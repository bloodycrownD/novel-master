/**
 * DuckDuckGo 适配器（内置免费引擎，唯一保留的代码适配器；bocha / tavily /
 * brave / searxng / deepseek / zhipu 与自定义实例均走模板执行器。参考
 * `.reference/pi-web-access/duckduckgo.ts` 请求/解析逻辑；环境偏离同其它
 * 引擎：AbortController + setTimeout 超时、无 SSRF、无 activityMonitor；
 * DOM 解析（参考用 linkedom）换正则——RN/Hermes 无 DOM 实现，正则是唯一
 * 可移植解）。
 *
 * 请求：GET `https://html.duckduckgo.com/html/?q=...`、无 key 无 baseUrl
 * （DDG 无模板，凭据面为空）；headers 只有 `Accept: text/html` 与自报
 * 轻客户端 UA（不伪装浏览器）。HTML 端点无条数参数：maxResults 由适配器
 * 客户端截断（模板执行器 v2 透传改造后已不客户端截断，口径不再相同）。
 *
 * 解析（正则模拟 DOM 查询，class 一律 token 精确匹配——`result__url`
 * 等近形类名不得误伤）：按 `.result` 块分块（`result--ad` 广告块跳过）
 * → 块内 `result__a` 锚（标题 + href）与 `result__snippet` 锚（摘要，
 * 去内嵌标签 + 实体解码 + 折叠空白）→ href 为 `//duckduckgo.com/l/
 * ?uddg=<encoded>` 重定向时解码 uddg 取真实 URL（仅接受 http/https）。
 * 解析 0 个可解析结果（有块但全无有效 title/url，或无块——页面改版 /
 * 反爬拦截页）抛 invalid response 错误，供串行链感知降级。
 * 不产生 answer 字段（v2 已废除 answerPath 机制，SearchResponse 无该字段；
 * DDG 保留解析数组的结构化回流，是 HTML 解析的本仓唯一消费者）。
 *
 * @module domain/manager/tool/search/engines/duckduckgo
 */

import { TransportRegistry } from "@/api/driver/transport.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Text } from "@/api/common/util/text.js";
import { SearchEngineValidator, type ResolvedEngineConfig, type SearchResponse, type SearchResult, type SearchToolOptions, type FetchFn } from "../../../../component/tool/search/search-engine.validator.js";

/** DuckDuckGo HTML 端点（硬编码，内置引擎无自定义 baseUrl）。 */
const DUCKDUCKGO_SEARCH_URL = "https://html.duckduckgo.com/html/";

/** 超时（毫秒）：30s（轻量 HTML 端点，照参考实现）。 */
const DUCKDUCKGO_TIMEOUT_MS = 30_000;

/** 自报轻客户端 UA（照参考实现格式，novel-master 风格；不伪装浏览器）。 */
const DUCKDUCKGO_USER_AGENT = "Mozilla/5.0 (compatible; novel-master/1.0; +https://github.com/bloodycrownD/novel-master)";

/** 锚标签解析结果：属性串 + innerHTML。 */
interface AnchorMatch {
    readonly attrs: string;
    readonly innerHtml: string;
}

/** {@link Duckduckgo.search} 入参：`resolved` 仅保持与模板执行器统一的签名形状（DDG 无凭据，不读）。 */
type DuckduckgoSearchParams = {
    /** 链解析结果（占位字段，dispatch 按 engine id 统一路由所需）。 */
    readonly resolved: ResolvedEngineConfig;
    /** 搜索词（GET 端点无条数参数，直接作 `q` query 参数）。 */
    readonly query: string;
    /** 工具层选项（maxResults → 客户端截断，HTML 端点无条数参数）。 */
    readonly options: SearchToolOptions;
    /** 回合取消信号：在途请求同步 abort。 */
    readonly signal?: AbortSignal;
};

export const Duckduckgo = {
    /**
   * 网络传输取件：走已登记的网络传输驱动，未登记回落运行环境自带的全局
   * fetch（driver-system A.1 非流式兜底定式）。
   */
    get fetch(): FetchFn {
        return TransportRegistry.get()?.fetch ?? globalThis.fetch;
    },

    /**
   * 锚文本清洗：去内嵌标签（snippet 内的 `<b>` 高亮等）→ 实体解码 →
   * 折叠空白（HTML 折行缩进折成单空格）→ trim。对应 DOM 的
   * `textContent.trim()` 加浏览器渲染的空白折叠语义。
   */
    // nm-style: keep-local — 标签剥离 + 空白折叠是 DDG 的 DOM 语义适配（两处复用），实体解码本身走 Text.decodeHtmlEntities。
    cleanAnchorText(innerHtml: string): string {
        const stripped = Text.decodeHtmlEntities(innerHtml.replace(/<[^>]*>/g, ""));
        return stripped.replace(/\s+/g, " ").trim();
    },

    /** 块内取第一个 class token 精确等于 `className` 的锚（querySelector 语义）。 */
    findAnchorByClass(blockHtml: string, className: string): AnchorMatch | null {
        for (const match of blockHtml.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
            const attrs = match[1] ?? "";
            const classAttr = attrs.match(/\bclass\s*=\s*"([^"]*)"/);
      const tokens = (classAttr?.[1] ?? "").split(/\s+/);
      if (tokens.includes(className)) {
          return { attrs, innerHtml: match[2] ?? "" };
      }
    }
    return null;
  },

  /**
   * DuckDuckGo 搜索适配器：无任何凭据依赖（`resolved` 仅保持与模板执行器
   * 统一的签名形状，dispatch 统一按 id 路由）；超时 30s；maxResults 客户端截断。
   *
   * 已知失败走返回值通道（四期门⑦）：引擎失败收 `Result.err`；未知异常
   * （非 abort 的 fetch 错误）仍抛，search-tool 的降级 catch 收口。
   */
  async search(p: DuckduckgoSearchParams): Promise<Result<SearchResponse, AppError>> {
    const numResults = SearchEngineValidator.normalizeMaxResults(p.options.maxResults);

    const url = new URL(DUCKDUCKGO_SEARCH_URL);
    url.searchParams.set("q", p.query);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DUCKDUCKGO_TIMEOUT_MS);
    // nm-style: keep-local — add/removeEventListener 必须同一 listener 引用（生命周期不变量），内联会丢移除句柄。
    // parentAborted 标志：在途取消判据走监听器置位（与 template-engine 同口径），
    // 精确区分父级取消与 30s 计时器 abort。
    let parentAborted = false;
    // nm-style: keep-closure — add/removeEventListener 同引用不变量 + parentAborted 在途取消标志由监听器置位（与 template-engine 同构），改对象槽只是搬家且丢 let+闭包写值的属性收窄技巧。
    const onParentAbort = () => {
      parentAborted = true;
      controller.abort();
    };
    // 父级取消（用户点停止 / 回合中断）立即 aborts 在途请求，别让 fetch 挂满超时。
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
        // 父级取消 → TOOL_CANCELLED 控制流码；其余 aborted 是 30s 计时器触发，
        // SearchEngineValidator.timeoutError 保留超时失败语义（与 template-engine 同口径）。
        if (parentAborted) {
            return Result.err(new AppError("TOOL_CANCELLED", {toolName: "DuckDuckGo"}));
        }
        // 超时 / fetch 故障统一收 Result.err（timeoutError 产 TOOL_SEARCH_FAILED，message 原文保留）。
        return Result.err(SearchEngineValidator.timeoutError(e, controller.signal.aborted, "DuckDuckGo", DUCKDUCKGO_TIMEOUT_MS));
      }

      if (!response.ok) {
          return Result.err(SearchEngineValidator.failed(SearchEngineValidator.apiErrorMessage("DuckDuckGo", response.status, await response.text())));
      }

      const html = await response.text();
      // 按 `.result` 块分块（DOM `querySelectorAll(".result")` 的正则等价）：class token 含裸
      // `result` 的 <div> 开标签为块界，块内容延伸到下一块起点；`result--ad` 标记广告块（下方跳过）。
      const blocks: Array<{
        readonly contentStart: number;
        readonly tagStart: number;
        readonly isAd: boolean;
      }> = [];
      for (const match of html.matchAll(/<div\b[^>]*>/g)) {
        const classAttr = match[0].match(/\bclass\s*=\s*"([^"]*)"/);
                const tokens = (classAttr?.[1] ?? "").split(/\s+/);
                const tagStart = match.index ?? 0;
                if (tokens.includes("result")) {
                    blocks.push({
                        contentStart: tagStart + match[0].length,
                        tagStart,
                        isAd: tokens.includes("result--ad"),
                    });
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
                const anchor = Duckduckgo.findAnchorByClass(blockHtml, "result__a");
                const title = anchor == null ? "" : Duckduckgo.cleanAnchorText(anchor.innerHtml);
                const href = anchor?.attrs.match(/\bhref\s*=\s*"([^"]*)"/)?.[1] ?? "";
        // href 解码（对应 DOM `getAttribute("href")` 的实体解码语义）：`&amp;` 先解成 `&`，
        // 再按 uddg 重定向参数取真实 URL（仅接受 http/https；非法值按不可解析跳过该块）。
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
        // parseable 计数不受 maxResults 截断影响：改版 / 反爬拦截页（零可解析结果）判 invalid。
        parseableResults++;
        const snippetAnchor = Duckduckgo.findAnchorByClass(blockHtml, "result__snippet");
        results.push({
          title,
          url: resultUrl,
          snippet: snippetAnchor == null ? "" : Duckduckgo.cleanAnchorText(snippetAnchor.innerHtml),
        });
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
