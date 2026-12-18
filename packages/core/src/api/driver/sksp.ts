/**
 * SKSP（Secret Key Storage Protocol，`@novel-master/core/driver/sksp`）：异步密钥
 * 存储端口、加密策略端口、错误类、驱动入参形状与登记入口。驱动只是「各平台不一样
 * 的能力」：本文件只写端口和登记入口，实现在驱动小包（sksp-android / sksp-linux /
 * sksp-mac / sksp-windows），启动时经 {@link SkspRegistry.register} 注册；数据库与
 * 密钥库照旧在开连接之前登记。
 *
 * **读取优先级：** env 命中 > DB > null（env 未设置、空字符串或仅空白视为未命中）。
 * **写入不对称：** `set`/`delete` 仅作用于 DB；env 为只读覆盖层。
 * **开发陷阱：** 在 DB 中保存 apiKey 后，shell 环境变量仍可覆盖实际请求所用密钥。
 * **Mobile：** 生产运行时 composite 不传 env store。
 * **env 命名：** `NOVEL_MASTER_PROVIDER_<ID>_API_KEY`（env 变量推导见
 *   internal/domain/component/sksp/sksp-env-ref-mapper.ts 的 toEnvVar）。
 * **备份：** `sksp_secrets` 含平台绑定密文；跨用户/设备恢复可能 DECRYPT_FAILED；
 *   完整备份导出可能含密文（产品层策略）。
 * **零 native 依赖**；SQLite 编排底座 BaseSqliteSecretStore 与 Node 平台加密件
 *   （AES-GCM、钥匙串主密钥）不进本出口，住 `@novel-master/core/driver/driver-kit/sksp`
 *   与 `@novel-master/core/driver/driver-kit/sksp-node`（驱动小包共用的实现底座，不是对外
 *   接口）。CLI/Desktop 可选 `NM_SKSP_DISABLE_ENV=1` 关闭 env 层以降低信任面。
 *
 * 来源注（driver-system spec A.1/A.2，逐字搬入、只改 import 来源）：SecretStore 自
 * internal/domain/model/sksp/secret-store.ts、SkspCryptoStrategy 自
 * internal/domain/model/sksp/sksp-strategy.ts、SkspErrorCode/SkspError 自
 * internal/domain/model/sksp/sksp-error.ts（SkspRefAssert 留原处）、SkspDriver/
 * SkspRegistry 自 internal/domain/component/sksp/registry.ts。本文件只引用
 * api/common（createDriverRegistry）与 api/driver 兄弟端口文件（Row 自
 * @/api/driver/tdbc.js）。
 *
 * @module api/driver/sksp
 */

import type { Row } from "@/api/driver/tdbc.js";
import { createDriverRegistry } from "@/internal/infra/driver-registry.js";

// —— 异步密钥存储端口（自 internal/domain/model/sksp/secret-store.ts 逐字搬入）——

/** Secret Key Storage Protocol —async secret store port. */

/** Async key-value secret storage (ciphertext at rest in DB drivers). */
export interface SecretStore {
    get(ref: string): Promise<string | null>;
    set(ref: string, plain: string): Promise<void>;
    delete(ref: string): Promise<boolean>;
    has(ref: string): Promise<boolean>;
}

// —— env 只读密钥库端口（自 api/model/sksp/env-secret-store-like.ts 逐字搬入；
// SecretStore 的 get/has 只读切片，CoreEntries.skspEnv 条目与桌面 sksp-startup
// 装配开关的值形态；读取优先级 env > DB 由复合密钥库行 `secretStore` 承担）——

/** Env-backed store: get/has only (no set/delete). */
export interface EnvSecretStoreLike {
    get(ref: string): Promise<string | null>;
    has(ref: string): Promise<boolean>;
}

// —— 加密策略端口（自 internal/domain/model/sksp/sksp-strategy.ts 逐字搬入；
// Row 自 @/api/driver/tdbc.js 引）——

/**
 * SKSP 加密策略端口：把 SQLite 编排与平台加密实现解耦。
 *
 * 三端密文载荷的运行时形态不一样，所以这里统一用 `unknown`——
 * Android 是 base64 文本（quick-sqlite heap 损伤 workaround），
 * macOS 是 Uint8Array，Windows 是 `{ ciphertext: Uint8Array, iv: null }`。
 * 序列化/反序列化的活儿都交给具体 strategy，base class 不碰。
 */

/**
 * 平台加密策略接口。`algo` 用于和 DB 里的 `sksp_secrets.algo` 列做版本校验；
 * `encrypt`/`decrypt` 把密文与 iv 的具体形态留给子类自行决定。
 */
export interface SkspCryptoStrategy {
    /** 对应 `sksp_secrets.algo` 列，base class 拿来比对存储行。 */
    readonly algo: string;
    /**
   * 加密明文。返回的 `ciphertext`/`iv` 会被原样绑进 INSERT 模板，
   * 因此 iv 允许为 `null`（Windows DPAPI 没有 iv 概念）。
   */
    encrypt(
        ref: string,
        plain: string
    ): Promise<{ ciphertext: unknown; iv: unknown }>;
    /**
   * 解密 `sksp_secrets` 单行。row 的 ciphertext/iv 列类型解码、
   * null 校验都由 strategy 自己负责——base class 不替它兜底，
   * 因为 Windows 根本不读 iv，没法在 base 里统一检查。
   */
    decrypt(ref: string, row: Row): Promise<string>;
}

// —— 错误类（自 internal/domain/model/sksp/sksp-error.ts 逐字搬入；
// SkspRefAssert 仍住 internal/domain/model/sksp/sksp-error.ts）——

/** Discriminant codes for {@link SkspError}. */
export type SkspErrorCode = "NOT_REGISTERED" | "ENCRYPT_FAILED" | "DECRYPT_FAILED" | "DB_ERROR" | "INVALID_REF";

/**
 * Unified error for SKSP driver and composite operations.
 */
export class SkspError extends Error {
    readonly code: SkspErrorCode;
    readonly ref?: string;
    readonly cause?: unknown;

    constructor(code: SkspErrorCode, message: string, options?: { ref?: string; cause?: unknown }) {
        super(message);
        this.name = "SkspError";
        this.code = code;
        this.ref = options?.ref;
        this.cause = options?.cause;
    }
}

// —— 驱动入参与登记入口（自 internal/domain/component/sksp/registry.ts 逐字搬入；
// createDriverRegistry 自 @/internal/infra/driver-registry.js 引）——

// —— SKSP driver registry (mirrors TDBC registry semantics) ——

/** Factory for platform-specific {@link SecretStore} instances. */
// nm-style: keep-public — @novel-master/core/sksp 子入口再导出的公共类型契约（无生产直引）
export interface SkspDriver {
    readonly name: string;
    createStore(connection: unknown): SecretStore;
}

/** SKSP driver registry. */
export const SkspRegistry = createDriverRegistry<SkspDriver>({ label: "SKSP" });
