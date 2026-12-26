/**
 * 公共层表面守卫（docs/Iterations/service-rules spec §六 G-A）。
 *
 * ① api/common 全量清单锁（递归）：根通用件（逐名枚举，§1.3 留任，含裁决③
 *    点名的 token-format.ts / update-check.ts）+ 七个允许目录 errors/ cancel/
 *    log/ i18n/ serialization/ tokenizer/ registry/（原来钉六目录；di 登记表引擎
 *    LazyRegistry / RegistryAccessor / RegistryRow 落 api/common/registry 两件——
 *    di 方案 §总体方案「引擎」，准入条件「不知道任何具体业务」由守卫②继续把关，
 *    第七个允许目录随落位进钉样，2026-12-12）（目录内**逐文件钉样**）——钉样外出现
 *    任何文件/目录即红。复核漏洞补强：原先只 readdir 一级条目，「业务文件藏进
 *    errors/ 等允许目录内部」不红；递归逐文件钉样后同报。§1.2 收回 internal 的
 *    业务零件目录（agent/chat/tool/prompt/search/skills/smart-sort-rule/vfs/
 *    cloud-sync 等）再次出现即红（§1.1 准入测试：认识业务的零件不许回公共层）。
 * ② api/common/** 对内部代码的 import 边为零：说明符命中 `@/internal`、`@/api/service`
 *    （别名形）或解析后落在 src/internal、src/api/service（相对形）即红——§1.4 原 6 条
 *    internal 边全用相对路径说明符，只匹配 `@/internal` 一条都抓不到，双形同扫。
 *    §1.4 的 34 条边清零后常态为零（2026-12-10 实测 0 条）。
 *
 * 夹具用例往临时目录写同一形态的树跑同一套收集器证明守卫有牙
 * （api-factory-layout / service-layer-boundary 同款做法）——不往真实 api/common
 * 写临时文件，避免并行开发互踩真实目录。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

const SRC_ROOT = resolve(import.meta.dirname, "../../src");
const COMMON_ROOT = join(SRC_ROOT, "api/common");
const FORBIDDEN_ROOTS = [join(SRC_ROOT, "internal"), join(SRC_ROOT, "api/service")];

/** §1.3 保留清单：根下只留公共入口 index.ts（common 归位：散文件全进子目录，根下不留散文件）。 */
const ROOT_FILES = new Set(["index.ts"]);

/** §1.3 允许目录（common 归位后：util / workplace / update-check / tdbc / events / errors / i18n 及原有 cancel / log / net / serialization / tokenizer / zip / registry；不递归锁目录外/内新文件由 PINNED_DIR_FILES 管）。 */
const ROOT_DIRS = new Set(["cancel", "errors", "events", "i18n", "log", "net", "registry", "serialization", "tdbc", "token-estimate", "tokenizer", "update-check", "util", "workplace", "zip"]);

/**
 * §1.3 保留清单：允许目录内的逐文件钉样（键 = 目录名，值 = 目录内相对 posix 路径
 * 全集，含子目录）。递归锁：新文件进允许目录必须先改本清单——「清单锁改一行」是
 * 公开面变更的显式留痕点，业务文件藏进 errors/ 等目录内部同样红。
 */
