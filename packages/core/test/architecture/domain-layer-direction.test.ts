/**
 * domain 层方向守卫（spec docs/Iterations/core-domain-three-layer-rework §总体方案·引用规则 R1–R5）。
 *
 * 层序自下而上：infra → domain/model → domain/component → domain/repo → domain/manager → service。
 * 守卫范围是 src 的 domain/、infra/、service/ 三棵子树；public/、bootstrap/、errors/、common/、i18n/
 * 是对外桶与横向支撑，不参与分层。type-only 引用不豁免（变更点 3 明确把 type-only 列为整改项）。
 *
 * 两个账本：
 * - R3_CROSS_MANAGER_ALLOWED —— manager 跨功能引用的放行登记表（R3 的逐处登记）；
 * - MIGRATION_DEBT —— 现状违规全集（清一项删一项）。真实树上账外出现任何违规本测试红，
 *   账内条目修好不删键也红（逼着清账）。
 *
 * 迁移中（git mv 已落、import 未随步修）解析不到目标的悬空 import 不判层、不记账——
 * Step 3 修完 import 后自动纳入判定；账目断言的失败消息里带悬空计数作进度参考。
 *
 * 夹具用例往临时目录写源码跑同一套 collectViolations，证明守卫有牙（T-L3 / T-L4 / T-L5）。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

const SRC_ROOT = join(import.meta.dirname, "../../src");

type LayerKind = "infra" | "model" | "component" | "repo" | "manager" | "service" | "domain-legacy";

interface Layer {
    kind: LayerKind;
    /** 同层内区分功能/主题的键：infra、model、service、domain-legacy 恒为单键 */
    key: string;
}

const LAYER_ORDER: Record<LayerKind, number> = { infra: 0, model: 1, component: 2, repo: 3, manager: 4, service: 5, "domain-legacy": 2.5 };

/** R3 例外：manager 跨功能引用的放行登记表（spec「功能环」表 + 变更点 3 拍板条目 + Step 6 逐处登记的现有编排引用），未登记即违规。 */
const R3_CROSS_MANAGER_ALLOWED = new Set([
    "manager:vfs -> manager:maintenance",
    "manager:tool -> manager:mcp",
    "manager:tool -> manager:vfs",
    // —— Step 6 登记：现有 manager 跨功能编排（组装/播种/宏展开/契约类型），R3「按需引用，逐处登记」——
    "manager:chat -> manager:workplace",
    "manager:chat -> manager:skills",
    "manager:chat -> manager:message-checkpoint",
    "manager:chat -> manager:vfs",
    "manager:chat -> manager:prompt",
    // Step 7（变更点 4 chat 组）：session 异步复制状态机搬 manager/chat 后，
    // 占位清理链复用 maintenance 的公共五步清（SessionDataPurge）。
    "manager:chat -> manager:maintenance",
    "manager:tool -> manager:agent",
    "manager:tool -> manager:chat",
    "manager:tool -> manager:skills",
    "manager:maintenance -> manager:message-checkpoint",
    "manager:mcp -> manager:tool",
    // Step 7（变更点 4 vfs/template 组）：导入链搬 manager/vfs 后，段 C 基线补点
    // 复用 message-checkpoint 的 BackfillBaselineCheckpoints；template 组搬
    // manager/template 后，整树替换复用 vfs 的 VfsTreeCopy / ParentDirs。
    "manager:vfs -> manager:message-checkpoint",
    "manager:template -> manager:vfs",
    // Step 7/8（变更点 4 其余组）：skills 服务搬 manager/skills 后整目录删除与
    // 事务内目录迁移复用 vfs 的 VfsTreeCopy / 单树服务；agent registry 搬
    // manager/agent 后消费 persistent-state 的指针契约类型（PersistentState）；
    // persistent-state 搬 manager/persistent-state 后复用 provider 的
    // SavedModelUuid.isFormat 指针格式校验。
    "manager:skills -> manager:vfs",
    "manager:agent -> manager:persistent-state",
    "manager:persistent-state -> manager:provider",
    // Step 9（变更点 5）：tokenizer 四部分迁 domain 后，压缩评估的 token-ratio
    // 触发器消费 manager/tokenizer 的「当前 prompt 占用统一读口」CurrentPromptTokens
    // （API 命中/本地计数/缓存编排的聚合读口，压缩阈值判定必须走它）。
    "manager:compaction-conditions -> manager:tokenizer",
]);

/** R2 配套细则：component 层的公共主题（共用纯件清单 + common），可被同层任意主题引用。 */
const COMPONENT_PUBLIC_THEMES = new Set(["abort", "command", "zip", "skills", "rule-snapshot-codec", "effective-skills", "common"]);

