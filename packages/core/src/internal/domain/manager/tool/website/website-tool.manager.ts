import { Completed } from "@/api/common/errors/outcome.js";
/**
 * `website` 工具：按指定网站站点的请求模板发送一次 HTTP 请求，响应正文原样返回
 * （超过 50KB 自动落盘到会话 workplace tmp 目录并返回路径）。
 *
 * 入参 `website(site, params)`：站点编号决定请求模板与鉴权方式；params 是站点
 * 参数对象（GET 拼查询串 / POST 浅合并到默认请求体），字段名与含义见描述里的
 * 逐站点参数说明。描述文本由装配期 `siteSnapshot` 拼装。
 *
 * @module domain/manager/tool/website/website-tool.manager
 */

import { Encoding } from "@/api/common/util/encoding.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import type { Tool } from "@/internal/domain/model/tool/tool.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { WebsiteToolContext } from "@/internal/domain/model/tool/tool-context.js";
import { OverflowSink } from "../core/overflow-sink.manager.js";
import { ToolWiring } from "../../../component/tool/tool-wiring-guard.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { WEBSITE_TOOL_NAME } from "@/api/model/website/website-site.js";

const log = LogFactory.create("tool.website");

/** 参数对象字段描述。 */
const WEBSITE_PARAMS_HINT = "站点参数对象（自由 JSON）：GET 会拼成 URL 查询串，POST 会浅合并到默认请求体；字段名与含义见描述里逐个站点的参数说明";

/** `website` 工具输入：站点编号与站点参数对象。 */
interface WebsiteToolInput {
    readonly site: string;
    readonly params?: Readonly<Record<string, unknown>>;
}

/** `website` 工具输出：响应正文或超 50KB 落盘形态。 */
type WebsiteToolOutput = string | {
    readonly site: string;
    readonly savedPath: string;
    readonly message: string;
};

/** 静态 `website` 工具实例；描述逐站点段来自装配期 `siteSnapshot`。 */
export const websiteTool: Tool<WebsiteToolInput, WebsiteToolOutput, WebsiteToolContext> = {
    name: WEBSITE_TOOL_NAME,
    description: (ctx) => {
        const siteList = ctx.website?.siteSnapshot;
        let siteSection: string;
        if (siteList == null) {
            siteSection = "当前运行时未装配网站能力，调用将不可用。";
        } else if (siteList.length === 0) {
            siteSection = "当前没有可用的已启用站点；如需联网请求，请到 设置 → 网站配置 启用或配置站点。";
        } else {
            siteSection = siteList.map((site) => `- ${site.id}（${site.displayName}）：${site.paramHint}`).join("\n");
        }
        return `联网请求：按指定网站站点的请求模板发送一次 HTTP 请求（GET 参数拼查询串 / POST 参数浅合并到默认请求体），响应正文原样返回，适用于写作资料查找、事实核验与背景考据。

入参：
- site：必填，网站站点编号（见下方可用站点清单）
- params：站点参数对象（自由 JSON），字段见下方逐个站点说明

可用站点：
${siteSection}

结果格式：响应正文作为字符串原样返回（DuckDuckGo 内置站点返回结果数组的 JSON 文本）；正文超过 50KB 时自动保存到会话工作区 tmp/ 目录（可用 read 读取）并返回落盘路径。站点配置在 设置 → 网站配置 管理，当回合内改配置下回合生效。`;
    },
    inputSchema: {
        type: "object",
        properties: {
            site: { type: "string", minLength: 1, description: "网站站点编号（见描述「可用站点」）" },
            params: { type: "object", description: WEBSITE_PARAMS_HINT },
        },
        required: ["site"],
    },
    outputSchema: {
        anyOf: [
            { type: "string" },
            {
                type: "object",
                properties: { site: { type: "string" }, savedPath: { type: "string" }, message: { type: "string" } },
                required: ["site", "savedPath", "message"],
            },
        ],
    },
    run(input, ctx) {
        // 本工具自己的在途请求：abort() 按下控制器，在途的请求带着这个信号停下。
        const controller = new AbortController();
        return { result: executeWebsite(input, ctx, controller.signal).then((value) => new Completed(value)), abort: () => controller.abort() };
    },
};

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeWebsite(input: WebsiteToolInput, ctx: WebsiteToolContext, signal: AbortSignal): Promise<Result<WebsiteToolOutput, AppError>> {
    const websiteResult = ToolWiring.requireContext(ctx.website, WEBSITE_TOOL_NAME, `Tool failed: ${WEBSITE_TOOL_NAME}`, {
        cause: new Error("website 工具未装配网站上下文（当前运行时未注入网站配置）"),
    });
    if (!websiteResult.ok) {
        log.warn("website run：ctx.website 未注入（工具未装配网站上下文）");
        return Result.err(websiteResult.error);
    }
    const found = await CoreContainer.get("websiteService").queryById(input.site);
    const foundSite = found.ensure((site) => site != null, new AppError("TOOL_WEBSITE_INVALID_ARGUMENT", { descriptor: { key: "error.tool.website_site_not_found", params: { site: input.site } } }));
    if (!foundSite.ok) {
        return Result.err(foundSite.error);
    }
    const site = foundSite.value;
    if (!site.runnable) {
        return Result.err(new AppError("TOOL_WEBSITE_FAILED", {
            descriptor: { key: "error.tool.website_site_not_runnable", params: { site: site.id } },
        }));
    }
    const request = CoreContainer.get("websiteRequestManager").run(site, input.params ?? {}, signal);
    const outcome = await request.result;
    if (outcome.kind === "failed") {
        return Result.err(outcome.error);
    }
    if (outcome.kind !== "completed") {
        return Result.err(new AppError("TOOL_CANCELLED", { toolName: WEBSITE_TOOL_NAME }));
    }
    const text = outcome.value;
    if (Encoding.utf8ByteLength(text) > TOOL_OUTPUT_MAX_BYTES) {
        try {
            const sink = await OverflowSink.sink(ctx, { tool: WEBSITE_TOOL_NAME, content: text, contentType: "text/plain" });
            return Result.ok({ site: site.id, savedPath: sink.savedPath, message: sink.message });
        } catch (error) {
            log.debug("超预算落盘失败，回落完整输出", { error });
        }
    }
    return Result.ok(text);
}