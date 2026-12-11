/**
 * SKSP 通用工厂：composite / env secret store（RN 安全，零 node 依赖）。
 *
 * Node 专属的 `SkspNodeFactory`（AES-GCM 策略与钥匙串主密钥，依赖
 * `node:crypto`）在 `./sksp-node-factory.manager.js`，只经
 * `api/driver/sksp-node.ts`（`@novel-master/core/sksp-node`）暴露，禁止进入
 * 本文件与 `api/sksp.ts` 的依赖闭包。
 *
 * @module domain/manager/sksp/sksp-factory.manager
 */

import type { SecretStore } from "../../model/sksp/secret-store.js";
import { SkspRefToEnv } from "../../component/sksp/ref-to-env.js";
import { SkspEnvOverride } from "../../component/sksp/env-override.js";
// EnvSecretStoreLike 定义已搬 api/model/sksp（di 登记表：desktop 装 skspEnv 条目
// 需要类型可达），internal 反向引用，仅类型不产生运行时依赖；本模块的旧转出面
// （core-set.port.ts / core-rows.test.ts 经此处具名）由下方 re-export 维持。
import type { EnvSecretStoreLike } from "../../../../api/model/sksp/env-secret-store-like.js";

export type { EnvSecretStoreLike };

/** 从 NOVEL_MASTER_PROVIDER_*_API_KEY 环境变量读取 provider API 密钥。 */
// export — spec 步骤 4 替换表：测试对环境密钥库直构 `new EnvSecretStore()`
// （composite.test.ts 同款），不再经 createEnvSecretStore 壳；仅内部模块面转出，
// 不进任何 package.json 出口。
export class EnvSecretStore {
    async get(ref: string): Promise<string | null> {
        const name = SkspRefToEnv.toEnvVar(ref);
        if (!name) {
            return null;
        }
        // 空串 / 空白 / undefined 一律视为不覆盖 DB（见 SkspEnvOverride.resolve）
        return SkspEnvOverride.resolve(name, process.env);
    }

    async has(ref: string): Promise<boolean> {
        return (await this.get(ref)) !== null;
    }
}

/**
 * Combines env (read-only override) with a DB-backed store.
 * Read order: env hit →?DB; writes go to DB only.
 *
 * di 登记表（spec 拍板⑥）：闭包对象补成类，登记为行 `secretStore`（两端只装
 * skspDb / skspEnv 条目后 `get('secretStore')`）；方法体与原闭包逐字一致。
 */
export class CompositeSecretStore implements SecretStore {
    private readonly db: SecretStore;
    private readonly env?: EnvSecretStoreLike;

    constructor(options: { db: SecretStore; env?: EnvSecretStoreLike }) {
        this.db = options.db;
        this.env = options.env;
    }

    async get(ref: string): Promise<string | null> {
        if (this.env) {
            const fromEnv = await this.env.get(ref);
            // env 未命中：null（含空串/空白，见 EnvSecretStore）
            if (fromEnv !== null) {
                return fromEnv;
            }
        }
        return this.db.get(ref);
    }

    async has(ref: string): Promise<boolean> {
        if (this.env && (await this.env.has(ref))) {
            return true;
        }
        return this.db.has(ref);
    }

    async set(ref: string, plain: string): Promise<void> {
        await this.db.set(ref, plain);
    }

    async delete(ref: string): Promise<boolean> {
        return this.db.delete(ref);
    }
}
