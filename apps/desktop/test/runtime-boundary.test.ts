/**
 * runtime 装配边界守卫（桌面端启动装配收口）。
 *
 * src/main/runtime 是启动装配目录，对外只许引一个文件：desktop-runtime-singleton.ts
 * （唯一入口；DesktopDb / DesktopDbPath / DesktopNovelMasterRuntime 是「runtime 生命
 * 周期与契约」的构成件，随入口同住——镜像 mobile bootstrap/app-entry.ts 的唯一入口形态）。
 *
 * 守卫按读源码字符串匹配的手法（同 mobile chat-sessions-static-guard.test.ts）：
 *   - 全部生产源码（src / shared / renderer）import runtime/ 内文件时，模块名必须在
 *     ALLOWED_RUNTIME_IMPORTS 白名单内。static / side-effect / dynamic import 三形态都抓。
 *   - 白名单只有两件：入口 desktop-runtime-singleton 与平台件 resolve-app-icon
 *     （窗口/拖出图标路径解析，与启动装配无关，**只减不增**——待归位迁出 runtime/ 后
 *     从白名单删除，不许加第三件）。
 *   - 装配文件（create-desktop-runtime / register-platform-drivers / setup-llm-fetch /
 *     resolve-tokenizer-assets-root）以及任何今后住进 runtime/ 的文件，被外部引用一律红。
 *   - test/ 不在扫描面：测试不算消费者（nm-code-style 口径；core 的 test 直引
 *     @/internal 同款）。
 * 「守卫有牙（反例）」：合成 import 内容过同一判定函数，确认装配文件与白名单外模块
 * 真的红、入口与平台件真的放行。
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

/** apps/desktop 根（本文件在 test/ 下）。 */
const DESKTOP_ROOT = fileURLToPath(new URL("..", import.meta.url));
/** 装配目录（守卫主体；目录或入口消失时本守卫在覆盖断言处红，不会静默空扫）。 */
const RUNTIME_DIR = `${DESKTOP_ROOT}src/main/runtime`;
/** 装配目录内文件的外部 import 白名单：入口 + 平台件（只减不增）。 */
const ALLOWED_RUNTIME_IMPORTS = new Set(["desktop-runtime-singleton.js", "resolve-app-icon.js"]);
/** 必须在位的装配文件（少一件 = 装配目录被动过，扫描面失真）。 */
const ASSEMBLY_FILES = ["create-desktop-runtime.ts", "register-platform-drivers.ts", "setup-llm-fetch.ts", "resolve-tokenizer-assets-root.ts"];
/** 生产源码扫描根（test/ 豁免：测试不算消费者）。 */
const SCAN_ROOTS = ["src", "shared", "renderer"].map((dir) => `${DESKTOP_ROOT}${dir}`);

