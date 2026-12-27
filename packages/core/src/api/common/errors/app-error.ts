/**
 * 统一错误类。
 *
 * 错误码、可读 key、静态 desc 与缺省 message 模板（messageKey）定义在
 * `errors/error-codes.ts`；本文件负责运行期错误对象、参数类型表
 * {@link ErrorParamsMap}、跨进程序列化形态与 instanceof 守卫。code 给日志、
 * 统计与跨进程用，一经发布永不复用、永不改号；message 保留运行期上下文。
 *
 * 构造统一走 `new AppError(key, params?, options?)`：params 的成员名与类型由
 * {@link ErrorParamsMap} 编译期校验，`detail` 覆盖动态文案，`descriptor`（或
 * params 里第一个 descriptor 形状的成员）接管该次错误的 messageKey。
 *
 * @module errors/app-error
 */

import type { MessageParams } from "@/api/common/i18n/index.js";
import type { ZodIssue } from "zod";
import { CORE_MESSAGE_KEY_PATTERN, type CoreMessageDescriptor, type CoreMessageKey } from "@/api/common/i18n/keys.js";
import { ErrorCodes, type ErrorCodeDef, type ErrorKey, type ErrorNumber } from "./error-codes.js";

/** 跨进程/日志用的序列化形状。 */
interface AppErrorWire {
    readonly key: ErrorKey;
    readonly code: ErrorNumber;
    readonly desc: string;
    readonly message: string;
    readonly messageKey?: CoreMessageKey;
    readonly messageParams?: MessageParams;
    readonly details?: Record<string, unknown>;
}

/**
 * 每个 key 的 message 参数形态；未登记 = 无参数（只剩 detail/descriptor 通道）。
 *
 * 字段名与既有 details 的实际命名逐字一致（camelCase，不改名）；可选性按既有
 * 调用点实际携带的字段给出（个别既有调用点不带 path，故 `VFS_NOT_FOUND.path`
 * 放宽为可选），message 组装必需项在能保证时必填——缺参会渲染出字面 `{placeholder}`。
 */
