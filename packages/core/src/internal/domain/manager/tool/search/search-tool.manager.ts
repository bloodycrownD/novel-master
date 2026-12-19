/**
 * `search` 工具：经当前配置的搜索引擎（模板引擎 / DuckDuckGo 适配器）检索网页，
 * 结果以 JSON 文本回流。
 *
 * 入参为 `search(engine?, params)`：搜索词按 q / query / search_query 取第一个非空
 * string，条数按 count / max_results / maxResults 归一（clamp 1..20）。引擎链经
 * `ctx.search.resolveEngineChain` 解析（enabled ∩ 配置完整，按 engineOrderV2 顺序；
 * 显式 engine 钉死链首、不可用时沿序顺位回落，失败不降级）。串行执行，单引擎失败
 * 自动降级到下一个，全链总预算 120s，全链失败返回逐引擎聚合错误；成功输出在发生
 * 降级时带 attempts 轨迹。全文序列化超过 50KB 时经 OverflowSink 落盘会话 workplace
 * 的 tmp 段并返回路径，落盘失败回落完整结果。描述文本由装配期 engineSnapshot 拼装。
 */

import { Encoding } from "@/api/common/util/encoding.js";
import { z } from "zod";

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import type { Tool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { BuiltinToolContext } from "../core/builtin-tool-context.manager.js";
import { OverflowSink } from "../core/overflow-sink.manager.js";
import { SearchEngineValidator, type ResolvedEngineConfig, type SearchChainOutput, type SearchOversizeOutput } from "../../../component/tool/search/search-engine.validator.js";
import { ToolWiring } from "../../../component/tool/tool-wiring-guard.js";
import { SearchDispatch, SEARCH_NOT_CONFIGURED_MESSAGE } from "./engines/dispatch.manager.js";
import { LogFactory } from "@/api/common/log/log-factory.js";

const log = LogFactory.create("tool.search");

/** 工具名（注册表 / catalog / policy 共用；测试直引）。 */
export const SEARCH_TOOL_NAME = "search";

const SEARCH_CHAIN_BUDGET_MS = 120_000;
const ENGINE_ERROR_SUMMARY_LIMIT = 300;

/** 入参 params 字段描述。 */
const SEARCH_PARAMS_HINT = "引擎参数对象（自由 JSON）：搜索词 + 引擎方言参数（时间范围 / 结果深度 / 域名过滤 / count 等）都放这里；搜索词字段名随引擎（q / query / search_query），见描述里的逐引擎参数说明；同名参数覆盖模板默认值，引擎忽略未知字段";

/** `search` 工具输入：搜索词与引擎方言参数全在 params。 */
interface SearchToolInput {
    readonly engine?: string;
    readonly params?: Readonly<Record<string, unknown>>;
}

/** `search` 工具输出：正常链输出、超 50KB 落盘形态、或链空配置指引字符串。 */
type SearchToolOutput = SearchChainOutput | SearchOversizeOutput | string;

/** 聚合链错误消息：每引擎一行摘要 + 预算耗尽说明（如有）。 */
function buildChainErrorMessage(failureLines: readonly string[], untried: number): string {
    const parts = ["串行搜索链全部尝试失败：", ...failureLines];
    if (untried > 0) {
        parts.push(`链总预算 ${SEARCH_CHAIN_BUDGET_MS / 1000}s 已耗尽，剩余 ${untried} 个引擎未尝试。`);
    }
    return parts.join("\n");
}

/** 单引擎失败摘要收编：脱敏 + 截断 + 错误码提取，并追加失败行与 attempts 片段。 */
function recordEngineFailure(entry: ResolvedEngineConfig, e: unknown, failureLines: string[], attemptParts: string[]): void {
    const message = e instanceof Error ? e.message : String(e);
    const safe = SearchEngineValidator.redactSecret(message, entry.apiKey).slice(0, ENGINE_ERROR_SUMMARY_LIMIT);
    const code = message.match(/error (\d{3})/i)?.[1];
    const timeout = message.match(/timed out after (\d+)ms/);
    const brief = code ?? (timeout?.[1] ? `超时 ${timeout[1]}ms` : message.slice(0, 40) || "未知错误");
    failureLines.push(`${entry.engine}: ${safe}`);
    attemptParts.push(`${entry.engine} 失败(${brief})`);
}

/** 静态 `search` 工具实例；描述逐引擎段来自装配期 `engineSnapshot`。 */
export const searchTool: Tool<SearchToolInput, SearchToolOutput, BuiltinToolContext> = {
    name: SEARCH_TOOL_NAME,
    description: (ctx) => {
        const engineList = ctx.search?.engineSnapshot;
        let engineSection: string;
        if (engineList == null) {
            engineSection = "当前运行时未装配搜索能力，调用将不可用。";
        }
        else if (engineList.length === 0) {
            engineSection = "当前没有可用的已启用引擎；如需联网检索，请到 设置 → 搜索配置 开启或配置引擎。";
        }
        else {
            engineSection = engineList.map((engine) => `- ${engine.id}（${engine.name}）：${engine.paramHint}`).join("\n");
        }
        return `联网搜索：按当前配置的搜索引擎串行检索网页，结果以 JSON 文本返回（提取引擎响应中的结果数组，字段原样保留），适用于写作资料查找、事实核验与背景考据。

入参：
- engine：可选，指定搜索引擎 id（见下方可用引擎清单）；缺省按配置顺序串行尝试，前一个失败自动降级到下一个；显式指定时钉死该引擎，失败不降级直接报错
- params：引擎参数对象（自由 JSON）。搜索词也放在这里，字段名随引擎不同（如 Brave 用 q、博查用 query、智谱用 search_query），具体见下方逐引擎说明；同名参数覆盖模板默认值，引擎忽略未知字段

可用引擎（按串行链顺序）：
${engineSection}

结果格式：结果以 JSON 文本返回——模板引擎提取引擎响应中最长的对象数组（引擎原始字段原样保留，自行读取所需字段；超 50KB 预算截断并标注），DuckDuckGo 为「标题 — 链接 — 摘要」紧凑列表；发生过降级时附尝试轨迹；全文序列化超 50KB 时自动保存到会话工作区 tmp/ 目录（可用 read 读取）并返回落盘路径。

串行链总预算 ${SEARCH_CHAIN_BUDGET_MS / 1000}s；全链失败返回逐引擎聚合错误。引擎配置在 设置 → 搜索配置 中管理，当回合内改配置下回合生效。`;
    },
    inputSchema: z.object({
        engine: z.string().min(1).optional().describe("可选：指定搜索引擎 id（当前启用且配置完整的引擎，见描述「可用引擎」）；缺省按配置顺序串行尝试（失败自动降级），显式指定时钉死该引擎、失败不降级"),
        params: z.record(z.string(), z.unknown()).optional().describe(SEARCH_PARAMS_HINT),
    }),
    outputSchema: z.union([
        z.string(),
        z.object({
            engine: z.string(),
            attempts: z.string().optional(),
            results: z.union([z.array(z.object({ title: z.string(), url: z.string(), snippet: z.string() })), z.string()]),
        }),
        z.object({
            engine: z.string(),
            savedPath: z.string(),
            message: z.string(),
        }),
    ]),
    async run(input, ctx) {
        const searchResult = ToolWiring.requireContext(ctx.search, SEARCH_TOOL_NAME, `Tool failed: ${SEARCH_TOOL_NAME}`, { cause: new Error("search 工具未装配搜索上下文（当前运行时未注入搜索配置）") });
        if (!searchResult.ok) {
            log.warn("search run：ctx.search 未注入（工具未装配搜索上下文）");
            return Result.err(searchResult.error);
        }
        const search = searchResult.value;

        const chainResult = await search.resolveEngineChain(input.engine);
        if (!chainResult.ok) {
            return Result.err(chainResult.error);
        }
        const chain = chainResult.value;
        if (chain.length === 0) {
            return Result.ok(SEARCH_NOT_CONFIGURED_MESSAGE);
        }

        const params = input.params ?? {};
        let query = "";
        for (const termKey of ["q", "query", "search_query"]) {
            const termValue = params[termKey];
            if (typeof termValue === "string" && termValue.trim().length > 0) {
                query = termValue;
                break;
            }
        }
        if (query.length === 0) {
            return Result.err(new AppError("TOOL_FAILED", { toolName: SEARCH_TOOL_NAME, cause: new Error("params 缺少搜索词：请传 q / query / search_query 之一（字段名随引擎，见描述里的逐引擎参数说明）"), detail: `Tool failed: ${SEARCH_TOOL_NAME}` }));
        }
        const rawCount = params.count ?? params.max_results ?? params.maxResults;
        const maxResults = SearchEngineValidator.normalizeMaxResults(typeof rawCount === "number" ? rawCount : undefined);

        const candidates: readonly ResolvedEngineConfig[] = input.engine != null ? chain.slice(0, 1) : chain;
        const signal = ctx.signal;
        const startedAt = Date.now();
        const failureLines: string[] = [];
        const attemptParts: string[] = [];
        let success: SearchChainOutput | null = null;

        for (const [index, entry] of candidates.entries()) {
            if (signal?.aborted === true) {
                return Result.err(new AppError("TOOL_CANCELLED", { toolName: SEARCH_TOOL_NAME }));
            }
            if (Date.now() - startedAt >= SEARCH_CHAIN_BUDGET_MS) {
                return Result.err(new AppError("TOOL_FAILED", { toolName: SEARCH_TOOL_NAME, cause: new Error(buildChainErrorMessage(failureLines, candidates.length - index)), detail: `Tool failed: ${SEARCH_TOOL_NAME}` }));
            }
            try {
                const response = await SearchDispatch.dispatch({ resolved: entry, query, options: { maxResults }, params, signal });
                if (!response.ok) {
                    if (ctx.signal?.aborted === true) {
                        return Result.err(new AppError("TOOL_CANCELLED", { toolName: SEARCH_TOOL_NAME }));
                    }
                    recordEngineFailure(entry, response.error, failureLines, attemptParts);
                    continue;
                }
                const attempts = attemptParts.length === 0 ? undefined : `${attemptParts.join(" → ")} → ${response.value.engine} 成功`;
                success = attempts == null ? response.value : { ...response.value, attempts };
                break;
            } catch (e) {
                if (ctx.signal?.aborted === true) {
                    return Result.err(new AppError("TOOL_CANCELLED", { toolName: SEARCH_TOOL_NAME }));
                }
                recordEngineFailure(entry, e, failureLines, attemptParts);
            }
        }

        if (success == null) {
            return Result.err(new AppError("TOOL_FAILED", { toolName: SEARCH_TOOL_NAME, cause: new Error(buildChainErrorMessage(failureLines, 0)), detail: `Tool failed: ${SEARCH_TOOL_NAME}` }));
        }

        const serialized = JSON.stringify(success);
        if (Encoding.utf8ByteLength(serialized) > TOOL_OUTPUT_MAX_BYTES) {
            try {
                const sink = await OverflowSink.sink(ctx, { tool: SEARCH_TOOL_NAME, content: serialized, contentType: "application/json" });
                return Result.ok({ engine: success.engine, savedPath: sink.savedPath, message: sink.message });
            } catch (error) {
                log.debug("超预算落盘失败，回落完整输出", { error });
            }
        }
        return Result.ok(success);
    },
};
