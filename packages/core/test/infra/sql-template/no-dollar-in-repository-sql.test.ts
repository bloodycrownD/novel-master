/**
 * S10 (spec §测试策略): repository / sqlite sources must not use MyBatis `${…}`
 * string interpolation in SQL templates. Only `#{…}` bound placeholders are allowed.
 *
 * 收集面（spec 变更点 7 / Step 2）：domain/repo 下全部 .ts（契约与实现都查），
 * 迁移过渡期同时认旧的 repositories 目录（`/repositories/` 字面匹配）；不认文件名前缀。夹具用例证明守卫有牙（T-L7）。
 */

import assert from "node:assert/strict";
import {  readdirSync, readFileSync, statSync  } from "node:fs";
import {  join, relative  } from "node:path";
import {  describe, it  } from "node:test";

const SRC_ROOT = join(import.meta.dirname, "../../../src");

/** Escaped MyBatis `${path}` embedded in a JS template literal. */
const ESCAPED_MYBATIS_DOLLAR = /\\\$\{/;

function walkTsFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            walkTsFiles(full, out);
            continue;
        }
        if (entry.endsWith(".ts")) {
            out.push(full);
        }
    }
    return out;
}

function collectTargetFiles(): string[] {
    const domainRoot = join(SRC_ROOT, "domain");
    // 新收集面：domain/repo 下全部 .ts（契约 port 与实现都查，不认文件名前缀）。
    // 旧分支 /repositories/ 认 smart-sort-rule 等未迁功能，迁移完成后删。
    const legacyRepoFiles = walkTsFiles(domainRoot).filter((f) =>
        f.replace(/\\/g, "/").includes("/repositories/"),
    );
    const newRepoFiles = statSync(join(domainRoot, "repo"), { throwIfNoEntry: false }) ? walkTsFiles(join(domainRoot, "repo")) : [];
    return [...new Set([...newRepoFiles, ...legacyRepoFiles])];
}

function extractTemplateLiterals(src: string): string[] {
    const literals: string[] = [];
    let i = 0;
    while (i < src.length) {
        if (src[i] !== "`") {
            i++;
            continue;
        }
        i++;
        const start = i;
        while (i < src.length) {
            if (src[i] === "\\") {
                i += 2;
                continue;
            }
            if (src[i] === "`") {
                literals.push(src.slice(start, i));
                i++;
                break;
            }
            i++;
        }
    }
    return literals;
}

/**
 * Strips JS `${expr}` interpolations, preserving escaped `\$` sequences.
 */
function stripJsInterpolations(body: string): string {
    let result = "";
    let i = 0;
    while (i < body.length) {
        if (body[i] === "\\") {
            result += body.slice(i, i + 2);
            i += 2;
            continue;
        }
        if (body.startsWith("${", i)) {
            let depth = 1;
            i += 2;
            while (i < body.length && depth > 0) {
                const ch = body[i];
                if (ch === "\\") {
                    i += 2;
                    continue;
                }
                if (ch === "`") {
                    i++;
                    while (i < body.length) {
                        if (body[i] === "\\") {
                            i += 2;
                            continue;
                        }
                        if (body[i] === "`") {
                            i++;
                            break;
                        }
                        if (body.startsWith("${", i)) {
                            depth++;
                            i += 2;
                            continue;
                        }
                        i++;
                    }
                    continue;
                }
                if (ch === "{") depth++;
                else if (ch === "}") depth--;
                i++;
            }
            continue;
        }
        result += body[i];
        i++;
    }
    return result;
}

function findViolations(src: string, relPath: string): string[] {
    const violations: string[] = [];

    for (const literal of extractTemplateLiterals(src)) {
        if (!/#{/.test(literal)) {
            continue;
        }
        if (ESCAPED_MYBATIS_DOLLAR.test(literal)) {
            violations.push(`${relPath}: MyBatis \\$\\{…} in SQL template literal`);
        }
        const staticSql = stripJsInterpolations(literal);
        if (/\$\{/.test(staticSql)) {
            violations.push(
                `${relPath}: literal \${…} in SQL template after JS interpolation stripped`,
            );
        }
    }

    const quotedRe = /(['"])(?:(?!\1)[^\\]|\\.)*\1/g;
  let match: RegExpExecArray | null;
  while ((match = quotedRe.exec(src)) !== null) {
    const quoted = match[0];
    if (/#{/.test(quoted) && /\$\{/.test(quoted)) {
      violations.push(`${relPath}: quoted SQL string contains both #{} and \${}`);
    }
  }

  return violations;
}

describe("repository SQL template guard", () => {
  it("forbids MyBatis ${…} string interpolation (only #{…} bindings)", () => {
    const violations: string[] = [];
    for (const file of collectTargetFiles()) {
      const relPath = relative(SRC_ROOT, file).replace(/\\/g, "/");
      violations.push(...findViolations(readFileSync(file, "utf8"), relPath));
    }
    assert.equal(
      violations.length,
      0,
      violations.length > 0 ? violations.join("\n") : undefined,
    );
  });

  it("新 repo 目录下全部 .ts（契约与实现）都被纳入扫描（T-L7）", () => {
    const targets = new Set(collectTargetFiles());
    const repoDirFiles = walkTsFiles(join(SRC_ROOT, "domain", "repo"));
    assert.ok(repoDirFiles.length > 0, "domain/repo 目录为空，收集面无从验证");
    for (const file of repoDirFiles) {
      assert.ok(targets.has(file), `repo 文件未被纳入扫描：${relative(SRC_ROOT, file)}`);
    }
    for (const probe of ["domain/repo/vfs/vfs-entry.port.ts", "domain/repo/vfs/sqlite-vfs-entry.repository.ts", "domain/repo/smart-sort-rule/sqlite-smart-sort-rule.repository.ts"]) {
      assert.ok(targets.has(join(SRC_ROOT, ...probe.split("/"))), `契约/实现样例未被纳入扫描：${probe}`);
    }
  });

  it("夹具：仓储 SQL 使用 MyBatis ${…} 的文件会被报出（守卫有牙，T-L7）", () => {
    const bad = "const sql = `select * from t where a = \\${orderBy} and b = #{name}`;";
    const good = "const sql = `select * from t where a = #{a} and b = #{b}`;";
    assert.deepEqual(findViolations(bad, "fixture/repo/bad.ts"), [
      "fixture/repo/bad.ts: MyBatis \\$\\{…} in SQL template literal",
      "fixture/repo/bad.ts: literal ${…} in SQL template after JS interpolation stripped",
    ]);
    assert.deepEqual(findViolations(good, "fixture/repo/good.ts"), []);
  });
});
