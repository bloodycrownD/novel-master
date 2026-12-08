import assert from "node:assert/strict";
import {  existsSync, readFileSync, readdirSync  } from "node:fs";
import {  join  } from "node:path";
import {  describe, it  } from "node:test";

/** 已知 config-forms 泄漏；收敛后从此清单移除。 */
const KNOWN_LEAKS = new Set<string>();

const PUBLIC_DIR = join(import.meta.dirname, "../../src/api");
const SRC_DIR = join(import.meta.dirname, "../../src");

/** 递归收集 dir 下全部 .ts 文件（layer-exports 后出口分布在 service/model/factory/driver/common 层目录）。 */
function walkTs(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTs(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

describe("public/* 架构守卫", () => {
    it("除 KNOWN_LEAKS 外不得 import config-forms", () => {
        for (const file of walkTs(PUBLIC_DIR)) {
            const src = readFileSync(file, "utf8");
            const importsConfigForms = /from\s+["'].*config-forms/.test(src);
      if (importsConfigForms && !KNOWN_LEAKS.has(file)) {
        assert.fail(`${file} 不得依赖 config-forms`);
      }
    }
  });

  it("src/config-forms 目录不存在（已迁出 core，防复活）", () => {
    assert.equal(existsSync(join(SRC_DIR, "config-forms")), false);
  });
});
