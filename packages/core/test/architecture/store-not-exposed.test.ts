/**
 * 存储暴露守卫（G-E，service-rules spec §六）：存储与登记表收回核心包内部后
 * （rules §二，负责人裁决②），九个核心内部存储类型名不许再从公开面出厂——
 * 三扫描面零命中，无任何豁免条目（裁决⑨）。
 *
 * denylist（spec §六 G-E 行逐名）：SearchConfigStore / McpConfigStore /
 * CompactionConditionsStore / AgentAbortRegistry / AgentStreamRegistry / AbortRegistry /
 * TokenizerFamilyRegistry / ChatAnnotateDraftStore / SessionKkvService。
 * SecretStore / TdbcConnection 等平台驱动端口型不在名单——它们是装配输入（应用只传
 * 平台端口），SkspFactory 的接缝出口天然合规，不需要任何豁免条款。
 *
 * 三个扫描面：
 * ① api/service/**\/port/*.ts 与各域 index.ts —— 服务声明面：denylist 名出现即红
 *    （剥注释后；port 与域 index 是纯声明，名字出现只有一个目的——标注存储类型）；
 * ② api/factory/** —— 工厂不许交付存储：返回类型位置、`export {..} from` 转出行、
 *    交付产物接口（返回类型位置引用的本文件 interface/type）的顶层字段，出现即红；
 *    import 行、`new AbortRegistry()` 值构造（裁决②：核心组合工厂内部构造）、参数位置
 *    （§4.2 定案的装配实参形态，如 tokenCounters 家族 mount）放行；
 * ③ 两份运行时契约（desktop desktop-runtime-singleton.ts / mobile lib/manager/runtime.port.ts）
 *    —— import 行放行，其余出现（字段标注，含 `typeof X`）即红。
 * ④ 两端应用层（desktop src/shared/renderer + mobile src）对有状态连接管理器
 *    `McpConnectionManager` 的具名引用零命中（升级裁决 2026-12-11：连接管理器是
 *    有状态内部对象，不交应用——两端一律经核心 McpConfigService 的连接面成员；
 *    import 行也不放行，应用层出现类型名只有一个目的——标注依赖）。
 *
 * 夹具用例构造违规样本断言红、合规样本断言绿，与真实树检查走同一套收集器。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = join(import.meta.dirname, "../../../..");
const SERVICE_ROOT = join(REPO_ROOT, "packages/core/src/api/service");
const REGISTRY_ROOT = join(REPO_ROOT, "packages/core/src/api/registry");
const CONTRACTS = [join(REPO_ROOT, "apps/desktop/src/main/runtime/desktop-runtime-singleton.ts"), join(REPO_ROOT, "apps/mobile/src/lib/manager/runtime.port.ts")];
const APP_FACE_ROOTS = [join(REPO_ROOT, "apps/desktop/src"), join(REPO_ROOT, "apps/desktop/shared"), join(REPO_ROOT, "apps/desktop/renderer"), join(REPO_ROOT, "apps/mobile/src")];

/** denylist：九个核心内部存储类型名（spec §六 G-E 行逐名；无豁免条目——裁决⑨）。 */
const STORE_DENYLIST = ["SearchConfigStore", "McpConfigStore", "CompactionConditionsStore", "AgentAbortRegistry", "AgentStreamRegistry", "AbortRegistry", "TokenizerFamilyRegistry", "ChatAnnotateDraftStore", "SessionKkvService"] as const;

/** 面④专用 denylist：有状态连接管理器（升级裁决 2026-12-11，两端一律经服务成员触达）。 */
const APP_FACE_DENYLIST = ["McpConnectionManager"] as const;

interface DenyHit { name: string; line: number; kind: string }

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

function walkTsFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkTsFiles(full));
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

/** 应用层扫描面（含 .tsx——两端 renderer / screens 文件大多是 tsx）。 */
function walkAppFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkAppFiles(full));
        else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
    }
    return out;
}

