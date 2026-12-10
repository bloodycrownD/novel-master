/**
 * 工厂返回接口守卫（docs/Iterations/service-rules spec §六 G-D、验收 A4）。
 *
 * api/factory/** 的函数/方法返回类型标注命中「管理器/仓储实现类 denylist」即红；
 * 返回服务接口/端口/数据类型 → 绿（工厂只返回服务接口，管理器类不出现在返回类型上）。
 *
 * denylist 按 §5.4 表生成：11 个显式类名 + `*Manager` 后缀通配（单条 *Manager 快查
 * 正则测不住 majority 改型对象，显式名兜住非 Manager 后缀的实现类）；
 * `DefaultProviderService` / `DefaultWorkplaceService` 等服务门面不入 denylist
 * （门面是应用侧交付物，§5.2 / 裁决 Q15）。
 *
 * 收集器先抹字符串字面量再剥注释（等长保换行、行号不漂），然后扫「`): 返回类型`」
 * 标注——多行签名、接口方法签名、箭头函数、`Promise<X>` 泛型容器内的标识符都覆盖；
 * 参数位置的类型标注（如平台驱动端口 `SecretStore`）不在返回位置，天然不扫。
 * 夹具用例往临时目录写同一形态的树跑同一套收集器证明守卫有牙
 * （api-factory-layout / service-layer-boundary 同款做法——不往真实 api/factory
 * 写临时文件，避免并行开发互踩真实目录）。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

const FACTORY_ROOT = resolve(import.meta.dirname, "../../src/api/factory");

/** §5.4 表显式类名（非 Manager 后缀的实现类/存储类兜底）。 */
const EXPLICIT_DENYLIST = new Set([
    "DefaultAgentRunner",
    "FileAgentDefinitionRepository",
    "AgentAbortRegistry",
    "AgentStreamRegistry",
    "DefaultMessageCheckpointService",
    "DefaultMessageRollbackService",
    "DefaultModelRetryPolicyService",
    "SearchConfigStore",
    "CompactionConditionsStore",
    "SkillsManager",
    "WorkplaceManager",
]);

interface ReturnTypeHit {
    file: string;
    line: number;
    typeName: string;
}

const blankOut = (s: string): string => s.replace(/[^\n]/g, " ");

function stripStrings(src: string): string {
    return src
        .replace(/`(?:[^`\\]|\\[\s\S])*`/g, blankOut)
        .replace(/"(?:[^"\\\n]|\\[\s\S])*"/g, blankOut)
        .replace(/'(?:[^'\\\n]|\\[\s\S])*'/g, blankOut);
}

function stripComments(src: string): string {
    let out = "";
    let i = 0;
    while (i < src.length) {
        if (src[i] === "/" && src[i + 1] === "*") {
            const stop = src.indexOf("*/", i + 2) === -1 ? src.length : src.indexOf("*/", i + 2) + 2;
            for (let j = i; j < stop; j++) out += src[j] === "\n" ? "\n" : " ";
            i = stop;
            continue;
        }
        if (src[i] === "/" && src[i + 1] === "/") {
            const stop = src.indexOf("\n", i) === -1 ? src.length : src.indexOf("\n", i);
            for (let j = i; j < stop; j++) out += " ";
            i = stop;
            continue;
        }
        out += src[i++];
    }
    return out;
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

/** 「): 返回类型」标注：类型表达式截到函数体 `{`、签名 `;` 或箭头 `=>`。 */
const RETURN_TYPE_RE = /\)\s*:\s*([^;{=]+?)(?=\s*(?:\{|;|=>))/g;

/** denylist 判定：显式名单直查 + `*Manager` 后缀通配。 */
const isDenied = (typeName: string): boolean => EXPLICIT_DENYLIST.has(typeName) || typeName.endsWith("Manager");

/** G-D 的收集器：全 factory 树扫返回类型标注，报 denylist 命中。 */
function collectDenylistHits(factoryDir: string): ReturnTypeHit[] {
    const hits: ReturnTypeHit[] = [];
    for (const path of walkTsFiles(factoryDir)) {
        const source = stripComments(stripStrings(readFileSync(path, "utf8")));
        for (const m of source.matchAll(RETURN_TYPE_RE)) {
            const line = source.slice(0, m.index).split("\n").length;
            for (const token of m[1].match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
                if (isDenied(token)) hits.push({ file: path, line, typeName: token });
            }
        }
    }
    return hits;
}

describe("G-D 工厂返回接口守卫", () => {
    it("api/factory/** 的返回类型标识符全部避开管理器/仓储实现类 denylist（§5.4 表 + *Manager 后缀）", () => {
        const hits = collectDenylistHits(FACTORY_ROOT);
        assert.deepEqual(
            hits,
            [],
            `api/factory 出现返回管理器/实现类的工厂成员：\n${hits.map((h) => `${h.file}:${h.line} -> ${h.typeName}`).join("\n")}\n——返回标注改服务端口/接口（§5.4），管理器类不出现在工厂返回类型上`,
        );
    });

    it("守卫有牙（夹具）：显式名单与 *Manager 后缀的返回类型被报出，服务接口/门面/Promise 容器放行", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-factory-returns-"));
        try {
            const factory = join(root, "factory");
            mkdirSync(factory, { recursive: true });
            writeFileSync(
                join(factory, "red.fixture.ts"),
                [
                    "export const RedFactory = {",
                    "    createX(): DefaultAgentRunner { return null as never; },",
                    "    createY(): SessionStreamUnitManager { return null as never; },",
                    "    createZ(deps: Deps): SearchConfigStore { return null as never; },",
                    "    createW(): Promise<WorkplaceManager> { return null as never; },",
                    "};",
                ].join("\n"),
            );
            writeFileSync(
                join(factory, "green.fixture.ts"),
                [
                    "export const GreenFactory = {",
                    "    createA(): AgentRunnerPort { return null as never; },",
                    "    createB(): DefaultProviderService { return null as never; },",
                    "    createC(deps: Deps): Promise<ChatServiceBundle> { return null as never; },",
                    "};",
                ].join("\n"),
            );
            const hits = collectDenylistHits(factory);
            assert.deepEqual(
                hits.map((h) => h.typeName).sort(),
                ["DefaultAgentRunner", "SearchConfigStore", "SessionStreamUnitManager", "WorkplaceManager"],
                "显式名单、*Manager 后缀、多行签名与 Promise 容器内的管理器类型都必须被报出",
            );
            const greenHit = hits.filter((h) => h.file.endsWith("green.fixture.ts"));
            assert.deepEqual(greenHit, [], "服务接口、服务门面与数据类型放行");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
