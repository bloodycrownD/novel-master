/**
 * T-L8（spec 变更点 6）：infra 7 个 exports 入口与 `./domain/chat/presentation/*` 通配入口的
 * 导出符号快照。基准分两档：5 个未动入口与重构前（git 标签 core-domain-pre）逐符号一致；
 * `./tokenizer` 与 `./nmtp` 经 tokenizer-convergence（2026-12-06 spec §文件级变更点）拍板
 * 有意改面，基准换成收敛后契约快照（INFRA_ENTRY_CONTRACT_SNAPSHOT，逐符号列死）。
 *
 * public 入口的符号面另有 test/package-exports 快照守（T-L9），此处只补现状没有快照的入口。
 * 入口迁 public/（Step 9/10）与 presentation 迁 component/chat（Step 3）时 package.json 的值
 * 随迁，当前路径从 exports 值反推，本测试不用改；基准路径/清单写死。`export * from` 递归展开，
 * 两边用同一解析器跑，符号集合精确相等（不多不少）。
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const REPO_ROOT = resolve(CORE_ROOT, "../..");
const PRE_TAG = "core-domain-pre";

const PKG = JSON.parse(readFileSync(join(CORE_ROOT, "package.json"), "utf8")) as { exports: Record<string, { import: string }> };

/** 分词器收敛拍板未动的入口：继续与重构前逐符号比对。 */
const INFRA_ENTRY_PRE_PATHS: Record<string, string> = {
    "./llm-protocol": "src/infra/llm-protocol/index.ts",
    "./sksp": "src/infra/sksp/index.ts",
    "./sksp-node": "src/infra/sksp/node.ts",
    "./tdbc": "src/infra/tdbc/index.ts",
    "./log": "src/infra/log/index.ts",
};

/**
 * 分词器收敛拍板改面的入口（core spec `public/tokenizer`/`public/nmtp` 变更点）：基准是
 * 收敛后的契约快照，逐符号列死——再多导出（如已退役的 TokenizerDriver/TokenizerRegistry/
 * TokenCounterRegistry/DefaultTokenCounterRegistry 回潮）或漏导出都红。
 */
const INFRA_ENTRY_CONTRACT_SNAPSHOT: Record<string, string[]> = {
    "./tokenizer": [
        "CHARACTERS_PER_TOKEN_RATIO",
        "CONTEXT_WINDOW_RULES",
        "ChatTokenCount",
        "ChatTokenCountKind",
        "ChatTokenEncoder",
        "ChatTokenMessage",
        "ChunkCountStats",
        "ChunkSplitter",
        "ContextWindow",
        "ContextWindowSeed",
        "CountPromptLlmInputParams",
        "CountTokensOptions",
        "CurrentPromptTokens",
        "DEFAULT_CONTEXT_WINDOW_TOKENS",
        "EncodingHandle",
        "EncodingRegistry",
        "HeuristicTokenCounter",
        "IncrementalTokenCounter",
        "LastPromptUsage",
        "OpenAiStyleMessage",
        "OpenAiStyleMessageCount",
        "PromptLlmInputCount",
        "PromptTokenCountResult",
        "PromptWholeCacheEntry",
        "ResolveCurrentPromptTokensOptions",
        "ResolvedPromptTokens",
        "SessionApiPromptTokenEntry",
        "TokenChunkCache",
        "TokenCountCancelledError",
        "TokenCountReading",
        "TokenCountTools",
        "TokenCounter",
        "TokenCounterKind",
        "TokenCounterModePref",
        "TokenizerFamily",
        "TokenizerFamilyRegistry",
        "TokenizerFamilyResolver",
        "TokenizerOverride",
        "TokenizerTextCount",
        "countChunksWithCache",
        "promptWholeCache",
        "serializePromptLlmInput",
        "sessionApiPromptTokenCache",
        "tokenChunkCache",
    ],
    "./nmtp": [
        "TokenChunkCachePort",
        "TokenCountReading",
        "TokenCounter",
        "TokenCounterFactory",
        "TokenCounterFactoryDeps",
        "TokenCounterModelContext",
        "TokenizerFamilyRegistry",
        "mapVendorModelIdToTiktokenModel",
    ],
};

const PRESENTATION_KEY = "./domain/chat/presentation/*";
const PRESENTATION_PRE_DIR = "src/domain/chat/presentation";
/** package.json 通配值改指 component/chat 之前的实际落位（Step 3） */
const PRESENTATION_CURRENT_FALLBACK_DIR = "src/domain/component/chat/presentation";