function layerOf(rel: string): Layer | null {
    const seg = (i: number) => rel.split("/")[i] ?? "";
    if (rel.startsWith("infra/")) return { kind: "infra", key: "infra" };
    if (rel.startsWith("service/")) return { kind: "service", key: "service" };
    if (rel.startsWith("domain/model/")) return { kind: "model", key: "model" };
    if (rel.startsWith("domain/component/")) return { kind: "component", key: "component:" + seg(2) };
    if (rel.startsWith("domain/repo/")) return { kind: "repo", key: "repo:" + seg(2) };
    if (rel.startsWith("domain/manager/")) return { kind: "manager", key: "manager:" + seg(2) };
    if (rel.startsWith("domain/")) return { kind: "domain-legacy", key: "domain-legacy" };
    return null;
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+|\*\s*|[\w$]+)\s*(?:,\s*(?:\{[^}]*\}|[\w$]+))?\s*from\s*["']([^"']+)["']/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;

function importSpecs(src: string): { spec: string; line: number }[] {
    const found: { spec: string; index: number }[] = [];
    for (const re of [IMPORT_RE, BARE_IMPORT_RE]) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(src)) !== null) found.push({ spec: m[1], index: m.index });
    }
    return found.sort((a, b) => a.index - b.index).map(({ spec, index }) => ({ spec, line: src.slice(0, index).split("\n").length }));
}

function resolveTarget(rootDir: string, fromFile: string, spec: string): string | null {
    const base = spec.startsWith("@/") ? join(rootDir, spec.slice(2)) : resolve(dirname(fromFile), spec);
    const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", join(base, "index.ts")];
    return candidates.find((c) => existsSync(c)) ?? null;
}

/** 源层 → 目标层是否违规；返回违规规则说明，null 即放行。 */
function judgeRule(src: Layer, target: Layer): string | null {
    if (src.kind === "service") return null;
    if (src.kind === "domain-legacy") return target.kind === "service" ? "R4: domain（未迁残留）→ service" : null;
    if (src.kind === "infra") return target.kind === "infra" ? null : "R4: infra → " + target.kind;
    if (target.kind === "service") return "R4: domain → service";
    if (target.kind === "domain-legacy") return "引用未归层的迁移残留";
    if (LAYER_ORDER[target.kind] < LAYER_ORDER[src.kind]) return null;
    if (LAYER_ORDER[target.kind] > LAYER_ORDER[src.kind]) return `向上引用 ${src.key} → ${target.kind}`;
    if (src.key === target.key) return null;
    if (src.kind === "model") return null;
    if (src.kind === "component" && COMPONENT_PUBLIC_THEMES.has(target.key.slice("component:".length))) return null;
    if (src.kind === "manager" && R3_CROSS_MANAGER_ALLOWED.has(`${src.key} -> ${target.key}`)) return null;
    return `同层跨功能/主题 ${src.key} → ${target.key}`;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTsFiles(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

/** 旧层目录名（spec T-L1）：domain 树下禁止作为目录出现（logic / repositories 等旧布局）。 */
const LEGACY_LAYER_DIR_NAMES = new Set(["logic", "repositories", "impl", "ports", "builtin"]);

function walkDirs(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(full);
            walkDirs(full, out);
        }
    }
    return out;
}

