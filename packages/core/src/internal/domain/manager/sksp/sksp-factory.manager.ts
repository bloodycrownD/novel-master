/**
 * SKSP 通用工厂：composite / env secret store（RN 安全，零 node 依赖）。
 *
 * Node 专属的 `SkspNodeFactory`（AES-GCM 策略与钥匙串主密钥，依赖
 * `node:crypto`）在 `@/api/driver/driver-kit/sksp-node.js`，只经
 * `api/driver/driver-kit/sksp-node.ts`（`@novel-master/core/driver/driver-kit/sksp-node`）暴露，禁止进入
 * 本文件与 `api/driver/sksp.ts` 的依赖闭包。
 *
 * @module domain/manager/sksp/sksp-factory.manager
 */

import { CoreInternal } from "@/api/registry/core-internal.js";
import type { SecretStore } from "@/api/driver/sksp.js";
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
 * di 登记表（spec 拍板⑥）：闭包对象补成类，登记为行 `secretStore`；db / env
 * 在类内经取值属性取（skspDb 条目；skspEnv 可选条目——桌面按 NM_SKSP_DISABLE_ENV
 * 开关装、安卓恒不装，未装经引擎容缺读作 undefined，类内分支与原「按有无 env
 * 选用」的行体等价）。方法体与原闭包逐字一致。
 */
export class CompositeSecretStore implements SecretStore {
    private get db() { return CoreInternal.get("skspDb"); }

    private get env() { return CoreInternal.get("skspEnv"); }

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
