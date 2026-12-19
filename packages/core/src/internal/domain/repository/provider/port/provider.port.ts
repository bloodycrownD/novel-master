import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Row } from "@/api/driver/tdbc.js";
import type { LlmProtocolKind } from "@/api/model/llm/index.js";
import type { LlmProvider } from "@/api/model/provider/provider.js";

/** llm_provider 行的更新内容：只有 updatedAtMs 必给，其余列传了值才写。 */
export class ProviderChanges {
    readonly id: string;
    readonly protocol: LlmProtocolKind | undefined;
    readonly baseUrl: string | undefined;
    readonly displayName: string | undefined;
    readonly headers: Readonly<Record<string, string>> | undefined;
    readonly bodyParams: Readonly<Record<string, unknown>> | undefined;
    readonly updatedAtMs: number;

    constructor(fields: { id: string; protocol?: LlmProtocolKind; baseUrl?: string; displayName?: string; headers?: Readonly<Record<string, string>>; bodyParams?: Readonly<Record<string, unknown>>; updatedAtMs: number }) {
        this.id = fields.id;
        this.protocol = fields.protocol;
        this.baseUrl = fields.baseUrl;
        this.displayName = fields.displayName;
        this.headers = fields.headers;
        this.bodyParams = fields.bodyParams;
        this.updatedAtMs = fields.updatedAtMs;
    }
}

/** `llm_provider` 表的读写。 */
export interface ProviderPort {
    /** 读出全表，按 id 排序。 */
    queryAll(): Promise<Result<LlmProvider[], AppError>>;

    /** 按 id 取一行；不存在返回 null。 */
    queryById(id: string): Promise<Result<LlmProvider | null, AppError>>;

    insert(provider: LlmProvider): Promise<Result<void, AppError>>;

    /** 按 id 只写传了值的列；返回改到的行数。 */
    updateByParams(changes: ProviderChanges): Promise<Result<number, AppError>>;

    /** 按 id 删除一行；返回是否删到行。 */
    deleteById(id: string): Promise<Result<boolean, AppError>>;

    /** 整表读出全量行（备份导出）。 */
    dumpBackupRows(): Promise<Result<Row[], AppError>>;

    /** 清空整表（`alias` 缺省清主库，给了清 ATTACH 副本的 `alias.table`）。 */
    scrubBackupRows(alias?: string): Promise<Result<void, AppError>>;

    /** 快照行写回（列交集过滤后批量插入）。 */
    restoreBackupRows(rows: readonly Row[]): Promise<Result<void, AppError>>;
}
