/**
 * 管理器不碰连接守卫（对象装配方案 docs/Iterations/object-wiring/spec.md §红线 / §守卫，
 * 负责人中途追加拍板⑨，2026-12-12）。
 *
 * internal/domain/manager 的生产代码里三种写法命中即红：
 * ① `.transaction(` ——开事务一律经内部行 repos（`Transactional.execute(async tx => { tx.get(某仓储类) })`），
 *    管理器不许再直接拿连接开事务（executeForResult 已随事务写法定稿废除，形态归
 *    manager-transaction-form.test.ts 管）；
 * ② `new 某某仓储(` ——仓储类（internal/domain/repository 树里全部 `export class` 类名）不许在管理器里
 *    现造：事务内用回调给的 `tx.get(某仓储类)`，事务外用 `this.repos.get(某仓储类)`
 *    （事务回调里用 this.repos.get 会死锁，只许用回调给的 tx）；
 * ③ `CoreContainer.get("conn")` ——连接是条目行，管理器一律不取。
 * 仓储类自己内部开事务、启动装配件、infra 不在此列（都不在本守卫的扫描树内）。
 *
 * 无账本：命中即红。事务入口迁移六片与守卫并行改造中，存量违规由收口修复者清偿
 * （事务外的直连 SQL 逐字挪成仓储方法）。
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明三种写法各能被抓到、
 * 合法形态（repos.execute + tx.get、取其他行名、new 非仓储类、注释里提到 .transaction(）放行。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

interface Violation {
    rel: string;
    line: number;
    pattern: string;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTsFiles(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

function relPosix(rootDir: string, file: string): string {
    return relative(rootDir, file).replace(/\\/g, "/");
}

/** 剥块注释与行注释（等长空格替换保行号）：注释里提到违规写法不算（factory-returns-interface 同款）。 */
function stripComments(src: string): string {
    const out: string[] = [];
    let i = 0;
    while (i < src.length) {
        const two = src.slice(i, i + 2);
        if (two === "/*") {
            const end = src.indexOf("*/", i + 2);
            const stop = end === -1 ? src.length : end + 2;
            // 非换行字符替换成空格、换行保留——剥注释不挪行号
            out.push(src.slice(i, stop).replace(/[^\n]/g, " "));
            i = stop;
        } else if (two === "//") {
            const end = src.indexOf("\n", i);
            const stop = end === -1 ? src.length : end;
            out.push(" ".repeat(stop - i));
            i = stop;
        } else {
            out.push(src[i]);
            i += 1;
        }
    }
    return out.join("");
}

/** 仓储类名全集：internal/domain/repository 树里全部 `export (default|abstract)? class X`（不按命名猜，以树为准）。 */
function collectRepoClassNames(rootDir: string): string[] {
    const names = new Set<string>();
    for (const file of walkTsFiles(join(rootDir, "internal/domain/repository"))) {
        const re = /export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(readFileSync(file, "utf8"))) !== null) names.add(m[1]);
    }
    return [...names].sort();
}

/** 收集器：manager 树逐行（剥注释后）比三种写法；仓储现造按 repo 树的类名集合判。 */
function collectConnectionViolations(rootDir: string): { violations: Violation[] } {
    const violations: Violation[] = [];
    const repoNames = collectRepoClassNames(rootDir);
    const repoNewRe = repoNames.length > 0 ? new RegExp(`\\bnew\\s+(${repoNames.join("|")})\\s*[<(]`) : null;
    for (const file of walkTsFiles(join(rootDir, "internal/domain/manager"))) {
        const rel = relPosix(rootDir, file);
        const lines = stripComments(readFileSync(file, "utf8")).split("\n");
        for (const [index, line] of lines.entries()) {
            const no = index + 1;
            if (line.includes(".transaction(")) violations.push({ rel, line: no, pattern: ".transaction(" });
            const newRepo = repoNewRe?.exec(line);
            if (newRepo != null) violations.push({ rel, line: no, pattern: `new ${newRepo[1]}(` });
            if (/CoreContainer\.get\(\s*["']conn["']\s*\)/.test(line)) violations.push({ rel, line: no, pattern: "CoreContainer.get(\"conn\")" });
        }
    }
    return { violations };
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-manager-connection-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

describe("管理器不碰连接守卫（事务入口统一经内部行 repos）", () => {
    it("manager 树零直连（.transaction( / new 仓储( / CoreContainer.get(\"conn\") 命中即红）", () => {
        const { violations } = collectConnectionViolations(SRC_ROOT);
        const report = violations.map((v) => `${v.rel}:${v.line} ${v.pattern}`).join("\n");
        assert.equal(
            violations.length,
            0,
            `internal/domain/manager 出现直连/现造仓储/取连接：\n${report}\n` +
                "——拍板⑨ + 事务写法定稿：开事务一律 Transactional.execute(async tx => { tx.get(某仓储类) })（executeForResult 已废除，回调不许 throw，成败中断写成返回 Outcome——事务写法归 manager-transaction-form.test.ts 管）；事务外取仓储用 this.repos.get(某仓储类)；事务回调里只许用回调给的 tx（this.repos.get 会死锁）；事务外的直连 SQL 逐字挪成仓储方法",
        );
    });

    it("守卫有牙（夹具）：三种写法各被抓到，repos.execute + tx.get、取其他行名、new 非仓储类与注释提及放行", () => {
        const root = fixtureRoot({
            // 仓储树：类名被收集器发现（不靠命名约定）
            "internal/domain/repository/x/impl/thing.repository.ts": "export class ThingRepository { get(): number { return 1; } }\n",
            "internal/domain/manager/g/g.manager.ts": [
                "/* 迁移注释：这里曾经 .transaction( 直连，不许再出现 */",
                "export class GManager {",
                "    open(): void {",
                "        const c = CoreContainer.get(\"conn\");",
                "        this.conn.transaction(tx => { void tx; });",
                "        const repo = new ThingRepository(c);",
                "    }",
                "}",
            ].join("\n"),
            // 合法形态：repos.execute + 回调 tx.get、取其他行名、new 非仓储类
            "internal/domain/manager/h/h.manager.ts": [
                "import type { ThingRepository } from \"../../repo/x/impl/thing.repository.js\";",
                "export class HManager {",
                "    private get repos() { return CoreContainer.get(\"repos\"); }",
                "    run(): void {",
                "        Transactional.execute(async tx => { const repo = tx.get(ThingRepository); void repo; });",
                "        const store = new Set<string>();",
                "        void store;",
                "    }",
                "}",
            ].join("\n"),
        });
        try {
            const { violations } = collectConnectionViolations(root);
            assert.deepEqual(
                violations.map((v) => `${v.rel}:${v.line} ${v.pattern}`).sort(),
                [
                    "internal/domain/manager/g/g.manager.ts:4 CoreContainer.get(\"conn\")",
                    "internal/domain/manager/g/g.manager.ts:5 .transaction(",
                    "internal/domain/manager/g/g.manager.ts:6 new ThingRepository(",
                ],
                "三种写法各能被抓出（g.manager.ts），合法形态与注释提及不误报（h.manager.ts 零命中）；仓储类名从 repo 树发现",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
