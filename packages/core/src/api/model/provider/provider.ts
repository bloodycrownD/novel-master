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

    /** 已有的一行：十个字段全部由调用方给。 */
    constructor(id: string, builtinKey: string | null, protocol: LlmProtocolKind, baseUrl: string, displayName: string, headers: Readonly<Record<string, string>>, bodyParams: Readonly<Record<string, unknown>>, isBuiltin: boolean, createdAtMs: number, updatedAtMs: number);
    /** 新建的自定义服务商：编号随机生成，不是内置，创建和更新时间是同一时刻。 */
    constructor(protocol: LlmProtocolKind, baseUrl: string, displayName: string, headers: Readonly<Record<string, string>>, bodyParams: Readonly<Record<string, unknown>>);
    constructor(...args: [string, string | null, LlmProtocolKind, string, string, Readonly<Record<string, string>>, Readonly<Record<string, unknown>>, boolean, number, number] | [LlmProtocolKind, string, string, Readonly<Record<string, string>>, Readonly<Record<string, unknown>>]) {
        if (args.length === 5) {
            const now = Date.now();
            args = [Random.uuid(), null, ...args, false, now, now];
        }
        [this.id, this.builtinKey, this.protocol, this.baseUrl, this.displayName, this.headers, this.bodyParams, this.isBuiltin, this.createdAtMs, this.updatedAtMs] = args;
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
        return Result.ok(new LlmProvider(String(row.id), row.builtin_key != null ? String(row.builtin_key) : null, String(row.protocol) as LlmProtocolKind, String(row.base_url), displayName, headers, Coerce.record(String(row.body_params_json ?? "{}")) ?? {}, Number(row.is_builtin) === 1, Number(row.created_at_ms), Number(row.updated_at_ms)));
    }
}

export const ProviderModel = {
    /** 标准 provider API Key 的 secret 表里的名字。 */
    apiKeyRef(providerId: string): string {
        return `provider/${providerId}/apiKey`;
    },

} as const;
