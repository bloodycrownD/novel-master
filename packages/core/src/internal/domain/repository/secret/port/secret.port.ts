import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SecretRecord } from "@/internal/domain/model/secret/secret-record.js";

/** `secret` 表的读写：只认「名字对应一段密文」，不做加密和解密。 */
export interface SecretPort {
    /** 按一批名字取密文行；名字不存在的不在结果里。 */
    queryByRefs(refs: readonly string[]): Promise<Result<SecretRecord[], AppError>>;

    /** 写一条；同名已存在就整体覆盖。 */
    insert(record: SecretRecord): Promise<Result<void, AppError>>;

    /** 按一批名字删；返回删掉的行数。 */
    deleteByRefs(refs: readonly string[]): Promise<Result<number, AppError>>;
}
