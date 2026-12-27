/**
 * T-FC1 守卫：session kkv 域名的归属扫描。
 *
 * `file_cache` / `composer` / `stream_metrics` 三个域的名字只允许出现在各自的
 * 仓储文件里（域名是「数据存在哪」的细节，仓储是唯一主人）；退役域
 * `user_vfs_pending` 只允许活在迁移 SQL 里。除仓储外不许再出现针对某个具体域的
 * sessionKkv 直读直写——调用方要走对应的域仓储（FileCacheRepository /
 * ComposerDraftRepository / StreamMetricsRepository）。
 *
 * 扫描前剥注释（等长空格替换保行号），doc 里提到域名不算触点。
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const SRC_ROOT = join(import.meta.dirname, "..", "..", "src");

/** 域名 → 允许出现该字面量的文件（src 相对路径，/ 分隔）。 */
const DOMAIN_OWNERS: Readonly<Record<string, readonly string[]>> = {
    file_cache: [
        "internal/domain/repository/session-kkv/impl/file-cache.repository.ts",
        // 旧表批量路径仍按域分流；file_cache 是它认识的唯一特判域（私有常量）
        "internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.ts",
    ],
    composer: [
        "internal/domain/repository/chat/impl/composer-draft.repository.ts",
        // composer-draft-unify-v1 迁移把旧列草稿写进 composer 域（与仓储同值常量）
        "internal/bootstrap/schema-migrations/composer-draft-unify-v1.ts",
    ],
    stream_metrics: [
        "internal/domain/repository/session-run-state/impl/stream-metrics.repository.ts",
        // label.* 词表的第二段域名词表，与 kkv 域无关的同名词面量
        "api/common/i18n/keys.ts",
    ],
    user_vfs_pending: [
        // 退役域只剩迁移清理 SQL 这一处合法触点
        "internal/generated/migration/composer_draft_unify_v1.mapper.generated.ts",
    ],
};

/** 递归收集 src 下全部 .ts 文件（src 相对路径，/ 分隔）。 */
function collectFiles(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            collectFiles(full, out);
        } else if (name.endsWith(".ts")) {
            out.push(full.replaceAll("\\", "/").slice(SRC_ROOT.length + 1));
        }
    }
    return out;
}

/** 剥掉块注释与行注释（等长空格替换保行号），字符串字面量里的 // 不当注释。 */
function stripComments(code: string): string {
    let out = "";
    let i = 0;
    while (i < code.length) {
        const ch = code[i]!;
        const next = code[i + 1];
        if (ch === "/" && next === "*") {
            const end = code.indexOf("*/", i + 2);
            const stop = end === -1 ? code.length : end + 2;
            out += code.slice(i, stop).replace(/[^\n]/g, " ");
            i = stop;
            continue;
        }
        if (ch === "/" && next === "/") {
            const end = code.indexOf("\n", i);
            const stop = end === -1 ? code.length : end;
            out += code.slice(i, stop).replace(/[^\n]/g, " ");
            i = stop;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
            let j = i + 1;
            while (j < code.length && code[j] !== ch) {
                if (code[j] === "\\") {
                    j += 1;
                }
                j += 1;
            }
            out += code.slice(i, Math.min(j + 1, code.length));
            i = j + 1;
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}

describe("session kkv 域名归属（T-FC1 守卫）", () => {
    it("三个域的字面量只出现在各自仓储（+迁移/词表白名单）；user_vfs_pending 只活在迁移里", () => {
        const violations: string[] = [];
        for (const rel of collectFiles(SRC_ROOT)) {
            const stripped = stripComments(readFileSync(join(SRC_ROOT, rel), "utf-8"));
            for (const [domain, owners] of Object.entries(DOMAIN_OWNERS)) {
                if (!stripped.includes(`"${domain}"`) && !stripped.includes(`'${domain}'`)) {
                    continue;
                }
                if (!owners.includes(rel)) {
                    violations.push(`${rel} 含域名 "${domain}"（主人：${owners.join(" / ")}）`);
                }
            }
        }
        assert.deepEqual(violations, [], "域名触点越界：\n" + violations.join("\n"));
    });

    it("白名单不过期：每个登记的主人文件真的还含有它的域名", () => {
        for (const [domain, owners] of Object.entries(DOMAIN_OWNERS)) {
            for (const rel of owners) {
                const stripped = stripComments(readFileSync(join(SRC_ROOT, rel), "utf-8"));
                assert.ok(
                    stripped.includes(`"${domain}"`) || stripped.includes(`'${domain}'`),
                    `白名单过期：${rel} 已不含域名 "${domain}"，请把该文件从 DOMAIN_OWNERS[${domain}] 里移除`,
                );
            }
        }
    });
});