/** T-L1：domain 树下的旧层目录（`domain/<功能>/<旧层>` 布局回潮）。 */
function collectLegacyDirs(rootDir: string): string[] {
    const domainDir = join(rootDir, "domain");
    if (!existsSync(domainDir)) return [];
    const violations: string[] = [];
    for (const entry of readdirSync(domainDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        // domain 顶层只允许四种层目录。
        if (!["model", "component", "repo", "manager"].includes(entry.name)) {
            violations.push(`domain/${entry.name}（顶层非法层目录）`);
            continue;
        }
        const layerDir = join(domainDir, entry.name);
        for (const dir of walkDirs(layerDir)) {
            const rel = relative(layerDir, dir).replace(/\\/g, "/");
            const name = rel.split("/").pop()!;
            if (LEGACY_LAYER_DIR_NAMES.has(name)) {
                violations.push(`domain/${entry.name}/${rel}（旧层目录 ${name}）`);
            }
            // `content` 是旧 content-store / 旧 content 层名：只允许作为 component 主题子分组。
            if (name === "content" && entry.name !== "component") {
                violations.push(`domain/${entry.name}/${rel}（旧层目录 content，仅 component 主题子分组可用）`);
            }
        }
    }
    return violations;
}

/** T-L6：component 层纯度违规（IO 原语 import / fetch 调用）。 */
function collectComponentPurityViolations(rootDir: string): { key: string; line: number }[] {
    const componentDir = join(rootDir, "domain/component");
    if (!existsSync(componentDir)) return [];
    const violations: { key: string; line: number }[] = [];
    for (const file of walkTsFiles(componentDir)) {
        const rel = relative(rootDir, file).replace(/\\/g, "/");
        const src = readFileSync(file, "utf8");
        const lines = src.split("\n");
        lines.forEach((line, index) => {
            const no = index + 1;
            if (/\bTdbcConnection\b|\bTdbcTemplate\b|\.mapper\.generated/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
            // node: 内置模块 import（含 bare 形式的常见内置）。
            if (/from\s+["'](?:node:[\w/]+|(?:fs|path|crypto|zlib|url|util|os|stream|events|http|https|net|child_process|async_hooks|worker_threads))["']/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
            // fetch( 调用（排除 doFetch / x.fetch 等成员/命名变体）。
            if (/(?<![\w$.])fetch\(/.test(line)) {
                violations.push({ key: `${rel}(${no})：${line.trim()}`, line: no });
            }
        });
    }
    return violations;
}

interface Violation {
    /** `<文件相对路径（posix）> -> <import 说明符>`，与 MIGRATION_DEBT 的键同构 */
    key: string;
    rule: string;
    line: number;
}

function collectViolations(rootDir: string): { violations: Violation[]; dangling: number } {
    const violations: Violation[] = [];
    let dangling = 0;
    for (const file of walkTsFiles(rootDir)) {
        const rel = relative(rootDir, file).replace(/\\/g, "/");
        const srcLayer = layerOf(rel);
        if (srcLayer == null) continue;
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) continue;
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) {
                dangling += 1;
                continue;
            }
            const targetLayer = layerOf(relative(rootDir, target).replace(/\\/g, "/"));
            if (targetLayer == null) continue;
            const rule = judgeRule(srcLayer, targetLayer);
            if (rule != null) violations.push({ key: `${rel} -> ${spec}`, rule, line });
        }
    }
    return { violations, dangling };
}

/**
 * 迁移债（清一项删一项）：key = `<文件相对路径> -> <import 说明符>`。理由标 spec 变更点与
 * 预计解决的 Step；条目修好后本测试会以「已不再违规」报红，届时删键。
 */
const MIGRATION_DEBT = new Map<string, string>([
    // —— move-map gaps G-3 / G-4：组件主题值级跨引，按拍板 3 调整主题前暂记（R2）——
    ["domain/component/smart-sort-rule/compile-smart-sort-rule.ts -> @/domain/component/workplace/smart-sort.js", "G-3：拍板3 按实际合并调整主题（SmartSort 收共用主题或 match/compile 随 SmartSort 同主题），调整前暂记"],
    ["domain/component/smart-sort-rule/match-smart-sort-pattern.ts -> @/domain/component/workplace/smart-sort.js", "G-3：同上"],
    ["domain/component/workplace/workplace-tree.ts -> @/domain/component/vfs/parent-dir.js", "G-4：parent-dir 三功能共用，升共用主题或进 common（拍板3），调整前暂记"],
    // —— component 层其余 R2 / 向上引用（共用件候选按拍板 3）——
    ["domain/component/chat/attachment/attachment-xml-codec.ts -> @/domain/component/vfs/user-vfs-action-xml.js", "R2 跨主题：vfs action XML 解析被 chat 引，共用件候选（拍板3），暂记"],
    ["domain/component/chat/vfs-turn/user-vfs-turn-view.ts -> ../../vfs/action-xml-to-tool-uses.js", "R2 跨主题：同上，暂记"],
    ["domain/component/chat/vfs-turn/user-vfs-turn-view.ts -> ../../vfs/user-vfs-action-xml.js", "R2 跨主题：同上，暂记"],
    // Step 4 归层复核结论：format-tool-output 认识 vfs/tool 输出形状（引 component/vfs 的
    // VfsErrorForLlm），落 component/tool 会与 component/vfs 形成 R2 跨主题（vfs 非公共
    // 主题）、落 component/chat 则反向依赖 tool 输出知识——两向都造新违规，维持
    // manager/tool 现位，留拍板 3 主题合并调整时一并处理。
    ["domain/component/chat/content/message-body-text.ts -> @/domain/manager/tool/format-tool-output.js", "向上引用 component:chat → manager：Step 4 复核两向落位均造新 R2 跨主题，留拍板 3 主题调整处理"],
]);

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-direction-guard-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function violationKeys(rootDir: string): { keys: string[]; dangling: number } {
    const { violations, dangling } = collectViolations(rootDir);
    return { keys: violations.map((v) => v.key).sort(), dangling };
}

function withFixture(files: Record<string, string>): { keys: string[] } {
    const root = fixtureRoot(files);
    try {
        return violationKeys(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

describe("domain 层方向守卫（R1–R5）", () => {
    it("T-L1：domain 下只存在 model / component / repo / manager 四种层目录，无 logic / repositories / impl / ports 等旧层目录", () => {
        assert.deepEqual(collectLegacyDirs(SRC_ROOT), [], "domain 出现旧层目录（旧布局回潮）");
    });

    it("T-L6：domain/component/** 无 TdbcConnection / TdbcTemplate / *.mapper.generated / node: 内置模块 / fetch( 调用", () => {
        const found = collectComponentPurityViolations(SRC_ROOT);
        assert.deepEqual(found.map((v) => v.key), [], "component 层出现 IO 原语（零 IO 纯计算层被破坏）");
    });

    it("真实源码树：方向违规全部登记在 MIGRATION_DEBT（账外为 0、账内无失效条目）", () => {
        const { violations, dangling } = collectViolations(SRC_ROOT);
        const actualKeys = violations.map((v) => v.key);
        const unexpected = violations.filter((v) => !MIGRATION_DEBT.has(v.key));
        const stale = [...MIGRATION_DEBT.keys()].filter((k) => !actualKeys.includes(k));
        const unexpectedReport = unexpected.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            unexpected.length,
            0,
            `出现账外方向违规（悬空 import ${dangling} 条未判层）：\n${unexpectedReport}\n——新违规先修方向；确属迁移过渡的，在 MIGRATION_DEBT 登记键并带理由`,
        );
        assert.equal(
            stale.length,
            0,
            `MIGRATION_DEBT 以下条目已不再违规，清一项删一项（悬空 import ${dangling} 条未判层）：\n${stale.join("\n")}`,
        );
    });

    it("T-L5 / Step 13：真实源码树 R4 硬断言——infra 对 domain / service 零引用，domain 对 service 零引用", () => {
        // R4 不在迁移债豁免范围（R1-05 裁决「保持绝对，无豁免」）：迁移债只收 R2/R3
        // 类结构债，任何 infra → domain/service、domain → service 的引用直接红。
        const { violations, dangling } = collectViolations(SRC_ROOT);
        const r4 = violations.filter((v) => v.rule.startsWith("R4"));
        const report = r4.map((v) => `${v.key}（line ${v.line}，${v.rule}）`).join("\n");
        assert.equal(
            r4.length,
            0,
            `R4 方向违规（infra→domain/service、domain→service）必须为 0，实测 ${r4.length} 处（悬空 import ${dangling} 条未判层）：\n${report}`,
        );
    });
});

describe("守卫有牙（夹具）", () => {
    it("T-L3：component 跨主题引用被报出；引公共主题与同主题放行", () => {
        const { keys } = withFixture({
            "domain/component/chat/a.ts": `import { X } from "@/domain/component/tool/b.js";\nimport { C } from "@/domain/component/common/c.js";\nimport { D } from "@/domain/component/abort/d.js";\nimport { S } from "@/domain/component/chat/same.js";`,
            "domain/component/tool/b.ts": "export const X = 1;",
            "domain/component/common/c.ts": "export const C = 1;",
            "domain/component/abort/d.ts": "export const D = 1;",
            "domain/component/chat/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/component/chat/a.ts -> @/domain/component/tool/b.js"]);
    });

    it("T-L3：repo 跨功能引用被报出；同功能放行", () => {
        const { keys } = withFixture({
            "domain/repo/chat/a.ts": `import { X } from "@/domain/repo/vfs/b.js";\nimport { S } from "@/domain/repo/chat/same.js";`,
            "domain/repo/vfs/b.ts": "export const X = 1;",
            "domain/repo/chat/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/repo/chat/a.ts -> @/domain/repo/vfs/b.js"]);
    });

    it("T-L4：manager 跨功能引用只在登记表内放行，未登记的报违规", () => {
        const { keys } = withFixture({
            "domain/manager/vfs/a.ts": `import { M } from "@/domain/manager/maintenance/b.js";\nimport { X } from "@/domain/manager/mcp/c.js";\nimport { S } from "@/domain/manager/vfs/same.js";`,
            "domain/manager/maintenance/b.ts": "export const M = 1;",
            "domain/manager/mcp/c.ts": "export const X = 1;",
            "domain/manager/vfs/same.ts": "export const S = 1;",
        });
        assert.deepEqual(keys, ["domain/manager/vfs/a.ts -> @/domain/manager/mcp/c.js"]);
    });

    it("T-L1：旧层目录（logic / repositories / content 出现在非 component 层）被报出", () => {
        const root = fixtureRoot({
            "domain/model/tool/t.ts": "export const T = 1;",
            "domain/repo/tool/impl/sqlite-x.ts": "export const X = 1;",
            "domain/repo/tool/legacy/logic/old.ts": "export const O = 1;",
            "domain/manager/tool/content/store.ts": "export const S = 1;",
            "domain/component/chat/content/body.ts": "export const B = 1;",
        });
        try {
            const legacy = collectLegacyDirs(root);
            assert.deepEqual(
                legacy.sort(),
                [
                    "domain/manager/tool/content（旧层目录 content，仅 component 主题子分组可用）",
                    "domain/repo/tool/impl（旧层目录 impl）",
                    "domain/repo/tool/legacy/logic（旧层目录 logic）",
                ],
                "repo/manager 下的旧层目录被抓出；component 主题子分组 content 合法放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("T-L6：component 内 TdbcConnection / node: import / fetch( 调用被报出；纯净文件放行", () => {
        const { keys } = (() => {
            const root = fixtureRoot({
                "domain/component/tool/dirty.ts": `import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";\nimport { KkvSql } from "@/domain/repo/kkv/kkv.mapper.generated.js";\nimport { readFileSync } from "node:fs";\nexport async function go() {\n  const r = fetch("http://example.com");\n  return r;\n}`,
                "domain/component/tool/clean.ts": "export const clean = 1;",
                "domain/component/tool/fetchish.ts": "export const doFetch = (u: string) => u;",
            });
            try {
                return { keys: collectComponentPurityViolations(root).map((v) => v.key) };
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        })();
        assert.equal(keys.some((k) => k.includes("TdbcConnection")), true, "TdbcConnection import 要被抓出");
        assert.equal(keys.some((k) => k.includes("mapper.generated")), true, "mapper.generated import 要被抓出");
        assert.equal(keys.some((k) => k.includes("node:fs")), true, "node: 内置模块 import 要被抓出");
        assert.equal(keys.some((k) => k.includes("fetch(\"http://example.com\")")), true, "fetch( 调用要被抓出");
        assert.equal(keys.some((k) => k.startsWith("domain/component/tool/clean.ts")), false, "纯净文件放行");
        assert.equal(keys.some((k) => k.startsWith("domain/component/tool/fetchish.ts")), false, "doFetch 等命名变体不是 fetch 调用");
    });

    it("T-L5：domain 任何层引 service、infra 引 domain/service、向上引用被报出；向下与 service → domain/infra 放行", () => {
        const { keys } = withFixture({
            "domain/model/aaa/a.ts": `import { S } from "@/service/foo/s.js";\nimport { U } from "@/domain/component/bbb/u.js";`,
            "domain/component/bbb/b.ts": `import { S } from "@/service/foo/s.js";`,
            "domain/repo/ccc/c.ts": `import { S } from "@/service/foo/s.js";`,
            "domain/manager/ddd/d.ts": `import { S } from "@/service/foo/s.js";\nimport { L } from "@/infra/log/l.js";\nimport { M } from "@/domain/model/eee/m.js";`,
            "infra/log/l.ts": `import { S } from "@/service/foo/s.js";\nimport { D } from "@/domain/model/aaa/a.js";`,
            "service/foo/s.ts": `import { D } from "@/domain/model/aaa/a.js";\nimport { L } from "@/infra/log/l.js";`,
            "service/foo/port.ts": "export const S = 1;",
            "domain/component/bbb/u.ts": "export const U = 1;",
            "domain/model/eee/m.ts": "export const M = 1;",
        });
        assert.deepEqual(keys, [
            "domain/component/bbb/b.ts -> @/service/foo/s.js",
            "domain/manager/ddd/d.ts -> @/service/foo/s.js",
            "domain/model/aaa/a.ts -> @/domain/component/bbb/u.js",
            "domain/model/aaa/a.ts -> @/service/foo/s.js",
            "domain/repo/ccc/c.ts -> @/service/foo/s.js",
            "infra/log/l.ts -> @/domain/model/aaa/a.js",
            "infra/log/l.ts -> @/service/foo/s.js",
        ]);
    });
});