/** runtime import 的三种语句形态（static / side-effect / dynamic），捕获引号内 specifier。 */
const IMPORT_FORMS = [
    /\bimport\s+(?:type\s+)?[\w$*\s{},]*?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

interface SourceFile {
    /** 相对 apps/desktop 的 POSIX 路径。 */
    rel: string;
    content: string;
}

interface BoundaryViolation {
    /** 违规模块名（runtime/ 下的文件名）。 */
    module: string;
    file: string;
}

function collectFiles(base: string): string[] {
    if (!existsSync(base)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(base, { withFileTypes: true })) {
        const full = `${base}/${entry.name}`;
        if (entry.isDirectory()) out.push(...collectFiles(full));
        else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
    }
    return out;
}

function productionSources(): SourceFile[] {
    return collectFilesRecursive()
        .filter((full) => !full.startsWith(`${RUNTIME_DIR}/`))
        .map((full) => ({ rel: full.slice(DESKTOP_ROOT.length), content: readFileSync(full, "utf8") }));
}

function collectFilesRecursive(): string[] {
    return SCAN_ROOTS.flatMap((base) => collectFiles(base));
}

/** 一份源码里对 runtime/ 白名单外模块的 import（static / side-effect / dynamic 同判）。 */
function runtimeBoundaryViolations(rel: string, content: string): BoundaryViolation[] {
    const violations: BoundaryViolation[] = [];
    for (const form of IMPORT_FORMS) {
        for (const match of content.matchAll(form)) {
            const specifier = match[1];
            if (!specifier.startsWith(".")) continue;
            const idx = specifier.lastIndexOf("/runtime/");
            if (idx === -1) continue;
            const module = specifier.slice(idx + "/runtime/".length);
            if (!ALLOWED_RUNTIME_IMPORTS.has(module)) violations.push({ module, file: rel });
        }
    }
    return violations;
}

describe("runtime 装配边界守卫", () => {
    const SOURCES = productionSources();

    it("守卫有牙：装配目录、唯一入口与四件装配文件都在位，扫描面真实覆盖消费方", () => {
        assert.equal(existsSync(RUNTIME_DIR), true, "src/main/runtime 目录必须在位");
        assert.equal(existsSync(`${RUNTIME_DIR}/desktop-runtime-singleton.ts`), true, "唯一入口必须在位");
        for (const file of ASSEMBLY_FILES) {
            assert.equal(existsSync(`${RUNTIME_DIR}/${file}`), true, `装配文件 ${file} 必须在位`);
        }
        assert.ok(SOURCES.length > 100, `扫描面应覆盖生产源码（实际 ${SOURCES.length} 个文件）`);
        // 扫描面必须真的看到入口的消费方（有 import 语句），否则规则断言是空转。
        const entryConsumers = SOURCES.filter((source) => source.content.includes("runtime/desktop-runtime-singleton.js"));
        assert.ok(entryConsumers.length >= 10, `入口消费方应成规模（实际 ${entryConsumers.length} 个文件）`);
    });

    it("白名单封口：只有入口与平台件两件，只减不增", () => {
        assert.deepEqual([...ALLOWED_RUNTIME_IMPORTS].sort(), ["desktop-runtime-singleton.js", "resolve-app-icon.js"]);
    });

    it("真实扫描：生产源码 import runtime/ 只许入口与平台件", () => {
        const violations = SOURCES.flatMap((source) => runtimeBoundaryViolations(source.rel, source.content));
        assert.deepEqual(violations, []);
    });

    it("守卫有牙：装配文件被外部引用即红（反例，static 形态）", () => {
        for (const module of ["create-desktop-runtime.js", "register-platform-drivers.js", "resolve-tokenizer-assets-root.js"]) {
            const violations = runtimeBoundaryViolations("src/main/ipc/handlers/fake.ts", `import { X } from "../../runtime/${module}";`);
            assert.deepEqual(violations, [{ module, file: "src/main/ipc/handlers/fake.ts" }], `反例 ${module} 必须红`);
        }
    });

    it("守卫有牙：已并入入口的旧模块、新住客与 side-effect/dynamic 形态都红（反例）", () => {
        // 旧模块（已折并进 desktop-runtime-singleton.ts，模块名不在白名单）。
        for (const module of ["connection.js", "resolve-db-path.js", "types.js", "agent-activity.js"]) {
            assert.equal(runtimeBoundaryViolations("src/main/main.ts", `import { X } from "./runtime/${module}";`).length, 1, `反例 ${module} 必须红`);
        }
        // 今后住进 runtime/ 的任何新文件：白名单按名字封口，不按模式放行。
        assert.equal(runtimeBoundaryViolations("src/main/services/fake.ts", `import { X } from "../runtime/some-new-file.js";`).length, 1);
        // side-effect 形态。
        assert.equal(runtimeBoundaryViolations("src/main/fake.ts", `import "../runtime/setup-llm-fetch.js";`).length, 1);
        // dynamic import 形态。
        assert.equal(runtimeBoundaryViolations("src/main/fake.ts", `const m = await import("./runtime/create-desktop-runtime.js");`).length, 1);
    });

    it("白名单两件放行：入口（值与 type）与平台件", () => {
        assert.deepEqual(runtimeBoundaryViolations("src/main/ipc/handlers/fake.ts", `import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";`), []);
        assert.deepEqual(runtimeBoundaryViolations("src/main/ipc/handlers/fake.ts", `import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";`), []);
        assert.deepEqual(runtimeBoundaryViolations("src/main/main.ts", `import { AppIcon } from "./runtime/resolve-app-icon.js";`), []);
    });
});
