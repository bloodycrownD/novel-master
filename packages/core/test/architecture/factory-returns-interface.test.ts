/**
 * 装配集合存储名单守卫（di 方案 §守卫对照表「factory-returns-interface.test.ts」行）。
 *
 * 原来查什么：api/factory/** 的函数/方法返回类型标注命中「管理器/仓储实现类 denylist」
 * 即红（service-rules spec §六 G-D——工厂只返回服务接口，管理器类不许出现在工厂返回
 * 类型上）。di 登记表落地后工厂层退役（api/factory 目录并存期冻结、Step 6 删除），行体
 * 返回的是实例、类型由 CoreSet 约束，旧检查对象随工厂消失。
 * 现在查什么：守卫改盯 CoreSet 本身——CoreEntries 与 CoreRows 各成员的类型标注（含
 * chatBundle 这类嵌套成员）命中「存储类名单（9 个）」即红；CoreContainerRows 内部行应用取不到，不在判定范围。这是对照表指定的替换牙口，
 * 强度不减：装配集合交付的只许服务端口/门面/数据类型，九个核心内部存储类型一个不许上表。
 *
 * denylist 9 名（spec §六 G-E 行逐名，与 store-not-exposed.test.ts 的 STORE_DENYLIST
 * 同源双守卫）：SearchConfigStore / McpConfigStore / CompactionConditionsStore /
 * AgentAbortRegistry / AgentStreamRegistry / AbortRegistry / TokenizerFamilyRegistry /
 * ChatAnnotateDraftStore / SessionKkvService。按完整标识符精确比对——`AgentStreamRegistryPort`
 * 这类 Port 后缀端口面与名单名是两回事，不命中。
 *
 * 收集器先剥注释（等长空格替换保行号），再逐成员行抽类型标注里的标识符比名单；
 * 覆盖断言钉住解析出的成员数（真实文件改名/清空时红，不会静默空扫）。夹具用例以
 * 内容注入跑同一收集器证明守卫有牙。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const CORE_SET_PORT_PATH = join(import.meta.dirname, "../../src/api/registry/core-set.port.ts");

/** 存储类名单 9 名（spec §六 G-E 行逐名；与 store-not-exposed.test.ts 的 STORE_DENYLIST 同源）。 */
const STORE_DENYLIST = new Set(["SearchConfigStore", "McpConfigStore", "CompactionConditionsStore", "AgentAbortRegistry", "AgentStreamRegistry", "AbortRegistry", "TokenizerFamilyRegistry", "ChatAnnotateDraftStore", "SessionKkvService"]);

interface MemberHit { member: string; typeName: string; line: number }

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

/** 接口块截取：`export interface <名> {` 起花括号配平到收口 `}`。 */
function interfaceBlock(stripped: string, ifaceName: string): { body: string; bodyStartLine: number } {
    const head = stripped.indexOf(`export interface ${ifaceName} {`);
    assert.ok(head !== -1, `core-set.port.ts 必须声明 export interface ${ifaceName}（文件被改名/结构重组时本守卫红，不会静默空扫）`);
    const open = stripped.indexOf("{", head);
    let depth = 0;
    let end = stripped.length;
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
    return { body: stripped.slice(open + 1, end), bodyStartLine: stripped.slice(0, open).split("\n").length };
}

/** 收集器：CoreEntries 与 CoreRows 各成员行的类型标注标识符比名单，命中即违规（嵌套成员同口径——chatBundle 内层字段也是装配集合的交付面）。CoreContainerRows 是内部行（应用取不到，见 core-set.port.ts），其实现类（chatAnnotateDraftStore: ChatAnnotateDraftStore）不在公开面，不参与名单判定；memberCount 仍计三张表成员防解析空扫。 */
function coreSetDenylistHits(content: string): { hits: MemberHit[]; memberCount: number } {
    const stripped = stripComments(content);
    const hits: MemberHit[] = [];
    let memberCount = 0;
    for (const ifaceName of ["CoreEntries", "CoreRows", "CoreContainerRows"]) {
        const { body, bodyStartLine } = interfaceBlock(stripped, ifaceName);
        for (const [index, line] of body.split("\n").entries()) {
            const m = /^\s*readonly\s+([A-Za-z_]\w*)\??\s*:\s*(.+?)\s*;?\s*$/.exec(line);
            if (m == null) continue;
            memberCount += 1;
            if (ifaceName === "CoreContainerRows") continue;
            for (const token of m[2].match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
                if (STORE_DENYLIST.has(token)) hits.push({ member: m[1], typeName: token, line: bodyStartLine + index });
            }
        }
    }
    return { hits, memberCount };
}