/** package.json exports 值（dist 路径，镜像 src 结构）反推当前入口的导出符号集合 */
function currentEntryNames(key: string): string[] {
    const value = PKG.exports[key].import;
    assert.ok(value != null, `package.json exports 缺少入口 ${key}`);
    const curAbs = join(CORE_ROOT, value.replace(/^\.\//, "").replace(/^dist\//, "src/").replace(/\.js$/, ".ts"));
    assert.ok(existsSync(curAbs), `入口 ${key} 的 src 文件不存在：${relative(CORE_ROOT, curAbs)}（package.json exports 值与实际落位失配）`);
    return exportedNames(fsSource(), relative(CORE_ROOT, curAbs).replace(/\\/g, "/"));
}

interface EntrySource {
    read(pkgRel: string): string;
    resolve(fromPkgRel: string, spec: string): string | null;
}

function makeResolver(exists: (pkgRel: string) => boolean) {
    return (fromPkgRel: string, spec: string): string | null => {
        if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) return null;
        const base = spec.startsWith("@/") ? posix.join("src", spec.slice(2)) : posix.normalize(posix.join(posix.dirname(fromPkgRel), spec));
        const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", posix.join(base, "index.ts")];
        return candidates.find((c) => exists(c)) ?? null;
    };
}

function fsSource(): EntrySource {
    const exists = (pkgRel: string) => existsSync(join(CORE_ROOT, pkgRel));
    return { read: (pkgRel) => readFileSync(join(CORE_ROOT, pkgRel), "utf8"), resolve: makeResolver(exists) };
}

function gitSource(): EntrySource {
    const exists = (pkgRel: string) => {
        try {
            execFileSync("git", ["cat-file", "-e", `${PRE_TAG}:packages/core/${pkgRel}`], { cwd: REPO_ROOT, stdio: "ignore" });
            return true;
        } catch {
            return false;
        }
    };
    return { read: (pkgRel) => execFileSync("git", ["show", `${PRE_TAG}:packages/core/${pkgRel}`], { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }) as string, resolve: makeResolver(exists) };
}

/** 入口文件（含递归 export *）的导出符号名集合 */
function exportedNames(src: EntrySource, pkgRel: string, seen = new Set<string>()): string[] {
    assert.ok(seen.size === 0 || !seen.has(pkgRel), `export * 循环：${pkgRel}`);
    seen.add(pkgRel);
    const sf = ts.createSourceFile(pkgRel, src.read(pkgRel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const names: string[] = [];
    for (const st of sf.statements) {
        if (ts.isExportDeclaration(st)) {
            if (st.exportClause == null) {
                const spec = st.moduleSpecifier != null && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
                const target = spec == null ? null : src.resolve(pkgRel, spec);
                assert.ok(target != null, `export * 目标解析不到：${pkgRel} -> ${spec}`);
                names.push(...exportedNames(src, target, seen));
            } else if (ts.isNamedExports(st.exportClause)) {
                for (const el of st.exportClause.elements) names.push(el.name.text);
            } else if (ts.isNamespaceExport(st.exportClause)) {
                names.push(st.exportClause.name.text);
            }
        } else if (ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
            if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) names.push(d.name.getText(sf));
            else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && st.name) names.push(st.name.text);
        }
    }
    return names;
}

function sorted(names: string[]): string[] { return [...names].sort(); }

describe("exports 入口导出符号快照（T-L8）", () => {
    it("infra 7 个入口的导出符号与基准逐符号一致（5 个对重构前标签，tokenizer/nmtp 对收敛后契约快照）", () => {
        for (const [key, preRel] of Object.entries(INFRA_ENTRY_PRE_PATHS)) {
            const preNames = exportedNames(gitSource(), preRel);
            assert.deepEqual(sorted(currentEntryNames(key)), sorted(preNames), `入口 ${key} 导出符号面与重构前不一致（+当前 -重构前）`);
        }
        for (const [key, expected] of Object.entries(INFRA_ENTRY_CONTRACT_SNAPSHOT)) {
            assert.deepEqual(sorted(currentEntryNames(key)), sorted(expected), `入口 ${key} 导出符号面与收敛后契约快照不一致（+当前 -快照）`);
        }
    });

    it("./domain/chat/presentation/* 通配入口的子路径与导出符号和重构前逐文件一致", () => {
        const preList = execFileSync("git", ["ls-tree", "--name-only", PRE_TAG, `packages/core/${PRESENTATION_PRE_DIR}/`], { cwd: REPO_ROOT, encoding: "utf8" }) as string;
        const preFiles = preList.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => line.split("/").pop() ?? "").filter((f) => f.endsWith(".ts")).sort();
        const value = PKG.exports[PRESENTATION_KEY].import.replace(/^\.\//, "").replace(/^dist\//, "").replace(/\*$/, "").replace(/\/$/, "");
        const curDir = existsSync(join(CORE_ROOT, value)) ? value : PRESENTATION_CURRENT_FALLBACK_DIR;
        const curFiles = readdirSync(join(CORE_ROOT, curDir)).filter((f) => f.endsWith(".ts")).sort();
        assert.deepEqual(curFiles, preFiles, `presentation 通配入口的子路径集合变了（当前目录 ${curDir}）`);
        for (const file of preFiles) {
            const preNames = exportedNames(gitSource(), posix.join(PRESENTATION_PRE_DIR, file));
            const curNames = exportedNames(fsSource(), posix.join(curDir, file));
            assert.deepEqual(sorted(curNames), sorted(preNames), `presentation 子入口 ${file} 导出符号面与重构前不一致（+当前 -重构前）`);
        }
    });
});
