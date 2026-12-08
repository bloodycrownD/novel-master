/**
 * URL parsing and connection factory for TDBC.
 *
 * @module infra/tdbc/logic/open
 * @invariant Only `tdbc:sqlite:…` URLs are supported in v1.
 */

import type { TdbcConnection } from "../ports/connection.port.js";
import { TdbcError } from "../errors.js";
import { TdbcRegistry } from "./registry.js";
import type { OpenOptions } from "../types.js";

const TDBC_SCHEME = "tdbc:";

/** Parsed SQLite URL components. */
// nm-style: keep-public — packages/core/src/index.ts 与 @novel-master/core/tdbc 再导出的公共类型契约（无生产直引）
export interface ParsedTdbcUrl {
    readonly filename: string;
}

/**
 * TDBC URL 解析与建连。
 */
export const TdbcOpen = {
    /**
   * Opens a connection using a registered driver.
   *
   * Supported URL forms:
   * - `tdbc:sqlite:./path/to.db`
   * - `tdbc:sqlite:file::memory:`
   *
   * URL 非法是调用方预期的配置失败，作为建连边界这里把 `INVALID_URL` 转成 throw。
   *
   * @param url - TDBC URL (e.g. `tdbc:sqlite:file::memory:`)
   * @param options - Optional filename override, read-only flag, explicit driver name
   */
    async open(url: string, options?: OpenOptions): Promise<TdbcConnection> {
        if (!url.startsWith(TDBC_SCHEME)) {
            // nm-throw: keep — 本项目约定：TdbcOpen.open 是建连边界，URL 非法（配置失败）以 reject 上抛，调用方（TdbcTemplate 与各端建连点）按 await/try-catch 消费；核心包内无 Result 通道可走。
            throw new TdbcError("INVALID_URL", `URL must start with ${TDBC_SCHEME}`);
        }
        const rest = url.slice(TDBC_SCHEME.length);
        const sqliteMatch = /^sqlite:(.+)$/s.exec(rest);
        if (!sqliteMatch) {
            // nm-throw: keep — 本项目约定：同上，建连边界以 reject 上抛 INVALID_URL，调用方按 await/try-catch 消费。
            throw new TdbcError("INVALID_URL", "Expected tdbc:sqlite:<path>");
        }
        let filename = sqliteMatch[1]!;
        if (filename.startsWith("file:")) {
            filename = filename.slice("file:".length);
        }
        if (filename.length === 0) {
            // nm-throw: keep — 本项目约定：同上，建连边界以 reject 上抛 INVALID_URL，调用方按 await/try-catch 消费。
            throw new TdbcError("INVALID_URL", "Missing database path in URL");
        }
        const driver = TdbcRegistry.resolve(options?.driver);
        return driver.open({
            ...options,
            url,
            filename: options?.filename ?? filename,
        });
    },
} as const;