export interface ErrorParamsMap {
    AGENT_NOT_FOUND: { readonly agentId: string };
    AGENT_REFERENCED_NOT_FOUND: { readonly agentId: string; readonly detail: string };
    AGENT_INVALID_MODEL: { readonly modelId?: string };
    INFRA_ROLLBACK_DEGRADED: { readonly causeText: string; readonly steps: string; readonly rollbackErrors?: readonly { readonly step: string; readonly error: unknown }[] };
    INFRA_BASELINE_TOO_OLD: { readonly minimumVersion?: string };
    INFRA_UNSUPPORTED_PLATFORM: { readonly platform: string };
    FORMAT_INVALID_VERSION: { readonly version: string };
    DB_BACKUP_REPLACE_INCOMPLETE: { readonly reason: string; readonly recoveryHint?: string; readonly providerTablesRestored?: boolean; readonly cause?: unknown };
    VFS_NOT_FOUND: {
        readonly path?: string;
        readonly entryId?: number;
        readonly version?: string | null;
        readonly missing?: readonly { readonly entryId: number; readonly version: string }[];
        readonly cause?: unknown;
    };
    VFS_REPLACE_NOT_FOUND: {
        readonly path: string;
        readonly oldStringLength: number;
        readonly longestCommonSubstring: string;
        readonly lcsLength: number;
        readonly lcsOccurrences: number;
        readonly oldStringPreview?: string;
        readonly fileHintPreview?: string;
    };
    VFS_DIRECTORY_NOT_EMPTY: { readonly path: string };
    VFS_INVALID_PATH: { readonly path: string; readonly reason?: string | CoreMessageDescriptor };
    VFS_INVALID_NAME: { readonly path: string; readonly reason?: string | CoreMessageDescriptor };
    VFS_IS_DIRECTORY: { readonly path: string };
    VFS_ALREADY_EXISTS: { readonly path: string };
    VFS_NOT_A_DIRECTORY: { readonly path: string };
    VFS_PARENT_NOT_FOUND: { readonly path: string };
    VFS_FORBIDDEN: { readonly path: string };
    VFS_INVALID_PATTERN: { readonly pattern: string };
    VFS_CHARACTER_CARD_INVALID_PATH: { readonly path: string };
    VFS_ZIP_INVALID_PATH: { readonly path: string };
    VFS_ZIP_DUPLICATE_PATH: { readonly path: string };
    VFS_CHARACTER_CARD_UNSUPPORTED_SPEC: { readonly spec?: string };
    VFS_IMPORT_FAILED: { readonly base?: string };
    VFS_CONTENT_CORRUPT: {
        readonly format?: string;
        readonly memberCount?: number;
        readonly byteLength?: number;
        readonly headerLength?: number;
        readonly offset?: number;
        readonly length?: number;
        readonly segmentLength?: number;
        readonly segmentIndex?: number;
        readonly targetSize?: number;
        readonly limit?: number;
        readonly phase?: string;
        readonly packId?: number;
        readonly label?: string;
        readonly actualType?: string;
    };
    VFS_CONTENT_UNSUPPORTED_FORMAT: { readonly format?: string; readonly encoding?: string; readonly label?: string };
    VFS_CONTENT_BLOB_MISSING: { readonly contentHash?: string; readonly path?: string; readonly lostPaths?: readonly string[] };
    VFS_RESTORE_FAILED: { readonly causes?: readonly unknown[] };
    VFS_ZIP_INVALID_UTF8: { readonly byteLength?: number };
    VFS_SINGLE_FILE_TOO_LARGE: { readonly sizeBytes: number; readonly maxBytes: number };
    VFS_SINGLE_FILE_READ_FAILED: { readonly reason: string };
    VFS_SINGLE_FILE_NOT_FOUND: { readonly path: string };
    VFS_SINGLE_FILE_EXPORT_TARGET_INVALID: { readonly logicalPath: string };
    TOOL_WEBSITE_TEMPLATE_INVALID: { readonly reason?: string };
    TOOL_WEBSITE_INVALID_ARGUMENT: { readonly reason?: string };
    TOOL_NOT_FOUND: { readonly toolName: string };
    TOOL_INVALID_ARGUMENT: { readonly toolName: string; readonly issues?: readonly ZodIssue[] };
    TOOL_FAILED: { readonly toolName: string; readonly cause?: unknown };
    TOOL_FORBIDDEN: { readonly toolName: string; readonly path: string };
    TOOL_CANCELLED: { readonly toolName: string; readonly detail?: string };
    PROVIDER_NOT_FOUND: { readonly providerId?: string; readonly modelId?: string };
    PROVIDER_API_KEY_NOT_SET: { readonly providerId?: string };
    PROVIDER_BUILTIN_PROVIDER: { readonly providerId?: string };
    PROVIDER_MODEL_NOT_SAVED: { readonly modelId?: string };
    /** model_label 尽量带 modelName，拿不到时用模型 id。 */
    PROVIDER_MODEL_UNAVAILABLE: { readonly modelId?: string; readonly model_label?: string };
    PROVIDER_INVALID_MODEL_NAME: { readonly modelId?: string };
    PROVIDER_MODEL_NAME_DUPLICATE: { readonly modelId?: string; readonly providerId?: string };
    PROVIDER_INVALID_MODEL_ID: { readonly modelId?: string };
    PROVIDER_INVALID_ARGUMENT: { readonly modelId?: string; readonly providerId?: string; readonly issues?: readonly ZodIssue[] };
    /** status 是非 2xx 响应的状态码。 */
    PROVIDER_HTTP_ERROR: { readonly status?: number; readonly providerId?: string };
    /** timeoutMs 仅在 transport 自己报出预算时携带（流式已无整调用预算，公共层不再触发超时）。 */
    PROVIDER_STREAM_TIMEOUT: { readonly phase: "first-chunk" | "idle"; readonly timeoutMs?: number };
    CHAT_NOT_FOUND: { readonly kind: string; readonly id: string; readonly messageId?: string; readonly projectId?: string; readonly sessionId?: string };
    SESSION_BUSY: { readonly id: string };
    PROJECT_BUSY_COPYING: { readonly id: string };
    CHAT_INVALID_ARGUMENT: { readonly path?: string };
    CHAT_MESSAGE_CORRUPT: { readonly messageId?: string; readonly field?: string };
    SKILL_INVALID_NAME: { readonly skillName: string; readonly reason?: string | CoreMessageDescriptor };
    SKILL_INVALID_PATH: { readonly path: string; readonly reason?: string | CoreMessageDescriptor };
    SKILL_MISSING_DOMAIN: { readonly skillName: string };
    SKILL_MISSING_PROJECT_ID: { readonly skillName: string };
    SKILL_NOT_FOUND: { readonly skillName: string; readonly path?: string; readonly domain?: string };
    SKILL_ALREADY_EXISTS: { readonly skillName: string };
    SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND: { readonly messageId: string; readonly sessionId?: string; readonly logicalPath?: string };
    SESSION_FS_ROLLBACK_MESSAGE_SESSION_MISMATCH: { readonly messageId: string; readonly sessionId?: string };
    SESSION_FS_RESTORE_REVISION_MISSING: { readonly logicalPath: string; readonly revisionVersion: string; readonly sessionId?: string; readonly messageId?: string };
    SESSION_FS_ROLLBACK_NO_CHECKPOINT: { readonly messageId?: string; readonly sessionId?: string };
    SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED: { readonly sessionId?: string; readonly messageId?: string; readonly logicalPath?: string };
    SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET: { readonly sessionId?: string; readonly messageId?: string };
    SESSION_FS_ROLLBACK_CONFLICT: { readonly expectedMessageCount: number; readonly actualMessageCount: number; readonly sessionId?: string; readonly messageId?: string };
    SESSION_FS_ROLLBACK_TAIL_DRIFT: { readonly expectedMessageCount: number; readonly actualMessageCount: number; readonly sessionId?: string; readonly messageId?: string };
    PROMPT_INVALID_YAML: { readonly offset?: number };
    PROMPT_INVALID_BLOCK: { readonly offset?: number };
    PROMPT_UNKNOWN_FIELD: { readonly offset?: number };
    PROMPT_UNSUPPORTED_SYNTAX: { readonly offset?: number };
    PROMPT_INVALID_MACRO: { readonly cause?: unknown };
    SMART_SORT_RULE_INVALID_ARGUMENT: { readonly ruleId?: number; readonly issues?: readonly ZodIssue[] };
    SMART_SORT_RULE_INVALID_PATTERN: { readonly ruleId?: number };
    SMART_SORT_RULE_NOT_FOUND: { readonly ruleId?: number };
    SMART_SORT_RULE_CONFLICT: { readonly ruleId?: number };
    SMART_SORT_RULE_BUILTIN_PROTECTED: { readonly ruleId?: number };
    SECRET_INVALID_REF: { readonly ref: string };
    SECRET_WRITE_FAILED: { readonly ref: string; readonly cause?: unknown };
    KKV_NOT_FOUND: { readonly module: string; readonly key: string };
    PREFERENCES_INVALID_VALUE: { readonly key: string; readonly expectedType: string; readonly actualValue: string };
    // 125 DB_BACKUP：provider 三表快照校验（row_index 定位脏数据行，table 保留旧错误对象的表名）。
    DB_BACKUP_PROVIDER_ROW_ID_MISSING: { readonly row_index: number; readonly table?: string };
    DB_BACKUP_PROVIDER_ROW_PROTOCOL_INVALID: { readonly row_index: number; readonly protocol: string; readonly table?: string };
    DB_BACKUP_PROVIDER_ROW_BASE_URL_EMPTY: { readonly row_index: number; readonly id: string; readonly table?: string };
    DB_BACKUP_PROVIDER_ROW_DISPLAY_NAME_EMPTY: { readonly row_index: number; readonly id: string; readonly table?: string };
    DB_BACKUP_PROVIDER_ROW_IS_BUILTIN_NOT_NUMBER: { readonly row_index: number; readonly id: string; readonly table?: string };
    DB_BACKUP_PROVIDER_ROW_TIMESTAMP_INVALID: { readonly row_index: number; readonly id: string; readonly table?: string };
    DB_BACKUP_SAVED_MODEL_ROW_PROVIDER_ID_EMPTY: { readonly row_index: number; readonly table?: string };
    DB_BACKUP_SAVED_MODEL_ROW_VENDOR_MODEL_ID_EMPTY: { readonly row_index: number; readonly provider_id: string; readonly table?: string };
    DB_BACKUP_SAVED_MODEL_ROW_SETTINGS_JSON_MISSING: { readonly row_index: number; readonly provider_id: string; readonly table?: string };
    DB_BACKUP_DANGLING_SAVED_MODEL: { readonly row_index: number; readonly provider_id: string; readonly table?: string };
    DB_BACKUP_SECRET_ROW_REF_MISSING: { readonly row_index: number; readonly table?: string };
    DB_BACKUP_SECRET_ROW_CIPHERTEXT_MISSING: { readonly row_index: number; readonly ref: string; readonly table?: string };
    DB_BACKUP_SECRET_ROW_ALGO_EMPTY: { readonly row_index: number; readonly ref: string; readonly table?: string };
}