const PINNED_DIR_FILES: Readonly<Record<string, ReadonlySet<string>>> = {
    cancel: new Set(["abort-scope-factory.ts", "abort-scope.ts", "in-flight-request.ts", "request-abort.ts"]),
    errors: new Set(["abort-error.ts", "app-error.ts", "error-codes.ts", "error-domain.ts", "error-guards.ts", "errors.ts", "index.ts", "outcome.ts", "result.ts"]),
    events: new Set(["simple-event-bus.ts"]),
    i18n: new Set(["catalog.ts", "catalog/chat.ts", "catalog/settings.ts", "error-message.ts", "generated-catalog.ts", "generated-chat-catalog.ts", "generated-settings-catalog.ts", "index.ts", "keys.ts", "localized-message.ts", "translator.ts"]),
    log: new Set(["index.ts", "log-factory.ts", "log-file-policy.ts", "log-record.ts", "log-sanitize.ts"]),
    net: new Set(["debug-fetch.ts", "http-request.ts", "http-util.ts", "sse-chunk-emitter.ts", "sse-data-line.ts", "sse-dispatch.ts", "sse-line-buffer.ts", "stream-watchdog.ts", "tool-arguments.ts"]),
    registry: new Set(["lazy-registry.ts", "registry.port.ts"]),
    serialization: new Set(["serialization-decode.ts", "serialization-encode.ts", "serialization-parse-text.ts", "serialization-stringify-text.ts", "serialization-zod-to-json-schema.ts"]),
    tdbc: new Set(["tdbc-bindings.ts", "tdbc-open.ts"]),
    "token-estimate": new Set(["token-feature-buckets.ts"]),
    tokenizer: new Set(["chat-token-count.ts", "chunk-count.ts", "chunk-splitter.ts", "encoding-registry.ts", "heuristic-token-count.ts", "heuristic-token-counter.ts", "incremental-token-counter.ts", "open-ai-style-message-count.ts", "sliding-token-rate.ts", "token-format.ts", "tokenizer-family-resolver.ts", "tokenizer-text-count.ts"]),
    "update-check": new Set(["release.ts", "update-check.ts"]),
    util: new Set(["arrays.ts", "assert.ts", "change-notifier.ts", "coerce.ts", "concurrency.ts", "datetime.ts", "encoding.ts", "front-matter.ts", "guards.ts", "hash.ts", "json.ts", "macro.ts", "number.ts", "path.ts", "random.ts", "text.ts", "xml.ts"]),
    workplace: new Set(["smart-sort.ts", "workplace-eval.ts", "workplace-labels.ts", "workplace-tree.ts"]),
    zip: new Set(["zip-build.ts", "zip-central-dir.ts", "zip-filename-decode.ts", "zip-limits.ts", "zip-parse.ts"]),
};

/** 相对 posix 路径递归枚举目录下的全部 .ts 文件。 */
function walkTsFilesRelative(dir: string, prefix = ""): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix === "" ? e.name : `${prefix}/${e.name}`;
        const p = join(dir, e.name);
        if (e.isDirectory()) out.push(...walkTsFilesRelative(p, rel));
        else if (e.isFile() && e.name.endsWith(".ts")) out.push(rel);
    }
    return out;
}

/** ① 的收集器：递归枚举 api/common 全部 .ts 文件，报出钉样清单外的相对路径（含「清单外目录内的文件」与「允许目录内的未钉文件」）。 */
function collectForeignSurfaceFiles(commonDir: string): string[] {
    const offenders: string[] = [];
    for (const rel of walkTsFilesRelative(commonDir)) {
        const top = rel.split("/")[0]!;
        if (ROOT_FILES.has(rel)) continue;
        if (ROOT_DIRS.has(top) && PINNED_DIR_FILES[top]?.has(rel.slice(top.length + 1))) continue;
        offenders.push(rel);
    }
    return offenders.sort();
}

function walkTsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) out.push(...walkTsFiles(p));
        else if (e.isFile() && e.name.endsWith(".ts")) out.push(p);
    }
    return out.sort();
}

interface ImportEdgeViolation {
    file: string;
    line: number;
    specifier: string;
}

/** 说明符是否指向禁区：别名形直判前缀；相对形解析后落在任一禁区根下即中。 */
function pointsIntoForbiddenRoot(specifier: string, fileDir: string, forbiddenRoots: string[]): boolean {
    if (specifier.startsWith("@/internal") || specifier.startsWith("@/api/service")) return true;
    if (!specifier.startsWith(".")) return false;
    const abs = resolve(fileDir, specifier);
    return forbiddenRoots.some((root) => {
        const rel = relative(root, abs);
        return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
    });
}

/**
 * ② 的收集器：在原文上扫 import/export-from 与动态 import 的说明符，报禁区边。
 * 不剥字符串与注释——说明符本身就在引号里；代价是注释里手写的示例说明符会误报
 * （偏严方向），现状 api/common 注释中无此形态（2026-12-10 实测）。
 */