describe("CoreSet 存储名单守卫（di 对照表：工厂返回接口守卫的替换牙口）", () => {
    it("CoreEntries/CoreRows/CoreContainerRows 各成员类型零存储名单命中", () => {
        const { hits, memberCount } = coreSetDenylistHits(readFileSync(CORE_SET_PORT_PATH, "utf8"));
        assert.ok(memberCount >= 35, `CoreEntries/CoreRows 至少应解析出 35 个成员（实际 ${memberCount}）——解析器失效时红，不会静默放行`);
        assert.deepEqual(
            hits,
            [],
            `装配集合成员类型命中存储类名单——存储收回核心内部后 CoreSet 只许服务端口/门面/数据类型：\n${hits.map((h) => `core-set.port.ts:${h.line} 成员 ${h.member} -> ${h.typeName}`).join("\n")}\n——成员类型改服务端口或按 G-E 名单改名（SessionKkvService 归位 repo port 的成员随行表「内部会话键值服务」另立类型）`,
        );
    });

    it("守卫有牙（夹具）：成员标注命中名单红，Port 后缀端口与数据类型放行", () => {
        const hits = coreSetDenylistHits(
            [
                "export interface CoreEntries {",
                "    readonly skspDb: SecretStore;",
                "    readonly agentTurnExtras?: { readonly streamRegistry: AgentStreamRegistryPort };",
                "}",
                "export interface CoreRows {",
                "    readonly kkv: KkvService;",
                "    readonly searchConfig: SearchConfigStore;",
                "    readonly agentStreamRegistry: AgentStreamRegistry;",
                "    readonly mcp: McpRuntimeSeams;",
                "}",
                "export interface CoreContainerRows {",
                "    readonly sessionKkv: SessionKkvService;",
                "}",
            ].join("\n"),
        ).hits;
        assert.deepEqual(
            hits.map((h) => `${h.member}->${h.typeName}`).sort(),
            ["agentStreamRegistry->AgentStreamRegistry", "searchConfig->SearchConfigStore"],
            "公开面（CoreEntries/CoreRows）成员标注命中存储名单（显式名与名单名整字）必须红；CoreContainerRows 内部行应用取不到，可写实现类；SecretStore 平台端口、Port 后缀端口面与数据类型放行",
        );
    });

    it("内部行应用取不到：CoreContainerRows 的行不列在 CoreRows，CoreServices 取件口的名字范围不含它们", () => {
        const port = readFileSync(CORE_SET_PORT_PATH, "utf8").replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "));
        const members = (ifaceName: string): string[] =>
            ((interfaceBlock(port, ifaceName).body.match(/^\s*readonly\s+([A-Za-z_]\w*)\??\s*:/gm) ?? []).map(m => /readonly\s+(\w+)/.exec(m)![1]));
        const internal = members("CoreContainerRows");
        const publicRows = members("CoreRows");
        assert.ok(internal.length > 0, "CoreContainerRows 至少应解析出一个成员（解析器失效时红，不会静默放行）");
        assert.deepEqual(
            internal.filter(name => publicRows.includes(name)),
            [],
            "内部行同时列在 CoreRows——应用就能按名字取到它",
        );
        const handle = readFileSync(join(import.meta.dirname, "../../src/api/registry/core-services.ts"), "utf8");
        const scope = "keyof CoreRows | keyof CoreEntries";
        assert.match(handle, new RegExp(`get<[^>]*extends ${scope.replace(/[|]/g, "\\|")}>`), `CoreServices 的 get 名字范围必须是 ${scope}`);
        assert.match(handle, new RegExp(`register<[^>]*extends ${scope.replace(/[|]/g, "\\|")}>`), `CoreServices 的 register 名字范围必须是 ${scope}`);
        assert.doesNotMatch(handle, /(get|register)<[^>]*keyof CoreSet\b/, "取件口不得放宽到 keyof CoreSet（含内部行）");
    });
});
