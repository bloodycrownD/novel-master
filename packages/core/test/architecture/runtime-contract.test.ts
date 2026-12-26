/**
 * 运行时契约守卫（G-G，service-rules spec §六）：原「desktop main 禁引 core 服务」守卫
 * 随负责人裁决④废除——桌面主进程处理器直接引用核心包服务是 rules §一 的合规方向，
 * 不设「必须经运行时字段」守卫。本守卫改为管两份运行时契约与两端装配目录：
 *
 * ① 契约字段类型命中存储 denylist 即红（与 store-not-exposed.test.ts 面③同源双守卫，
 *    denylist 清单随该文件维护）；
 * ② 死字段检测：契约（DesktopNovelMasterRuntime / MobileNovelMasterRuntime）声明的每个
 *    字段必须在装配目录或 main/handler/bootstrap 消费面被引用（`rt.<字段>` / 解构取用
 *    任一形态，词边界匹配，剥注释），零引用即红——落实「契约只留装配真正需要的字段」；
 *    契约文件自身的字段声明行抹除后参与扫描（声明不算引用）；
 * ③ 装配目录文件（desktop src/main/runtime/ 除 singleton 外五件、mobile src/bootstrap/）
 *    禁止 `@novel-master/core/internal*` 值 import（import type / export type 豁免；
 *    装配经 api/registry 公开面或组合工厂）。
 *
 * 夹具用例构造违规样本断言红、修正样本断言绿，与真实树检查走同一套收集器。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const DESKTOP_MAIN_ROOT = join(REPO_ROOT, "apps/desktop/src/main");
const MOBILE_SRC_ROOT = join(REPO_ROOT, "apps/mobile/src");
const DESKTOP_RUNTIME_DIR = join(DESKTOP_MAIN_ROOT, "runtime");
const MOBILE_BOOTSTRAP_DIR = join(MOBILE_SRC_ROOT, "bootstrap");
/** 装配目录内必须逐件在位的文件（少一件 = 扫描面失真，覆盖断言红）。
 * 2026-12-25 对齐 desktop 现状：register-platform-drivers.ts 已删（驱动注册并入
 * create-desktop-runtime.ts，如 ObjectStorageRegistry.register）；desktop-secret-cipher.ts
 * 为 sksp→secret-cipher 更名后的新装配文件（DesktopSecretCipher 实现）。 */
const DESKTOP_ASSEMBLY_FILES = ["create-desktop-runtime.ts", "desktop-secret-cipher.ts", "resolve-app-icon.ts", "resolve-tokenizer-assets-root.ts", "setup-llm-fetch.ts"];

/** 契约文件与契约接口名（spec §4.2：desktop singleton 与 mobile runtime.port 两份契约）。 */
const CONTRACTS = [
    { file: join(DESKTOP_RUNTIME_DIR, "desktop-runtime-singleton.ts"), iface: "DesktopNovelMasterRuntime", consumeRoot: DESKTOP_MAIN_ROOT, label: "desktop" },
    { file: join(MOBILE_SRC_ROOT, "lib/manager/runtime.port.ts"), iface: "MobileNovelMasterRuntime", consumeRoot: MOBILE_SRC_ROOT, label: "mobile" },
];

/** 存储 denylist（与 store-not-exposed.test.ts 的 STORE_DENYLIST 同源——G-G① 与 G-E 面③双守卫）。 */
const STORE_DENYLIST = ["SearchConfigStore", "McpConfigStore", "CompactionConditionsStore", "AgentAbortRegistry", "AgentStreamRegistry", "AbortRegistry", "TokenizerFamilyRegistry", "ChatAnnotateDraftStore", "SessionKkvService"] as const;

