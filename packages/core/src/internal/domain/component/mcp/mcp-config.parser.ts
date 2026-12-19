/**
 * MCP 旧配置解析：KKV 存储值（JSON 字符串 / 已解析配置数组）→ 旧形态配置列表。
 * 只服务 `mcp-v1` 迁移（把旧 KKV 数据搬进 `mcp_server` 表），读口径与旧存储一致：
 * 未知字段丢弃、非法条目跳过、损坏 JSON 回空列表、缺 enabled 视为启用。
 *
 * @module domain/component/mcp/mcp-config.parser
 */

import { Coerce } from "@/api/common/util/coerce.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, type McpTransportType } from "@/api/model/mcp/mcp-server-rules.js";

/** 旧存储里的传输类型（含已废弃的 stdio，迁移时跳过）。 */
export type McpLegacyTransportType = McpTransportType | "stdio";

/** 旧存储里的鉴权形态。 */
export type McpLegacyAuthConfig =
    | { readonly type: "none" }
    | { readonly type: "bearer"; readonly secretRef: string }
    | { readonly type: "oauth" };

/** 旧存储里的传输形态。 */
export type McpLegacyTransportConfig =
    | { readonly type: "stdio" }
    | { readonly type: "http"; readonly url: string }
    | { readonly type: "sse"; readonly url: string };

/** 旧 KKV 里的一台 MCP 服务器（迁移输入形态）。 */
export interface McpLegacyServerConfig {
    readonly id: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly transport: McpLegacyTransportConfig;
    readonly timeoutMs: number;
    readonly auth: McpLegacyAuthConfig;
}

/** type 别名表（大小写不敏感）。 */
const TYPE_ALIASES: Readonly<Record<string, McpLegacyTransportType>> = {
    http: "http",
    streamablehttp: "http",
    "streamable-http": "http",
    streamable_http: "http",
    stdio: "stdio",
    sse: "sse",
};

/** 单条归一：id 缺失 / 类型认不出 / http·sse 缺 url 的条目跳过（返回 null 被过滤）。 */
const parseServerEntry = (entry: unknown): McpLegacyServerConfig | null => {
    if (Guards.isRecord(entry)) {
        const id = Coerce.strictText(entry.id)?.trim() ?? "";
        if (id !== "") {
            const description = Coerce.strictText(entry.description) ?? "";
            const transportRecord = Guards.isRecord(entry.transport) ? entry.transport : null;
            const url = (Coerce.strictText(transportRecord?.url ?? entry.url) ?? "").trim();
            // type 归一：显式 type 查别名表（大小写不敏感）；缺 type 按 Claude Desktop 形态推断（command → stdio、url → http）。
            const typeText = Coerce.strictText(transportRecord?.type ?? entry.type);
            let type: McpLegacyTransportType | null = null;
            if (typeText != null) {
                type = TYPE_ALIASES[typeText.trim().toLowerCase()] ?? null;
            } else if (Coerce.strictText(transportRecord?.command ?? entry.command) != null) {
                type = "stdio";
            } else if (url !== "") {
                type = "http";
            }
            if (type == null) {
                return null;
            }
            if (type !== "stdio" && url === "") {
                return null;
            }
            let transport: McpLegacyTransportConfig;
            if (type === "stdio") {
                transport = { type: "stdio" };
            } else if (type === "sse") {
                transport = { type: "sse", url };
            } else {
                transport = { type: "http", url };
            }
            // 0 / 负数钳到下限（原生层对 <= 0 会落回 600 秒默认预算）；非数字回缺省。
            const timeoutRaw = Coerce.number(entry.timeoutMs);
            const timeoutMs = timeoutRaw === undefined ? MCP_DEFAULT_TIMEOUT_MS : Math.max(MCP_MIN_TIMEOUT_MS, timeoutRaw);
            // auth：存储形态原样保留（bearer 的 ref / oauth / none），识别不出回 none。
            const storedAuth = Guards.isRecord(entry.auth) ? entry.auth : null;
            const storedAuthType = Coerce.strictText(storedAuth?.type);
            const secretRef = storedAuthType === "bearer" ? (Coerce.strictText(storedAuth?.secretRef)?.trim() ?? null) : null;
            let auth: McpLegacyAuthConfig;
            if (storedAuthType === "oauth") {
                auth = { type: "oauth" };
            } else if (secretRef != null) {
                auth = { type: "bearer", secretRef };
            } else {
                auth = { type: "none" };
            }
            return { id, description, enabled: entry.enabled !== false, transport, timeoutMs, auth };
        }
        return null;
    }
    return null;
};

export const McpConfigParser = {
    /**
     * 解析旧 KKV 存储值（`servers` 键的 JSON 字符串 / 已解析的配置数组）。容错归一，
     * 永不 throw：损坏 JSON 回缺省（空列表），非法条目跳过，缺 enabled 视为启用。
     */
    // nm-style: keep-public — 迁移测试与 mcp-v1 的存储值归一规则（独立用例矩阵，与 IO 读通道分离）。
    parse: (raw: unknown): readonly McpLegacyServerConfig[] => {
        if (typeof raw === "string") {
            const parsed = Json.parseText(raw);
            return parsed.ok ? McpConfigParser.parse(parsed.value) : [];
        }
        return Array.isArray(raw) ? raw.map(parseServerEntry).filter((config): config is McpLegacyServerConfig => config != null) : [];
    },

    /**
     * 解析旧 KKV 存储值（`disabledTools` 键的 JSON 字符串 / 已解析的对象）。容错归一，
     * 永不 throw：值不是字符串数组的条目跳过，整体损坏回空表（等价于全部工具启用）。
     */
    // nm-style: keep-public — 同 parse：迁移用的存储值归一规则（独立用例矩阵）。
    parseDisabledTools: (raw: unknown): Record<string, string[]> => {
        const text = typeof raw === "string" ? Json.parseText(raw) : null;
        // 非字符串（已解析的对象）原样判形状；字符串解析失败按损坏处理。
        let value: unknown = raw;
        if (text != null) {
            value = text.ok ? text.value : null;
        }
        if (!Guards.isRecord(value)) return {};
        return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every((name) => typeof name === "string")));
    },
} as const;