function relPosix(rootDir: string, file: string): string {
    return relative(rootDir, file).replace(/\\/g, "/");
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

function denyNameMatches(text: string): RegExpExecArray[] {
    return scanMatches(new RegExp(`\\b(?:${STORE_DENYLIST.join("|")})\\b`, "g"), text);
}

/** 面①扫描面：api/service/<域>/index.ts 与 <域>/port/*.ts。 */
function isDeclarationFace(rel: string): boolean {
    const parts = rel.split("/");
    return (parts.length === 2 && parts[1] === "index.ts") || (parts.length === 3 && parts[1] === "port" && parts[2].endsWith(".ts"));
}

/** 面①收集器：声明面里 denylist 名出现即违规（import 行也不放——声明面出现即暴露）。 */
function declarationFaceHits(content: string): DenyHit[] {
    const stripped = stripComments(content);
    return denyNameMatches(stripped).map((m) => ({ name: m[0], line: lineAt(stripped, m.index), kind: "declaration-face" }));
}

/**
 * 面②返回类型位置判定：名字左侧跳过类型运算记号（标识符、泛型与联合记号）后，
 * 遇 `:` 且冒号左邻是 `)`（函数/方法返回标注），或遇 `=>`（属性箭头返回）。
 * 其余（参数标注、对象键、值构造、as 断言）都到不了返回位置——放行，交给字段追踪复核。
 */
function isReturnTypePosition(stripped: string, index: number): boolean {
    let i = index - 1;
    while (i >= 0) {
        const c = stripped[i];
        if (/\s/.test(c) || /[A-Za-z0-9_$]/.test(c) || "<>,|&[]".includes(c)) {
            i -= 1;
            continue;
        }
        if (c === ":") {
            let j = i - 1;
            while (j >= 0 && /\s/.test(stripped[j])) j -= 1;
            return stripped[j] === ")";
        }
        if (c === ">" && stripped[i - 1] === "=") return true;
        return false;
    }
    return false;
}

/** 返回类型位置引用的类型名集合（`): Name` 与 `=> Name`），用于交付产物接口的字段追踪。 */
function returnTypeNames(stripped: string): Set<string> {
    const names = new Set<string>();
    for (const m of scanMatches(/\)\s*:\s*([A-Za-z_]\w*)/g, stripped)) names.add(m[1]);
    for (const m of scanMatches(/=>\s*([A-Za-z_]\w*)/g, stripped)) names.add(m[1]);
    return names;
}

interface TypeBlock { name: string; bodyStart: number; bodyEnd: number }