/** 装配目录禁引的值 import 三形态（static named / side-effect / export from；type-only 豁免）。 */
const INTERNAL_VALUE_IMPORT_FORMS = [
    /\bimport\s+(type\s+)?[\w$*\s{},]*?from\s*['"](@novel-master\/core\/internal[^'"]*)['"]/g,
    /\bimport\s*['"](@novel-master\/core\/internal[^'"]*)['"]/g,
    /\bexport\s+(type\s+)?\{[^}]*\}\s*from\s*['"](@novel-master\/core\/internal[^'"]*)['"]/g,
];

interface Violation { file: string; line: number; detail: string }

/** 剥块注释与行注释（等长空格替换保行号）；扫描目标里字符串不含注释记号，够用。 */
function stripComments(src: string): string {
    const out: string[] = [];
    let i = 0;
    while (i < src.length) {
        const two = src.slice(i, i + 2);
        if (two === "/*") {
            const end = src.indexOf("*/", i + 2);
            const stop = end === -1 ? src.length : end + 2;
            out.push(" ".repeat(stop - i));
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

function lineAt(src: string, index: number): number {
    return src.slice(0, index).split("\n").length;
}

/** exec 循环扫描（service-layer-boundary 同款）：RegExpExecArray 的 index 非可选，matchAll 的不行。 */
function scanMatches(re: RegExp, text: string): RegExpExecArray[] {
    const out: RegExpExecArray[] = [];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) out.push(m);
    return out;
}

function walkSourceFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkSourceFiles(full));
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
    }
    return out;
}

function relPosix(rootDir: string, file: string): string {
    return relative(rootDir, file).replace(/\\/g, "/");
}

/**
 * ①契约 denylist 收集器：import 行放行，其余出现（字段标注，含 `typeof X`）即违规。
 */
function contractDenylistHits(content: string): { name: string; line: number }[] {
    const stripped = stripComments(content);
    const hits: { name: string; line: number }[] = [];
    for (const m of scanMatches(new RegExp(`\\b(?:${STORE_DENYLIST.join("|")})\\b`, "g"), stripped)) {
        const lineStart = stripped.lastIndexOf("\n", m.index) + 1;
        const nl = stripped.indexOf("\n", m.index);
        const line = stripped.slice(lineStart, nl === -1 ? undefined : nl);
        if (/^\s*import\b/.test(line)) continue;
        hits.push({ name: m[0], line: lineAt(stripped, m.index) });
    }
    return hits;
}

