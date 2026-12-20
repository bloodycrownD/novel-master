/**
 * 网站站点出厂定义：表空时种入的 7 个站点。
 *
 * 请求模板沿用旧 preset-templates 的端点 / method / 鉴权头 / 默认 body，
 * 但移除了按参数名的 `{{query}}` / `{{count}}` 占位符（参数经工具入参
 * params 透传），只保留鉴权占位符 `{{apiKey}}`；鉴权方式按端点对应配置。
 *
 * @module api/model/website/website-preset-sites
 */

import type { WebsiteAuthType } from "./website-site.js";
import type { WebsiteRequest } from "./website-request.js";

/** 一条出厂站点定义（不含启用状态与密钥配置；种入后就是普通站点行）。 */
export interface WebsitePresetSite {
    readonly id: string;
    readonly displayName: string;
    readonly description: string;
    readonly authType: WebsiteAuthType;
    readonly request: WebsiteRequest;
}

/** 7 条出厂站点定义（对象顺序即出厂序）。 */
export const WEBSITE_PRESET_SITES: readonly WebsitePresetSite[] = [
    {
        id: "bocha",
        displayName: "博查搜索",
        description: "博查联网搜索 API（国内搜索，返回网页摘要）",
        authType: "apiKey",
        request: {
            method: "POST",
            url: "https://api.bochaai.com/v1/web-search",
            headers: {
                Authorization: "Bearer {{apiKey}}",
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            defaultBody: '{"summary":true}',
            paramHint:
                '博查（POST）：搜索词字段 query（必传，字符串）；可选 count（1..50）、freshness（noLimit/oneDay/oneWeek/oneMonth/oneYear，或日期区间 2024-01-01..2024-12-31）、summary（true 返回摘要）、include/exclude（域名列表）。示例 {"query":"国产大模型","count":10,"freshness":"oneWeek"}',
        },
    },
    {
        id: "tavily",
        displayName: "Tavily 搜索",
        description: "Tavily 搜索 API（面向 AI 的网页搜索）",
        authType: "apiKey",
        request: {
            method: "POST",
            url: "https://api.tavily.com/search",
            headers: {
                Authorization: "Bearer {{apiKey}}",
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            defaultBody: '{"search_depth":"basic","include_answer":"basic","include_raw_content":false}',
            paramHint:
                'Tavily（POST）：搜索词字段 query（必传）；可选 max_results（1..20）、search_depth（basic/advanced）、time_range（day/week/month/year）、include_domains / exclude_domains（字符串数组）、include_answer（bool）、include_raw_content（bool）。示例 {"query":"quantum computing","max_results":8,"search_depth":"advanced"}',
        },
    },
    {
        id: "brave",
        displayName: "Brave 搜索",
        description: "Brave Search API",
        authType: "apiKey",
        request: {
            method: "GET",
            url: "https://api.search.brave.com/res/v1/web/search",
            headers: {
                "X-Subscription-Token": "{{apiKey}}",
                Accept: "application/json",
            },
            paramHint:
                'Brave（GET）：搜索词字段 q（必传）；可选 count（1..20）、freshness（pd/pw/pm/py = 日/周/月/年）、safesearch（off/moderate/strict）、extra_snippets（bool）、country（如 CN）、search_lang（如 zh-hans）。示例 {"q":"低代码平台","count":10,"freshness":"pw"}',
        },
    },
    {
        id: "searxng",
        displayName: "SearXNG",
        description: "自托管 SearXNG 实例",
        authType: "none",
        request: {
            method: "GET",
            url: "https://searx.example.com/search?format=json",
            headers: { Accept: "application/json" },
            paramHint:
                'SearXNG（GET）：先把请求 URL 改成你自己的实例地址（保留 ?format=json）。搜索词字段 q（必传）；可选 language（zh-CN / en 等）、time_range（day/month/year）、safesearch（0/1/2）、categories（general/news/it/science 等）、pageno（页码）。示例 {"q":"rust 异步","language":"zh-CN","categories":"general"}',
        },
    },
    {
        id: "deepseek",
        displayName: "DeepSeek 搜索",
        description: "DeepSeek 联网搜索 API",
        authType: "apiKey",
        request: {
            method: "POST",
            url: "https://api.deepseek.com/v1/tools/search",
            headers: {
                Authorization: "Bearer {{apiKey}}",
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            defaultBody: "{}",
            paramHint:
                'DeepSeek（POST）：搜索词字段 query（必传，支持 site:… / -site:… / "短语" / lang:… / after:… / before:… 检索语法）；可选 count（1..50）、need_content（bool）、ori_question、localization。示例 {"query":"site:github.com rust async runtime","count":10,"need_content":true}',
        },
    },
    {
        id: "zhipu",
        displayName: "智谱搜索",
        description: "智谱联网搜索 API",
        authType: "apiKey",
        request: {
            method: "POST",
            url: "https://open.bigmodel.cn/api/paas/v4/web_search",
            headers: {
                Authorization: "Bearer {{apiKey}}",
                "Content-Type": "application/json",
                Accept: "application/json",
            },
            defaultBody: '{"search_engine":"search_std","search_intent":false}',
            paramHint:
                '智谱（POST）：搜索词字段 search_query（必传）；可选 count（1..50）、search_engine（search_std/search_pro 等）、search_intent（bool）、content_size（medium/high）、search_recency_filter（oneDay/oneWeek/oneMonth/oneYear）、search_domain_filter（域名）。示例 {"search_query":"2024 新能源车销量","count":10,"search_engine":"search_std"}',
        },
    },
    {
        id: "duckduckgo",
        displayName: "DuckDuckGo",
        description: "DuckDuckGo 网页搜索（免密钥兜底，内置解析）",
        authType: "none",
        request: {
            method: "GET",
            url: "https://html.duckduckgo.com/html/",
            headers: { Accept: "text/html" },
            paramHint: 'DuckDuckGo（免密钥）：搜索词字段 q 或 query（必传）；可选 count（1..20）。忽略其余未知参数；不支持 site: 等高级检索语法。示例 {"q":"web search api","count":5}',
        },
    },
];
