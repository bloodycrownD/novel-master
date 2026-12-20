/**
 * MCP 失败分类器（spec §四四层判定）：status → contentType → body 形状 →
 * isError 文本嗅探。内部 kind 只有 7 个、不细分厂商标码；detail 永远带原文
 * （JSON 截 2KB；HTML 取 `<title>` 再接正文前 200 字符，整体钳 2KB）。
 *
 * kind → action 固定映射：auth → reauthorize（配了 bearer 时 fix-config，经
 * {@link McpFailureClassifier.actionForKind} 由知道 auth 配置的调用方细化）；
 * permission → fix-config；rate-limit / server / network → retry；
 * protocol / unknown → report。
 *
 * @module domain/component/mcp/mcp-failure-classifier
 */

import { SdkError, SdkErrorCode } from "@modelcontextprotocol/client";
import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { Text } from "@/api/common/util/text.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import type { McpFailure, McpFailureAction, McpFailureKind } from "../../model/mcp/mcp-failure.js";
import type { McpAuthType } from "@/api/model/mcp/mcp-server-constants.js";
import { McpTransportError } from "@/internal/infra/mcp/ports/mcp-transport.port.js";

/** `classify` 入参：一次 HTTP 响应（或 CallToolResult 原文）的分类现场。 */
export interface McpFailureClassifyParams {
    readonly status?: number;
    readonly contentType?: string | null;
    readonly body: string;
    readonly wwwAuthenticate?: string | null;
}

/** detail 的字节上限（JSON 截 2KB；HTML 拼完后同样钳到这里）。 */
const DETAIL_MAX_BYTES = 2048;

/** HTML 正文取前 200 字符。 */
const HTML_BODY_PREFIX_CHARS = 200;

/** HTML `<title>` 提取（自闭合属性容忍，标题内不含标签）。 */
const TITLE_PATTERN = /<title[^>]*>([^<]*)<\/title>/i;

/** detail 组装：统一钳 2KB（原文永不丢——截断的是长度，不是内容通道）。 */
const detailFrom = (text: string): string => Text.sliceUtf8Bytes(text, DETAIL_MAX_BYTES);

/** 失败构造（action 走 {@link McpFailureClassifier.actionForKind} 固定映射；status 可选）。 */
const buildFailure = (kind: McpFailureKind, detail: string, status: number | undefined): McpFailure =>
    ({kind, action: McpFailureClassifier.actionForKind(kind), detail, ...(status === undefined ? {} : {status})});

/** isError 文本的鉴权失败措辞（spec §四第 4 层，T-M9 锁定口径）。 */
const AUTH_TEXT_PATTERN = /401|unauthorized|invalid.?token|expired|credential|api.?key|forbidden/i;

export const McpFailureClassifier = {
    /**
     * 四层判定入口（params 对象入参）：401/403/429/5xx 按状态直判；2xx 非
     * json / event-stream 按网关错误页判；body 按 JSON-RPC 或业务码形状判；
     * 最后 isError 文本嗅探升级 auth / permission，都不命中回 unknown/report。
     */
    classify: (p: McpFailureClassifyParams): McpFailure => {
        if (p.status === 401) {
            const detail = p.wwwAuthenticate != null && p.wwwAuthenticate !== "" ? detailFrom(p.wwwAuthenticate) : detailFrom(p.body);
            return buildFailure("auth", detail, p.status);
        }
        if (p.status === 403) return buildFailure("permission", detailFrom(p.body), p.status);
        if (p.status === 429) return buildFailure("rate-limit", detailFrom(p.body), p.status);
        if (p.status !== undefined && p.status >= 500) return buildFailure("server", detailFrom(p.body), p.status);
        const contentType = (p.contentType ?? "").toLowerCase();
        if (p.status !== undefined && p.status >= 200 && p.status < 300 && !contentType.includes("json") && !contentType.includes("event-stream")) {
            // 第 2 层：2xx 非 json / event-stream → 网关错误页（`<title>` + 正文前 200 字符）。
            const title = TITLE_PATTERN.exec(p.body)?.[1]?.trim() ?? "";
            const prefix = p.body.slice(0, HTML_BODY_PREFIX_CHARS);
            return buildFailure("server", detailFrom(title === "" ? prefix : `${title}\n${prefix}`), p.status);
        }
        // 第 3 层：body 形状——标准 JSON-RPC（有 jsonrpc 字段）优先于业务码形状。
        const parsed = Json.parseObject(p.body);
        if (parsed.ok) {
            const body = parsed.value;
            if ("jsonrpc" in body) {
                // 标准 JSON-RPC 的 -32603 是服务端内部错误（可重试），其余错误码是协议层面的错误。
                const errorCode = Coerce.strictNumber(Guards.isRecord(body.error) ? body.error.code : undefined);
                return buildFailure(errorCode === -32603 ? "server" : "protocol", detailFrom(p.body), p.status);
            }
            const businessCode = Coerce.strictNumber(body.code) ?? Coerce.strictNumber(Guards.isRecord(body.error) ? body.error.code : undefined) ?? Coerce.strictNumber(body.error_code);
            if (businessCode != null) {
                switch (businessCode) {
                    case 401:
                        return buildFailure("auth", detailFrom(p.body), p.status);
                    case 403:
                        return buildFailure("permission", detailFrom(p.body), p.status);
                    case 429:
                        return buildFailure("rate-limit", detailFrom(p.body), p.status);
                    default:
                        return buildFailure("server", detailFrom(p.body), p.status);
                }
            }
        }
        // 第 4 层：isError 文本嗅探升级（forbidden 措辞归 permission，其余 auth）。
        if (AUTH_TEXT_PATTERN.test(p.body)) return buildFailure(/forbidden/i.test(p.body) ? "permission" : "auth", detailFrom(p.body), p.status);
        return buildFailure("unknown", detailFrom(p.body), p.status);
    },

    /** 任意错误 → McpFailure：没有响应的传输错误归 network/retry，有响应的按 raw 四层分类；官方超时归 network/retry；其余按文本归 unknown，最后按 server.authType 细化 action。 */
    classifyError: (server: McpServer, error: unknown): McpFailure => {
        let failure: McpFailure;
        if (error instanceof McpTransportError) {
            if (error.raw == null) {
                failure = { kind: "network", action: "retry", detail: error.message };
            } else {
                failure = McpFailureClassifier.classify({ status: error.raw.status, contentType: error.raw.contentType, body: error.raw.body ?? error.message, wwwAuthenticate: error.wwwAuthenticate });
            }
        } else if (SdkError.isInstance(error)) {
            const kind = error.code === SdkErrorCode.RequestTimeout ? "network" : "protocol";
            failure = { kind, action: kind === "network" ? "retry" : "report", detail: error.message };
        } else {
            failure = McpFailureClassifier.classify({ body: error instanceof Error ? error.message : String(error) });
        }
        return { ...failure, action: McpFailureClassifier.actionForKind(failure.kind, server.authType) };
    },

    /**
     * kind → action 固定映射（spec §四）；知道 server 鉴权配置的调用方传
     * `authType` 细化 auth 的去向（bearer → fix-config，其余 → reauthorize）。
     */
    actionForKind: (kind: McpFailureKind, authType?: McpAuthType): McpFailureAction => {
        switch (kind) {
            case "auth":
                return authType === "bearer" ? "fix-config" : "reauthorize";
            case "permission":
                return "fix-config";
            case "rate-limit":
            case "server":
            case "network":
                return "retry";
            default:
                return "report";
        }
    },
} as const;
