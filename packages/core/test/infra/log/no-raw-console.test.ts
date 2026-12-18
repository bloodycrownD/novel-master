import assert from "node:assert/strict";
import {  readdirSync, readFileSync  } from "node:fs";
import path from "node:path";
import {  fileURLToPath  } from "node:url";
import {  describe, it  } from "node:test";

/**
 * C1 守卫：core 的 `src/**` 里不得出现裸 console 调用（test/infra/log，随 common 归位从 infra/log 平移）。
 *
 * 口径与 spec §1.1 一致——**调用形态**正则（带 `\s*\(`），注释里裸写
 * `console.warn` 不算命中。白名单三名成员（路径随 api/internal 重组与 core-common-merge
 * 平移：sink、events 与 abort 件都住 src/api/common/；sink 随对象装配并进 log-factory，
 * logger.ts 不再存在）：
 * - `src/api/common/log/log-factory.ts`：内置 console sink 自身，sink 里再调 logger 会在
 *   失败路径无限递归；
 * - `src/api/common/cancel/abort-scope-factory.ts`（原 create-abort-scope.ts）：spec §二 明确要求的
 *   「memoize 命中不一致时 dev 下打一条 console.warn」——该件已从 internal/domain 平移进
 *   api/common，文件随组件目录改名成 abort-scope-factory.ts，common 层不得依赖 infra/log（分层硬约束），
 *   且该调用有 `isDevEnvironment()` 闸门，不进生产日志链。
 */
const CALL_FORM = /\bconsole\.(log|info|warn|error|debug|trace)\s*\(/;
const SRC_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src");
const ALLOWED = new Set([
    // 内置 console sink 住 log-factory.ts（common 单出口转出 log 符号）。
    "api/common/log/log-factory.ts",
    "api/common/cancel/abort-scope-factory.ts",
    // common/events/simple-event-bus.ts：SimpleEventBus 的 onHandlerError 默认兜底告警（common 不依赖
    // infra/log，需要接 logger 的装配点注入回调覆盖）；与 create-abort-scope 同款分层约束豁免。
    // 随 core-common-merge 归位 src/api/common/events/，文件名 simple-event-bus.ts。
    "api/common/events/simple-event-bus.ts",
]);

function collectTsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const item of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
            out.push(...collectTsFiles(full));
        } else if (item.isFile() && item.name.endsWith(".ts")) {
            out.push(full);
        }
    }
    return out;
}

/** 相对 `src/` 的 posix 路径。 */
function relativeToSrc(full: string): string {
    return path.relative(SRC_ROOT, full).split(path.sep).join("/");
}

describe("C1 no-raw-console 守卫", () => {
    it("src/**/*.ts 的 console 调用点只在白名单三件（sink 在 api/common/log/log-factory.ts）", () => {
        const offenders: string[] = [];
        const scanned: string[] = [];
        for (const file of collectTsFiles(SRC_ROOT)) {
            const rel = relativeToSrc(file);
            scanned.push(rel);
            readFileSync(file, "utf8")
                .split(/\r?\n/)
                .forEach((line, index) => {
                    if (CALL_FORM.test(line) && !ALLOWED.has(rel)) {
                        offenders.push(`${rel}:${index + 1}`);
                    }
                });
        }
        // 扫描面守卫：文件没收集到会静默恒真。
        assert.ok(scanned.length > 100, `扫描面异常：只收到 ${scanned.length} 个文件`);
        assert.ok(scanned.includes("api/common/log/log-factory.ts"), "内置 console sink 应在扫描面内（白名单的 sink 成员）");
        assert.deepEqual(offenders, [], `core 裸 console 调用点（应改走 createLogger）：${offenders.join(", ")}`);
    });
});