/** 本文件 interface / type 对象块（配对花括号截取）。 */
function typeBlocks(stripped: string): TypeBlock[] {
    const blocks: TypeBlock[] = [];
    const re = /(?:^|\n)\s*(?:interface\s+([A-Za-z_]\w*)\s*\{|type\s+([A-Za-z_]\w*)\s*=\s*\{)/g;
    for (const m of scanMatches(re, stripped)) {
        const name = m[1] ?? m[2];
        const open = stripped.indexOf("{", m.index);
        let depth = 0;
        let end = -1;
        for (let i = open; i < stripped.length; i += 1) {
            if (stripped[i] === "{") depth += 1;
            else if (stripped[i] === "}") {
                depth -= 1;
                if (depth === 0) {
                    end = i;
                    break;
                }
            }
        }
        if (end !== -1) blocks.push({ name, bodyStart: open + 1, bodyEnd: end });
    }
    return blocks;
}

/**
 * 面②收集器：api/factory 文本里的存储出厂形态。
 * 红的三类：`export {..} from` 转出行（桶转出 denylist 类型）、返回类型位置、
 * 交付产物接口（返回位置引用的本文件 type 块）顶层字段。import 行、值构造、
 * 参数位置（装配实参）与不属交付产物的字段（装配 deps 接口）放行。
 */
function factoryHits(content: string): DenyHit[] {
    const stripped = stripComments(content);
    const hits: DenyHit[] = [];
    for (const m of scanMatches(/^\s*export\s+(?:type\s+)?\{([^}]*)\}\s*from/gm, stripped)) {
        for (const n of denyNameMatches(m[1])) hits.push({ name: n[0], line: lineAt(stripped, m.index), kind: "export-from" });
    }
    const returned = returnTypeNames(stripped);
    const delivered = typeBlocks(stripped).filter((b) => returned.has(b.name));
    for (const m of denyNameMatches(stripped)) {
        const lineStart = stripped.lastIndexOf("\n", m.index) + 1;
        const nl = stripped.indexOf("\n", m.index);
        const line = stripped.slice(lineStart, nl === -1 ? undefined : nl);
        if (/^\s*import\b/.test(line)) continue;
        if (isReturnTypePosition(stripped, m.index)) {
            hits.push({ name: m[0], line: lineAt(stripped, m.index), kind: "return-type" });
            continue;
        }
        const deliveredHit = delivered.some((b) => m.index >= b.bodyStart && m.index < b.bodyEnd && blockTopLevelLineContainsDeny(stripped.slice(b.bodyStart, b.bodyEnd), m.index - b.bodyStart));
        if (deliveredHit) {
            hits.push({ name: m[0], line: lineAt(stripped, m.index), kind: "delivered-field" });
            continue;
        }
    }
    return hits;
}

/** 块内顶层行（花括号深度 0）在给定块内偏移处是否含 denylist 名——交付产物字段行判定。 */
function blockTopLevelLineContainsDeny(body: string, offset: number): boolean {
    let depth = 0;
    let lineStart = 0;
    for (let i = 0; i < body.length; i += 1) {
        if (i === offset) {
            const nl = body.indexOf("\n", i);
            return depth === 0 && denyNameMatches(body.slice(lineStart, nl === -1 ? undefined : nl)).length > 0;
        }
        if (body[i] === "{") depth += 1;
        else if (body[i] === "}") depth = Math.max(0, depth - 1);
        else if (body[i] === "\n") lineStart = i + 1;
    }
    return false;
}

/** 面③收集器：契约文本里 import 行放行、其余 denylist 名出现（字段标注）即违规。 */
function contractHits(content: string): DenyHit[] {
    const stripped = stripComments(content);
    const hits: DenyHit[] = [];
    for (const m of denyNameMatches(stripped)) {
        const lineStart = stripped.lastIndexOf("\n", m.index) + 1;
        const nl = stripped.indexOf("\n", m.index);
        const line = stripped.slice(lineStart, nl === -1 ? undefined : nl);
        if (/^\s*import\b/.test(line)) continue;
        hits.push({ name: m[0], line: lineAt(stripped, m.index), kind: "contract-field" });
    }
    return hits;
}

function formatHits(title: string, file: string, hits: DenyHit[]): string {
    return hits.map((h) => `${title} ${file}:${h.line} ${h.name}（${h.kind}）`).join("\n");
}

/** 面④收集器：应用层文本里连接管理器类型名出现即违规（import 行也不放——应用层出现即依赖）。 */
function appFaceHits(content: string): DenyHit[] {
    const stripped = stripComments(content);
    return scanMatches(new RegExp(`\\b(?:${APP_FACE_DENYLIST.join("|")})\\b`, "g"), stripped).map((m) => ({ name: m[0], line: lineAt(stripped, m.index), kind: "app-face" }));
}

describe("存储暴露守卫（G-E：denylist 三扫描面零命中，无豁免——service-rules spec §六）", () => {
    it("面①：api/service 的 port 与各域 index 声明面零存储类型", () => {
        const offenders = walkTsFiles(SERVICE_ROOT).filter((f) => isDeclarationFace(relPosix(SERVICE_ROOT, f))).flatMap((f) => declarationFaceHits(readFileSync(f, "utf8")).map((h) => ({ f, h })));
        assert.deepEqual(
            offenders,
            [],
            `服务声明面（port 与域 index）出现存储类型名——存储收回核心内部后声明面只许服务接口与数据类型：\n${offenders.map((o) => formatHits("面①", relPosix(SERVICE_ROOT, o.f), [o.h])).join("\n")}`,
        );
    });

    it("面②：api/factory 不交付存储类型（返回类型 / 转出行 / 交付产物字段）", () => {
        const offenders = walkTsFiles(REGISTRY_ROOT).flatMap((f) => factoryHits(readFileSync(f, "utf8")).map((h) => ({ f, h })));
        assert.deepEqual(
            offenders,
            [],
            `工厂交付了存储类型（存储与登记表收回核心内部，裁决②；参数位置装配实参与核心内部值构造合法）：\n${offenders.map((o) => formatHits("面②", relPosix(REGISTRY_ROOT, o.f), [o.h])).join("\n")}`,
        );
    });

    it("面③：两端 runtime 契约字段零存储类型", () => {
        const offenders = CONTRACTS.flatMap((f) => contractHits(readFileSync(f, "utf8")).map((h) => ({ f, h })));
        assert.deepEqual(offenders, [], `运行时契约字段出现存储类型名（契约只留装配真正需要的字段，裁决④）：\n${offenders.map((o) => formatHits("面③", o.f, [o.h])).join("\n")}`);
    });

    it("面④：两端应用层零连接管理器引用（有状态连接对象不交应用——升级裁决 2026-12-11）", () => {
        const offenders = APP_FACE_ROOTS.flatMap((root) => walkAppFiles(root)).flatMap((f) => appFaceHits(readFileSync(f, "utf8")).map((h) => ({ f, h })));
        assert.deepEqual(
            offenders,
            [],
            `应用层出现有状态连接管理器 McpConnectionManager——连接面一律经核心 McpConfigService 成员（connect / connectUnconnected / serverStatuses / serverTools / closeAll）触达：\n${offenders.map((o) => formatHits("面④", relPosix(APP_FACE_ROOTS.find((root) => o.f.startsWith(root)) ?? o.f, o.f), [o.h])).join("\n")}`,
        );
    });

    it("守卫有牙（夹具）：面①声明面的存储类型被报出，impl 内部持有放行", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-store-not-exposed-"));
        try {
            mkdirSync(join(root, "foo/port"), { recursive: true });
            mkdirSync(join(root, "foo/impl"), { recursive: true });
            writeFileSync(join(root, "foo/index.ts"), `export type { SearchConfigStore } from "./port/x.port.js";\n`);
            writeFileSync(join(root, "foo/port/x.port.ts"), `export interface FooService { readonly store: SearchConfigStore; }\n`);
            writeFileSync(join(root, "foo/impl/x.service.ts"), `import type { SearchConfigStore } from "@/api/model/search/search-config-store.js";\nexport class FooServiceImpl { private readonly store: SearchConfigStore; }\n`);
            const files = walkTsFiles(root).filter((f) => isDeclarationFace(relPosix(root, f)));
            assert.deepEqual(files.map((f) => relPosix(root, f)).sort(), ["foo/index.ts", "foo/port/x.port.ts"], "impl 文件不在声明面——只有 index 与 port 进扫描面");
            const hits = files.flatMap((f) => declarationFaceHits(readFileSync(f, "utf8")));
            assert.deepEqual(hits.map((h) => h.name).sort(), ["SearchConfigStore", "SearchConfigStore"], "index 转出行与 port 字段标注两处必须红；impl 的 import 行不在扫描面");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具）：面②返回类型 / 转出行 / 交付字段红，import、值构造、装配实参放行", () => {
        const hits = (src: string) => factoryHits(src).map((h) => h.kind);
        assert.deepEqual(hits(`import { createSessionKkvService } from "@/internal/domain/repository/session-kkv/create-session-kkv-service.js";\nexport const SessionKkvServiceFactory = {\n    create({ conn }: { readonly conn: string }): SessionKkvService {\n        return createSessionKkvService(conn);\n    },\n} as const;\n`), ["return-type"], "工厂返回存储类型必须红");
        assert.deepEqual(hits(`export type { SessionKkvService } from "./session-kkv.port.js";\n`), ["export-from"], "桶转出 denylist 类型必须红");
        assert.deepEqual(hits(`interface RuntimeBundle {\n    readonly sessionKkv: SessionKkvService;\n}\nexport function build(): RuntimeBundle {\n    return { sessionKkv: undefined as unknown as SessionKkvService };\n}\n`), ["delivered-field"], "交付产物接口（返回位置引用的本文件 type 块）字段必须红");
        assert.deepEqual(hits(`import type { SessionKkvService } from "@/internal/domain/repository/session-kkv/port/session-kkv.port.js";\n`), [], "import 行放行——出现违规的是使用位置");
        assert.deepEqual(hits(`import { AbortRegistry } from "@/internal/domain/component/abort/abort-scope-registry.js";\nexport const CompactionFactory = {\n    createRunService(): CompactionRunService {\n        return new DefaultCompactionRunServiceImpl({ registry: new AbortRegistry() });\n    },\n} as const;\n`), [], "核心组合工厂内部值构造（裁决②）放行");
        assert.deepEqual(hits(`import type { TokenizerFamilyRegistry } from "@/internal/domain/repository/tokenizer/port/tokenizer-family-registry.port.js";\ninterface CreateCompactionServiceDeps {\n    readonly tokenCounters: TokenizerFamilyRegistry;\n}\nexport const CompactionFactory = {\n    createConditionsStore({ tokenCounters }: CreateCompactionServiceDeps): CompactionConditionsService {\n        return new DefaultCompactionConditionsService(tokenCounters);\n    },\n} as const;\n`), [], "装配实参（deps 接口字段，§4.2 家族 mount 定案）放行——deps 不在返回类型位置");
        assert.deepEqual(hits(`import type { SessionKkvService } from "@/internal/domain/repository/session-kkv/port/session-kkv.port.js";\nexport const VfsRuntimeFactory = {\n    createIoService({ conn, sessionKkv }: { readonly conn: string; readonly sessionKkv?: SessionKkvService }): VfsIoService {\n        return new DefaultVfsIoService(conn, sessionKkv);\n    },\n} as const;\n`), [], "参数位置（可选参数标注）放行");
    });

    it("守卫有牙（夹具）：面③契约字段红、换服务接口绿", () => {
        assert.deepEqual(contractHits(`import type { SearchConfigStore } from "@novel-master/core/model/search";\nexport interface Runtime {\n    readonly searchConfig: SearchConfigStore;\n}\n`).map((h) => h.name), ["SearchConfigStore"], "契约字段标注存储类型必须红");
        assert.deepEqual(contractHits(`import type { SearchConfigService } from "@novel-master/core/service/search";\nexport interface Runtime {\n    readonly searchConfig: SearchConfigService;\n}\n`), [], "换服务接口后放行");
    });

    it("守卫有牙（夹具）：面④应用层的连接管理器依赖（import 与字段标注）红，经服务成员绿", () => {
        assert.deepEqual(appFaceHits(`import type { McpConnectionManager } from "@novel-master/core/service/mcp";\nexport interface Slice {\n    readonly connectionManager: McpConnectionManager;\n}\n`).map((h) => h.kind), ["app-face", "app-face"], "应用层 import 与字段标注两处必须红");
        assert.deepEqual(appFaceHits(`import type { McpConfigService } from "@novel-master/core/service/mcp";\nexport interface Slice {\n    readonly mcpConfigRepo: McpConfigService;\n}\n`), [], "经核心服务成员的依赖放行");
    });
});
