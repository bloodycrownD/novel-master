import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";

/** llm_provider 行的更新内容：调用方读出整行、改完后的全部可改列。 */
export class ProviderChanges {
    readonly protocol: LlmProtocolKind;
    readonly baseUrl: string;
    readonly displayName: string;
    /** 为 null 时清空列。 */
    readonly secretRef: string | null;
    readonly headers: Readonly<Record<string, string>>;
    readonly bodyParams: Readonly<Record<string, unknown>>;
    readonly updatedAtMs: number;

    constructor(protocol: LlmProtocolKind, baseUrl: string, displayName: string, secretRef: string | null, headers: Readonly<Record<string, string>>, bodyParams: Readonly<Record<string, unknown>>, updatedAtMs: number) {
        this.protocol = protocol;
        this.baseUrl = baseUrl;
        this.displayName = displayName;
        this.secretRef = secretRef;
        this.headers = headers;
        this.bodyParams = bodyParams;
        this.updatedAtMs = updatedAtMs;
    }
}

/** `llm_provider` 表的读写。 */
export interface ProviderPort {
    /** 读出全表，按 id 排序。 */
    queryAll(): Promise<Result<LlmProvider[], AppError>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<LlmProvider | null, AppError>>;

    insert(provider: LlmProvider): Promise<Result<void, AppError>>;

    /** 按 id 更新全部可改列；返回是否改到行。 */
    updateById(id: string, changes: ProviderChanges): Promise<Result<boolean, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;

    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回（列交集过滤后批量插入）。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}