/** 构造参数形态：已登记 key 用表内字段，未登记 key 不收参数；`detail`/`descriptor` 全局可选。 */
export type ErrorParams<K extends ErrorKey> = (K extends keyof ErrorParamsMap ? ErrorParamsMap[K] : Record<never, never>) & {
    readonly detail?: string;
    /** descriptor 通道：需要走 CoreMessageDescriptor 的 key 用这个成员 */
    readonly descriptor?: CoreMessageDescriptor;
};

/**
 * 统一错误类；各域错误随迁移逐步收敛到它。
 *
 * message 取值顺序 `params.detail → desc`：descriptor 命中时 `Error.message`
 * 仍取英文 desc（既有 wire 语义，desc 本就是给日志/跨进程的稳定串），
 * `messageKey`/`messageParams` 才是 i18n 通道。`params.cause` 双写：既进
 * `Error.cause` 又随 details 透出，两条消费路径都不破。
 */
export class AppError<K extends ErrorKey = ErrorKey> extends Error {
    readonly key: K;
    readonly code: ErrorNumber;
    readonly desc: string;
    readonly messageKey?: CoreMessageKey;
    readonly messageParams?: MessageParams;
    readonly details?: Record<string, unknown>;

    constructor(key: K, params?: ErrorParams<K>, options?: ErrorOptions) {
        const def: ErrorCodeDef = ErrorCodes[key];
        const descriptor = AppErrorOps.firstDescriptorOf(params);
        super(params?.detail ?? def.desc, { cause: (params as { cause?: unknown } | undefined)?.cause ?? options?.cause });
        this.name = key;
        this.key = key;
        this.code = ErrorCodes[key].code;
        this.desc = def.desc;
        this.messageKey = descriptor?.key ?? def.messageKey;
        // descriptor 命中时 messageParams 只取 descriptor.params（为空即 undefined，与旧 VfsError
        // wire 一致）；不再回退 toSnakeCase(params)——那会把 descriptor 对象自身当参数透传出去。
        if (descriptor != null) {
            this.messageParams = descriptor.params;
        } else if (params == null) {
            this.messageParams = undefined;
        } else {
            this.messageParams = AppErrorOps.toSnakeCase(params as Record<string, unknown>) as MessageParams;
        }
        this.details = params as Record<string, unknown> | undefined;
    }

