/**
 * SQLite `sksp_secrets` 编排抽象基类（`@novel-master/core/driver/driver-kit/sksp`）：
 * 四个密钥库小包共用的实现底座，不是对外接口，核心包自己不用。
 *
 * 模板方法模式：base 负责校验 ref、跑 SELECT/INSERT/DELETE（SQL 文本见
 * resources/sql/sksp.mapper.xml 的 sksp 语句），加密/解密通过
 * {@link SkspCryptoStrategy} 委托给子类。
 *
 * 三端 `has`/`delete` 逐字相同；`get` 前半段（SELECT + algo 校验）也相同，
 * 密文/iv 的解码与 null 检查全部下放 strategy；`set` 后半段
 * （INSERT ... ON CONFLICT）相同，前半段先调 strategy 拿密文。
 *
 * 来源注（driver-system spec A.2/A.5）：自 internal/domain/repository/sksp/
 * base-sqlite-secret-store.ts 逐字搬入；端口 TdbcConnection 自 @/api/driver/tdbc.js、
 * SecretStore / SkspCryptoStrategy / SkspError 自 @/api/driver/sksp.js 引；
 * SkspRefAssert 仍住 internal/domain/model/sksp/sksp-error.ts。
 *
 * @module api/driver/driver-kit/sksp
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "../../../internal/infra/tdbc/logic/template-helper.js";
import { SqlTemplateParser } from "../../../internal/infra/sql-template/index.js";
import { SkspSql } from "@/internal/generated/sql/sksp/sksp.mapper.generated.js";
import { SkspError, type SecretStore, type SkspCryptoStrategy } from "@/api/driver/sksp.js";
import { SkspRefAssert } from "@/internal/domain/model/sksp/sksp-error.js";

/**
 * 三端 SQLite secret store 的公共骨架。
 * 子类只要传一个 {@link SkspCryptoStrategy} 进来，就拿到了完整的 SecretStore。
 */
export abstract class BaseSqliteSecretStore implements SecretStore {
    private readonly parser = new SqlTemplateParser();

    constructor(protected readonly conn: TdbcConnection, protected readonly strategy: SkspCryptoStrategy) {}

    async get(ref: string): Promise<string | null> {
        SkspRefAssert.validRef(ref);
        const rows = await TdbcTemplate.query(this.conn, this.parser, SkspSql.get, { ref });
        if (rows.length === 0) {
            return null;
        }
        const row = rows[0]!;
        if (String(row.algo) !== this.strategy.algo) {
            // nm-throw: keep — SKSP 的 SkspCryptoStrategy / SecretStore 端口是 Promise reject 契约（sksp-strategy.ts、secret-store.ts 签名都不是 Result），兄弟实现同口径；最终由桌面 provider IPC handler 的 catch 收口
            throw new SkspError("DECRYPT_FAILED", `Unsupported algo for ${ref}. Re-run: nm provider edit --apiKey`, { ref });
        }
        return this.strategy.decrypt(ref, row);
    }

    async has(ref: string): Promise<boolean> {
        SkspRefAssert.validRef(ref);
        const rows = await TdbcTemplate.query(this.conn, this.parser, SkspSql.has, { ref });
        return rows.length > 0;
    }

    async set(ref: string, plain: string): Promise<void> {
        SkspRefAssert.validRef(ref);
        // strategy 返回的 iv 允许为 null（Windows DPAPI），模板 `#{iv}` 原样绑定。
        const { ciphertext, iv } = await this.strategy.encrypt(ref, plain);
        const now = Date.now();
        await TdbcTemplate.execute(this.conn, this.parser, SkspSql.set, { ref, ciphertext, iv, algo: this.strategy.algo, updatedAtMs: now });
    }

    async delete(ref: string): Promise<boolean> {
        SkspRefAssert.validRef(ref);
        const result = await TdbcTemplate.execute(this.conn, this.parser, SkspSql.delete, { ref });
        return result.changes > 0;
    }
}
