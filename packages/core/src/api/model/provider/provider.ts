/**
 * LLM provider 实体。
 *
 * @module domain/model/provider/provider
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Coerce } from "@/api/common/util/coerce.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";

/** 列里存的 JSON 根必须是对象；根不对（不是对象、解析失败）时当成空对象，不抛错。 */
function jsonObjectOf(json: string): Record<string, unknown> {
    return Coerce.record(json) ?? {};
}

export class LlmProvider {
    readonly id: string;
    /** 仅内置行非空：openai / anthropic / …；自定义为 null。 */
    readonly builtinKey: string | null;
    readonly protocol: LlmProtocolKind;
    readonly baseUrl: string;
    /** 对人展示名称；必填非空。 */
    readonly displayName: string;
    readonly headers: Readonly<Record<string, string>>;
    /** 自定义参数：原样合并进请求体顶层（值任意 JSON，不限字符串）。 */
    readonly bodyParams: Readonly<Record<string, unknown>>;
    readonly isBuiltin: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;

    constructor(fields: { id: string; builtinKey: string | null; protocol: LlmProtocolKind; baseUrl: string; displayName: string; headers: Readonly<Record<string, string>>; bodyParams: Readonly<Record<string, unknown>>; isBuiltin: boolean; createdAtMs: number; updatedAtMs: number }) {
        this.id = fields.id;
        this.builtinKey = fields.builtinKey;
        this.protocol = fields.protocol;
        this.baseUrl = fields.baseUrl;
        this.displayName = fields.displayName;
        this.headers = fields.headers;
        this.bodyParams = fields.bodyParams;
        this.isBuiltin = fields.isBuiltin;
        this.createdAtMs = fields.createdAtMs;
        this.updatedAtMs = fields.updatedAtMs;
    }

    /** 数据库行转实体；显示名为空的脏行返回失败，不抛错。 */
    static fromRow(row: Readonly<Record<string, unknown>>): Result<LlmProvider, AppError> {
        const displayName = row.display_name == null ? "" : String(row.display_name).trim();
        if (displayName === "") {
            const failure: Result<LlmProvider, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `服务商 display_name 不得为空（id=${String(row.id)}）`, providerId: String(row.id) }));
            return failure;
        }
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(jsonObjectOf(String(row.headers_json ?? "{}")))) {
            if (typeof value === "string") {
                headers[key] = value;
            }
        }
        return Result.ok(new LlmProvider({
            id: String(row.id),
            builtinKey: row.builtin_key != null ? String(row.builtin_key) : null,
            protocol: String(row.protocol) as LlmProtocolKind,
            baseUrl: String(row.base_url),
            displayName,
            headers,
            bodyParams: jsonObjectOf(String(row.body_params_json ?? "{}")),
            isBuiltin: Number(row.is_builtin) === 1,
            createdAtMs: Number(row.created_at_ms),
            updatedAtMs: Number(row.updated_at_ms),
        }));
    }
}

export const ProviderModel = {
    /** 标准 provider API Key 的 secret 表里的名字。 */
    apiKeyRef(providerId: string): string {
        return `provider/${providerId}/apiKey`;
    },

} as const;
