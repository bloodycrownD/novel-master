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
import { SkspPlatform, type PlatformSkspName } from "../../component/sksp/platform.js";
import type { AppError } from "../../../../api/common/errors/app-error.js";
import type { Result } from "../../../../api/common/errors/either.js";

/** Env-backed store: get/has only (no set/delete). */
// nm-style: keep-public — @novel-master/core/sksp 子入口再导出的公共类型契约（无生产直引）
export interface EnvSecretStoreLike {
    get(ref: string): Promise<string | null>;
    has(ref: string): Promise<boolean>;
}

/** 从 NOVEL_MASTER_PROVIDER_*_API_KEY 环境变量读取 provider API 密钥。 */
class EnvSecretStore {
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

export const SkspFactory = {
    /**
   * Combines env (read-only override) with a DB-backed store.
   * Read order: env hit →?DB; writes go to DB only.
   */
    createCompositeSecretStore(options: { db: SecretStore; env?: EnvSecretStoreLike }): SecretStore {
        const { db, env } = options;

        return {
            async get(ref: string): Promise<string | null> {
                if (env) {
                    const fromEnv = await env.get(ref);
                    // env 未命中：null（含空串/空白，见 EnvSecretStore）
                    if (fromEnv !== null) {
                        return fromEnv;
                    }
                }
                return db.get(ref);
            },

            async has(ref: string): Promise<boolean> {
                if (env && (await env.has(ref))) {
                    return true;
                }
                return db.has(ref);
            },

            async set(ref: string, plain: string): Promise<void> {
                await db.set(ref, plain);
            },

            async delete(ref: string): Promise<boolean> {
                return db.delete(ref);
            },
        };
    },

    /** 创建 env 只读 store 实例（CLI / Desktop 经 sksp barrel 消费）。 */
    createEnvSecretStore(): EnvSecretStoreLike {
        return new EnvSecretStore();
    },

    /**
   * 解析平台字符串 → SKSP driver 名称（desktop 启动装配用）。platform 由调用方
   * 显式注入：RN 下 `process.platform` 没有 shim（见 apps/mobile/src/polyfills.ts），
   * core 端不做隐式读取。
   */
    // nm-style: keep-public — SkspPlatform 已收出 driver 出口（平台注册归位本装配面），
    // 本方法是 apps 的唯一解析通道；内联会把 SkspPlatform 重新暴露给应用。
    resolvePlatformDriverName(platform: string): Result<PlatformSkspName, AppError> {
        return SkspPlatform.resolveName(platform);
    },

    /**
   * 解析平台名并按名注册对应 SKSP 驱动（desktop 启动装配入口）。平台注册动作
   * 由各端注入（native 驱动包是 app 依赖，core 不反向依赖）；解析失败沿
   * Result.err 通道原样返回，不触任何注册回调。
   */
    // nm-style: keep-public — 唯一调用方（desktop 装配）不能 own 本逻辑：SkspPlatform
    // 已收出 driver 出口，解析+注册的编排归 core 装配面（条目拍板），内联即归位回退。
    registerPlatformDriver(drivers: { macos: () => void; linux: () => void; windows: () => void }, platform: string): Result<PlatformSkspName, AppError> {
        const name = SkspPlatform.resolveName(platform);
        if (!name.ok) return name;
        if (name.value === "macos") {
            drivers.macos();
        } else if (name.value === "linux") {
            drivers.linux();
        } else {
            drivers.windows();
        }
        return name;
    },
} as const;