    /** nm-style: keep-public — 检查器跨类同名误判：与 Ok/Err.toJSON 同名，实际由 JSON.stringify 隐式调用。 */
    toJSON(): AppErrorWire {
        return {
            key: this.key,
            code: this.code,
            desc: this.desc,
            message: this.message,
            ...(this.messageKey == null ? {} : { messageKey: this.messageKey, messageParams: AppErrorOps.normalizeWire(this.messageParams) as MessageParams }),
            details: AppErrorOps.normalizeWire(this.details) as Record<string, unknown> | undefined,
        };
    }
}

/**
 * AppError 周边操作族（与类 {@link AppError} 撞名，故缀 Ops 区分）。
 */
export const AppErrorOps = {
    /**
     * 任意抛出值转 AppError：已经是 AppError 的原样返回；其余包成 INFRA_UNEXPECTED_ERROR，
     * detail 取 Error 的 message（非 Error 取 String），原值挂在 cause 上。
     */
    fromUnknown(error: unknown): AppError {
        if (error instanceof AppError) {
            return error;
        }
        return new AppError("INFRA_UNEXPECTED_ERROR", { detail: error instanceof Error ? error.message : String(error) }, { cause: error });
    },
    /**
   * 取 params 里的 descriptor（spec §2.3 契约）：先读 `params.descriptor`（key 命中
   * keyRule；params 里的 `key` 字符串字段不会误判）；无则返回第一个 descriptor
   * 形状的顶层成员值；再无则 undefined。
   */
    firstDescriptorOf(params: unknown): CoreMessageDescriptor | undefined {
        if (typeof params !== "object" || params == null) {
            return undefined;
        }
        const direct = (params as { descriptor?: unknown }).descriptor;
        if (typeof direct === "object" && direct != null && typeof (direct as { key?: unknown }).key === "string" && CORE_MESSAGE_KEY_PATTERN.test((direct as { key: string }).key)) {
            return direct as CoreMessageDescriptor;
        }
        for (const value of Object.values(params as Record<string, unknown>)) {
            if (typeof value === "object" && value != null && "key" in value && typeof (value as { key?: unknown }).key === "string") {
                return value as CoreMessageDescriptor;
            }
        }
        return undefined;
    },

    /** 顶层成员名 camelCase → snake_case（浅转换；catalog 模板占位是 snake_case）。 */
    toSnakeCase(params: Record<string, unknown>): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(params)) {
            out[name.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`)] = value;
        }
        return out;
    },

    /**
     * 线上形态归一：非 AppError 的 Error 摊成 `{ name, message }`（JSON.stringify 直接
     * 序列化 Error 只剩 `{}`），普通对象与数组里的同类值逐层展开；AppError 原样留给它
     * 自己的 toJSON。
     */
    normalizeWire(value: unknown): unknown {
        if (value instanceof Error) {
            return value instanceof AppError ? value : { name: value.name, message: value.message };
        }
        if (Array.isArray(value)) {
            return value.map((item) => AppErrorOps.normalizeWire(item));
        }
        if (typeof value !== "object" || value === null) {
            return value;
        }
        const proto = Object.getPrototypeOf(value);
        if (proto === Object.prototype || proto === null) {
            const out: Record<string, unknown> = {};
            for (const [key, item] of Object.entries(value)) {
                out[key] = AppErrorOps.normalizeWire(item);
            }
            return out;
        }
        return value;
    },

    /** `instanceof` 收窄；给了 key 时再校一次业务码，并把 key 收窄到该字面量。 */
    is<K extends ErrorKey = ErrorKey>(error: unknown, key?: K): error is AppError<K> {
        return error instanceof AppError && (key === undefined || error.key === key);
    },
} as const;