function collectInternalImportEdges(commonDir: string, forbiddenRoots: string[]): ImportEdgeViolation[] {
    const violations: ImportEdgeViolation[] = [];
    const specifierRes = [/import\s*\(\s*["']([^"']+)["']/g, /\bimport\s*["']([^"']+)["']/g, /\bfrom\s*["']([^"']+)["']/g];
    for (const path of walkTsFiles(commonDir)) {
        const source = readFileSync(path, "utf8");
        for (const re of specifierRes) {
            for (const m of source.matchAll(re)) {
                const specifier = m[1];
                if (!pointsIntoForbiddenRoot(specifier, dirname(path), forbiddenRoots)) continue;
                violations.push({ file: path, line: source.slice(0, m.index).split("\n").length, specifier });
            }
        }
    }
    return violations;
}

describe("G-A 公共层表面守卫", () => {
    it("①：api/common 全量文件（递归）都在 §1.3 钉样清单内（清单外文件/目录为零，允许目录内部同样锁）", () => {
        const offenders = collectForeignSurfaceFiles(COMMON_ROOT);
        assert.deepEqual(
            offenders,
            [],
            `api/common 出现钉样清单外的文件：\n${offenders.join("\n")}\n——业务零件收回 internal/domain/（component|manager），通用件先过 §1.1 准入测试（不认识任何业务概念）再进公共层；允许目录内新增文件先更新 PINNED_DIR_FILES 钉样`,
        );
    });

    it("②：api/common/** 对 internal、api/service 的 import 边为零（别名形与相对形双扫）", () => {
        const edges = collectInternalImportEdges(COMMON_ROOT, FORBIDDEN_ROOTS);
        assert.deepEqual(
            edges,
            [],
            `api/common 出现对内部代码的 import 边：\n${edges.map((e) => `${e.file}:${e.line} -> ${e.specifier}`).join("\n")}\n——定义体平移进 api/common 或撤桶转出（§1.4），公共层不引内部代码`,
        );
    });

    it("守卫有牙（夹具①）：清单外目录 chat/foo.ts 与允许目录内部的未钉文件 errors/hide.ts 都被报出，删掉后归零", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-common-surface-"));
        try {
            const common = join(root, "api/common");
            mkdirSync(join(common, "errors"), { recursive: true });
            mkdirSync(join(common, "chat"), { recursive: true });
            writeFileSync(join(common, "index.ts"), "export {};\n");
            writeFileSync(join(common, "errors", "app-error.ts"), "export {};\n");
            writeFileSync(join(common, "chat", "foo.ts"), "export {};\n");
            // 复核漏洞补强的反向样本：业务文件藏进允许目录（errors/）内部——
            // 一级 readdir 抓不到，递归逐文件钉样必须红。
            writeFileSync(join(common, "errors", "hide.ts"), "export {};\n");
            assert.deepEqual(collectForeignSurfaceFiles(common), ["chat/foo.ts", "errors/hide.ts"], "清单外目录与允许目录内的未钉文件都必须被拦下");
            rmSync(join(common, "chat"), { recursive: true, force: true });
            rmSync(join(common, "errors", "hide.ts"), { force: true });
            assert.deepEqual(collectForeignSurfaceFiles(common), [], "钉样内条目放行");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具②）：相对形（根级两级/子目录三级）与别名形的内部 import 都被报出，合法说明符放行", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-common-edge-"));
        try {
            const common = join(root, "api/common");
            const internal = join(root, "internal");
            mkdirSync(join(common, "tokenizer"), { recursive: true });
            mkdirSync(internal, { recursive: true });
            writeFileSync(join(common, "relative-edge.ts"), 'import { X } from "../../internal/infra/x.js";\nimport { W } from "./w.js";\n');
            writeFileSync(join(common, "tokenizer", "deep-relative-edge.ts"), 'import { X } from "../../../internal/infra/x.js";\n');
            writeFileSync(join(common, "alias-edge.ts"), 'import type { Y } from "@/internal/domain/manager/a/b.manager.js";\nimport { Z } from "@/api/model/tokenizer/x.js";\n');
            const hits = collectInternalImportEdges(common, [internal]);
            assert.deepEqual(
                [...new Set(hits.map((h) => (h.specifier.startsWith("@") ? "alias" : "relative")))].sort(),
                ["alias", "relative"],
                "双说明符都必须被报出",
            );
            assert.deepEqual(
                hits.map((h) => h.specifier).sort(),
                ["../../../internal/infra/x.js", "../../internal/infra/x.js", "@/internal/domain/manager/a/b.manager.js"],
                "报出的说明符逐字核对",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
