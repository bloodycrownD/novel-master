/**
 * vfs-path-interface §5.5：桌面静态守卫——`renderer`（界面进程）与 `src/main`
 * （主进程，算「使用方」不算核心层）各一份扫描。
 *
 * 禁用的写法（spec 原文的片段表）：模板字符串 `/projects/${`、`/sessions/${`、
 * `/meta/skills/${`；带引号的字面量 `"/projects/"`、`"/sessions/"`、`"/workplace"`、
 * `"/meta/skills"`；正则字面量 `\/projects\/`、`\/sessions\/`。路径算法与根路径
 * 单源在核心层（Path / VfsRoots），两端一律经 IPC（renderer）或调核心层（main）。
 *
 * 守卫管不到的：slice/split/startsWith/lastIndexOf/replace 这类截取、换算、拼接
 * 无法用片段表可靠识别，不进守卫（spec §5.5）；逐处清零靠 §8 清单验收，新出现的
 * 靠代码评审把关。测试目录不扫（写字面量绝对路径是合法用法）。
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 豁免表：只允许登记在这里，每条写明路径与理由；§8 清单全部清零后没有需要
 * 豁免的站点——初始为空，新增条目必须附理由并过代码评审。
 */
const EXEMPTIONS: ReadonlyArray<{ file: string; reason: string }> = [];

/** 递归收集 .ts 与 .tsx（界面进程的主犯全是 .tsx；照 no-raw-console 的写法扩扩展名）。 */
function listTsFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...listTsFiles(full));
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
            files.push(full);
        }
    }
    return files;
}

const BANNED_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
    { label: "模板 /projects/${", regex: /\/projects\/\$\{/ },
    { label: "模板 /sessions/${", regex: /\/sessions\/\$\{/ },
    { label: "模板 /meta/skills/${", regex: /\/meta\/skills\/\$\{/ },
    { label: "字面量 \"/projects/\"", regex: /["']\/projects\/["']/ },
    { label: "字面量 \"/sessions/\"", regex: /["']\/sessions\/["']/ },
    { label: "字面量 \"/workplace\"", regex: /["']\/workplace["']/ },
    { label: "字面量 \"/meta/skills\"", regex: /["']\/meta\/skills["']/ },
    { label: "正则字面量 \\/projects\\/", regex: /\\\/projects\\\// },
    { label: "正则字面量 \\/sessions\\/", regex: /\\\/sessions\\\// },
];

function scanDir(scopeName: string, dir: string): void {
    const hits: string[] = [];
    for (const file of listTsFiles(dir)) {
        const rel = path.relative(dir, file).split(path.sep).join("/");
        if (EXEMPTIONS.some((e) => e.file === `${scopeName}/${rel}`)) {
            continue;
        }
        readFileSync(file, "utf8").split(/\r?\n/).forEach((line, index) => {
            for (const pattern of BANNED_PATTERNS) {
                if (pattern.regex.test(line)) {
                    hits.push(`${scopeName}/${rel}:${index + 1}（${pattern.label}）`);
                }
            }
        });
    }
    assert.deepEqual(hits, []);
}

describe("vfs-path-usage guard（vfs-path-interface §5.5）", () => {
    it("renderer 下根路径模板 / 业务根字面量 / 反推正则命中 = 0", () => {
        scanDir("renderer", path.join(__dirname, "..", "renderer"));
    });

    it("src/main 下根路径模板 / 业务根字面量 / 反推正则命中 = 0", () => {
        scanDir("main", path.join(__dirname, "..", "src", "main"));
    });
});
