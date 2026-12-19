/**
 * LLM provider 实体。
 *
 * @module domain/model/provider/provider
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Coerce } from "@/api/common/util/coerce.js";
import { Random } from "@/api/common/util/random.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";

/** 新建一个服务商时调用方要给的；编号、内置标记、两个时间由构造函数补。 */
export interface NewProviderFields {
    readonly protocol: LlmProtocolKind;
    readonly baseUrl: string;
    /** 对人展示名称；必填非空。 */
    readonly displayName: string;
    readonly headers: Readonly<Record<string, string>>;
    /** 自定义参数：原样合并进请求体顶层（值任意 JSON，不限字符串）。 */
    readonly bodyParams: Readonly<Record<string, unknown>>;
}

/** 一行的全部字段：从库里读出来、或内置行。 */
export interface ProviderFields extends NewProviderFields {
    readonly id: string;
    /** 仅内置行非空：openai / anthropic / …；自定义为 null。 */
    readonly builtinKey: string | null;
    readonly isBuiltin: boolean;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
}

export class LlmProvider {
    declare readonly id: string;
    /** 仅内置行非空：openai / anthropic / …；自定义为 null。 */
    declare readonly builtinKey: string | null;
    declare readonly protocol: LlmProtocolKind;
    declare readonly baseUrl: string;
    /** 对人展示名称；必填非空。 */
    declare readonly displayName: string;
    declare readonly headers: Readonly<Record<string, string>>;
    /** 自定义参数：原样合并进请求体顶层（值任意 JSON，不限字符串）。 */
    declare readonly bodyParams: Readonly<Record<string, unknown>>;
    declare readonly isBuiltin: boolean;
    declare readonly createdAtMs: number;
    declare readonly updatedAtMs: number;

    /** 已有的一行：字段全部由调用方给。 */
    constructor(fields: ProviderFields);
    /** 新建的自定义服务商：编号随机生成，不是内置，创建和更新时间是同一时刻。 */
    constructor(fields: NewProviderFields);
    constructor(fields: NewProviderFields & Partial<ProviderFields>) {
        const now = Date.now();
        Object.assign(this, { id: Random.uuid(), builtinKey: null, isBuiltin: false, createdAtMs: now, updatedAtMs: now }, fields);
    }

    /** 数据库行转实体；显示名为空的脏行返回失败，不抛错。 */
    static fromRow(row: Readonly<Record<string, unknown>>): Result<LlmProvider, AppError> {
        const displayName = row.display_name == null ? "" : String(row.display_name).trim();
        if (displayName === "") {
            const failure: Result<LlmProvider, AppError> = Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `服务商 display_name 不得为空（id=${String(row.id)}）`, providerId: String(row.id) }));
            return failure;
        }
        const headers: Record<string, string> = {};
        // 列里的 JSON 根不对（不是对象、解析失败）时当成空对象，不抛错。
        for (const [key, value] of Object.entries(Coerce.record(String(row.headers_json ?? "{}")) ?? {})) {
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
            bodyParams: Coerce.record(String(row.body_params_json ?? "{}")) ?? {},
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