/** 解析契约 interface 的顶层字段名（花括号深度跟踪；嵌套对象类型与注释里的名字不算）。 */
function parseContractFields(contractSrc: string, ifaceName: string): string[] {
    const stripped = stripComments(contractSrc);
    const head = stripped.indexOf(`export interface ${ifaceName} {`);
    assert.notEqual(head, -1, `契约 interface ${ifaceName} 必须在位（契约文件被改名时本守卫红，不会静默空扫）`);
    const body = stripped.slice(head + `export interface ${ifaceName} {`.length);
    let depth = 0;
    let end = body.length;
    for (let i = 0; i < body.length; i += 1) {
        if (body[i] === "{") depth += 1;
        else if (body[i] === "}") {
            depth -= 1;
            if (depth === 0) {
                end = i;
                break;
            }
        }
    }
    const fields: string[] = [];
    let lineDepth = 0;
    for (const line of body.slice(0, end).split("\n")) {
        const s = line.trim();
        if (lineDepth === 0 && !s.startsWith("//")) {
            const m = /^(?:readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*[:(]/.exec(s);
            if (m) fields.push(m[1]);
        }
        for (const ch of line) {
            if (ch === "{") lineDepth += 1;
            else if (ch === "}") lineDepth = Math.max(0, lineDepth - 1);
        }
    }
    return fields;
}

/**
 * ②死字段收集器：契约声明的每个字段必须在消费面（剥注释的词边界匹配）被引用。
 * 契约文件自身参与扫描，但字段声明行（`readonly <f>:` / `<f>(`）抹除——声明不算引用。
 * minFields 是解析覆盖断言：解析出的字段数低于它即红（真实契约改名导致空扫时不会静默放行）。
 */
function deadFieldHits(contractFile: string, ifaceName: string, consumeRoot: string, minFields: number): { field: string }[] {
    const raw = readFileSync(contractFile, "utf8");
    const fields = parseContractFields(raw, ifaceName);
    assert.ok(fields.length >= minFields, `契约 ${ifaceName} 至少应解析出 ${minFields} 个字段（实际 ${fields.length}）——解析器失效时红，不会静默放行`);
    const texts = walkSourceFiles(consumeRoot).map((f) => {
        let t = stripComments(readFileSync(f, "utf8"));
        if (f === contractFile) {
            for (const field of fields) t = t.replace(new RegExp(`(?:readonly\\s+)?\\b${field}\\b\\s*[:(]`, "g"), " ");
        }
        return t;
    });
    return fields.filter((field) => !texts.some((t) => new RegExp(`\\b${field}\\b`).test(t))).map((field) => ({ field }));
}

/** ③装配目录收集器：`@novel-master/core/internal*` 的值 import（import type / export type 豁免）。 */
function internalValueImportHits(content: string): { line: number; specifier: string }[] {
    const stripped = stripComments(content);
    const hits: { line: number; specifier: string }[] = [];
    for (const form of INTERNAL_VALUE_IMPORT_FORMS) {
        for (const m of scanMatches(form, stripped)) {
            if (m[1]) continue;
            hits.push({ line: lineAt(stripped, m.index), specifier: m[2] });
        }
    }
    return hits;
}

function formatViolations(violations: Violation[]): string {
    return violations.map((v) => `${v.file}:${v.line} ${v.detail}`).join("\n");
}

describe("运行时契约守卫（G-G：契约 denylist + 死字段 + 装配目录 internal 禁引——service-rules spec §六）", () => {
    it("覆盖断言：两份契约文件与两端装配目录都在位（扫描面失真时红，不静默空扫）", () => {
        for (const contract of CONTRACTS) assert.equal(existsSync(contract.file), true, `契约文件必须在位：${contract.file}`);
        assert.equal(existsSync(DESKTOP_RUNTIME_DIR), true, "desktop src/main/runtime 装配目录必须在位");
        assert.equal(existsSync(MOBILE_BOOTSTRAP_DIR), true, "mobile src/bootstrap 装配目录必须在位");
        for (const file of DESKTOP_ASSEMBLY_FILES) assert.equal(existsSync(join(DESKTOP_RUNTIME_DIR, file)), true, `desktop 装配文件 ${file} 必须在位`);
        assert.ok(walkSourceFiles(MOBILE_BOOTSTRAP_DIR).length >= 2, `mobile bootstrap 装配文件应成规模（实际 ${walkSourceFiles(MOBILE_BOOTSTRAP_DIR).length} 个）`);
    });

    it("①：两份契约字段类型零存储 denylist（与 G-E 面③同源）", () => {
        const violations = CONTRACTS.flatMap((c) => contractDenylistHits(readFileSync(c.file, "utf8")).map((h) => ({ file: relPosix(REPO_ROOT, c.file), line: h.line, detail: `契约字段命中存储 denylist：${h.name}` })));
        assert.deepEqual(violations, [], `运行时契约字段出现存储类型名（存储收回核心内部，裁决②；契约只留装配真正需要的字段，裁决④）：\n${formatViolations(violations)}`);
    });

    it("②：契约字段零死字段——每个字段在装配目录或 main/handler/bootstrap 消费面被引用", () => {
        const violations = CONTRACTS.flatMap((c) => deadFieldHits(c.file, c.iface, c.consumeRoot, 10).map((h) => ({ file: relPosix(REPO_ROOT, c.file), line: 0, detail: `契约字段 "${h.field}" 在消费面（${relPosix(REPO_ROOT, c.consumeRoot)}/）零引用` })));
        assert.deepEqual(violations, [], `契约死字段（零引用即红——契约只留装配真正需要的字段）：\n${formatViolations(violations)}`);
    });

    it("③：装配目录文件禁止 @novel-master/core/internal 值 import", () => {
        const assemblyFiles = [...DESKTOP_ASSEMBLY_FILES.map((f) => join(DESKTOP_RUNTIME_DIR, f)), ...walkSourceFiles(MOBILE_BOOTSTRAP_DIR)];
        const violations = assemblyFiles.flatMap((f) => internalValueImportHits(readFileSync(f, "utf8")).map((h) => ({ file: relPosix(REPO_ROOT, f), line: h.line, detail: `装配目录值 import internal：${h.specifier}` })));
        assert.deepEqual(violations, [], `装配目录必须经 api/registry 公开面或组合工厂装配（import type 豁免）：\n${formatViolations(violations)}`);
    });

    it("守卫有牙（夹具）：①契约 denylist 字段红、换服务接口绿", () => {
        assert.deepEqual(contractDenylistHits(`import type { AbortRegistry } from "@novel-master/core/model/abort";\nexport interface Runtime {\n    readonly abortRegistry: AbortRegistry;\n}\n`).map((h) => h.name), ["AbortRegistry"], "契约字段标注存储类型必须红（import 行放行）");
        assert.deepEqual(contractDenylistHits(`import type { AbortRegistry } from "@novel-master/core/model/abort";\nexport interface Runtime {\n    /** 与 {@link AbortRegistry} 同实例的说明注释不算命中 */\n    readonly runs: RunScopeService;\n}\n`), [], "注释与 import 行里的名字放行——只有字段标注位置算");
    });

    it("守卫有牙（夹具）：②死字段红、被消费字段绿、删字段后绿", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-runtime-contract-"));
        try {
            mkdirSync(join(root, "runtime"), { recursive: true });
            mkdirSync(join(root, "handlers"), { recursive: true });
            const contract = join(root, "runtime", "contract.ts");
            const write = (src: string) => writeFileSync(contract, src);
            write(`export interface Runtime {\n    readonly live: string;\n    readonly ghost: string;\n}\n`);
            writeFileSync(join(root, "handlers", "fake.ts"), `export async function handle(rt: Runtime): Promise<string> {\n    return rt.live;\n}\n`);
            assert.deepEqual(deadFieldHits(contract, "Runtime", root, 1).map((h) => h.field), ["ghost"], "契约声明、消费面零引用的字段必须红");
            writeFileSync(join(root, "handlers", "fake.ts"), `export async function handle(rt: Runtime): Promise<string> {\n    return rt.ghost + rt.live;\n}\n`);
            assert.deepEqual(deadFieldHits(contract, "Runtime", root, 1), [], "消费面出现 rt.<字段> 后放行");
            write(`export interface Runtime {\n    readonly live: string;\n}\n`);
            assert.deepEqual(deadFieldHits(contract, "Runtime", root, 1), [], "删字段后放行");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具）：③装配目录 internal 值 import 红，import type 与公开面放行", () => {
        assert.deepEqual(internalValueImportHits(`import { AbortRegistry } from "@novel-master/core/internal/domain/component/abort/abort-registry.js";\n`).map((h) => h.specifier), ["@novel-master/core/internal/domain/component/abort/abort-registry.js"], "值 import internal 必须红");
        assert.deepEqual(internalValueImportHits(`import type { AbortRegistry } from "@novel-master/core/internal/domain/component/abort/abort-registry.js";\n`), [], "import type 豁免");
        assert.deepEqual(internalValueImportHits(`import { CoreServices } from "@novel-master/core/registry";\nimport "@novel-master/core/common";\n`), [], "公开面（registry / common）放行");
        assert.deepEqual(internalValueImportHits(`export { AbortRegistry } from "@novel-master/core/internal/domain/component/abort/abort-registry.js";\n`).length, 1, "export from 转出 internal 同样红");
    });
});
