/**
 * 构造参数整改守卫（核心包）——对象装配方案 docs/Iterations/object-wiring/spec.md 与负责人
 * 构造参数定稿（2026-12-12/13）。四条规则由共用引擎 ctor-form-lib.ts 执行，手机端守卫
 * （apps/mobile/__tests__/constructor-form-static-guard.test.ts）是同款引擎的第二实例，
 * 两端口径一致，不另立第二套说法：
 * ① 行表（api/registry/core-rows.ts 的 coreRows）行体 new 出的类，constructor 必须零参——
 *    依赖改取值属性（用的时候才取件），调用那一刻才知道的值（rootPath、tx、会话号）是方法参数；
 * ② 行体只许纯 new 形态：不许嵌套 new（new 的实参里又有 new）、不许把取件调用（CoreContainer.get /
 *    CoreServices.get / Services.get / 一切 .get(）的返回值直接作为 new 的实参、不许按参数现造
 *    （带参数的箭头体里 new——workplaceAt: (rootPath) => new DefaultWorkplaceService(
 *    new WorkplaceManager(rootPath)) 这种「行缓存一个函数、调用时按参数现造」不合规）；
 * ③ api/service 与 internal/domain/manager 下的类，constructor 参数类型里不许出现仓储类、
 *    取件口类型、事务取件口、连接类型、别的服务或管理器类——按参数类型的 import 来源目录判；
 *    本地 interface / type alias 收进去的 options 参数往里看一层（堵「options 走私依赖」，
 *    testHook 测试缝与 backfillBaseline 依赖都在此列）；构造参数默认值里现造 / 现取同红；
 * ④ internal/domain/manager 下的类只许行表 new：核心包 src 生产代码（剔除行表文件与测试）
 *    其它位置 new 管理器类即红——被别的文件 new 的管理器类必须登记成内部行
 *    （行名 = 类名小驼峰，行体 () => new 类()，构造函数清空）。桌面端已随 apps/desktop 移除
 *    （extraNewScanRoots 撤销）；手机端 src 不引核心包 internal，其自身的规则④由手机端守卫
 *    （apps/mobile/__tests__/constructor-form-static-guard.test.ts，同款引擎第二实例）管。
 *
 * 值对象与错误类放行清单（规则④）：只装调用数据、零依赖构造参数的类照旧在方法里现造，
 * 清单在下方 CORE_VALUE_OBJECT_ALLOWLIST，有名字、机械校验（ctorParamFindings 命中即清单红）；
 * 清单新增要过人（负责人批准），不许为了变绿往里塞带依赖的类。
 *
 * 与既有守卫的分工（互不重复计同一件事）：object-construction.test.ts 管模块级实例导出、
 * 换名转发、create 工厂三种出口写法；getter-pickup-only.test.ts 管取值属性方法体形态；
 * manager-no-connection.test.ts 管理器直连写法（.transaction( / new 仓储( / get("conn")）；
 * service-no-storage.test.ts 管 api/service 的存储触碰；本文件管「构造函数收了什么」与
 * 「行体 / 管理器由谁 new」。
 *
 * 现状红是预期的：行表按参数现造形态、带依赖构造参数的行类、服务/管理器带依赖构造参数、
 * 生产代码现造管理器类的清偿，由方案归属表各线并行进行（守卫与整改同时开跑）——收口时本
 * 守卫的真实树用例必须绿；牙口用例（夹具树跑同一套引擎）任何时刻都必须绿。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import type { EndConfig, RestrictedSource } from "./ctor-form-lib.js";
import { scanAllowlist, scanEnd } from "./ctor-form-lib.js";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

/** 规则③的受限 import 来源（核心包口径：按解析后的相对路径判目录；family 见引擎说明）。 */
const CORE_RESTRICTED: RestrictedSource[] = [
    { kind: "仓储类", family: "storage", matchesRel: (rel) => rel.startsWith("internal/domain/repository/") },
    { kind: "管理器类", family: "object", matchesRel: (rel) => rel.startsWith("internal/domain/manager/") },
    { kind: "服务类", family: "object", matchesRel: (rel) => rel.startsWith("api/service/") },
    { kind: "连接、事务取件口", family: "storage", matchesRel: (rel) => rel.startsWith("internal/infra/tdbc/") },
    { kind: "取件口", family: "storage", matchesRel: (rel) => rel === "api/registry/core-container.ts" || rel === "api/registry/core-services.ts" || rel.startsWith("api/common/registry/") },
];

/**
 * 规则④值对象与错误类放行清单（有名字；新增要过人——负责人批准后才许加，引擎会机械校验
 * 「清单条目必须零依赖构造参数」）。只装调用数据、在方法里按调用现造的类不属托管对象：
 * ChatAgentSession（装会话号）、EphemeralOverlayAgentSession 是负责人点名的形态先例；其余条目
 * 逐个按「构造参数只收数据、不收仓储/取件口/事务/连接/服务/管理器」机械核验后列入（见交付说明的
 * 清单逐条对照）。MutatingPathRestoreCompositeError 随会话通道删除从清单移除（类已不存在）。
 */
const CORE_VALUE_OBJECT_ALLOWLIST: string[] = ["ChatAgentSession", "EphemeralOverlayAgentSession"];

const CORE_REAL_CONFIG: EndConfig = {
    end: "核心包",
    srcRoot: SRC_ROOT,
    rowTables: [{ abs: join(SRC_ROOT, "api/registry/core-rows.ts"), objectName: "coreRows" }],
    serviceDirs: ["api/service"],
    managerDirs: ["internal/domain/manager"],
    restricted: CORE_RESTRICTED,
    allowlist: CORE_VALUE_OBJECT_ALLOWLIST,
};

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-ctor-form-core-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function reportOf(violations: Array<{ rule: string; rel: string; line: number; what: string }>): string {
    return violations.map((v) => `${v.rule} ${v.rel}:${v.line} ${v.what}`).sort().join("\n");
}

describe("构造参数整改守卫（核心包：行表行体 / 构造函数参数 / 管理器托管）", () => {
    it("真实树：四条规则 + 放行清单自检零违规（无账本；并行清偿中此刻红是预期的，收口必须清零）", () => {
        const { violations, rowCount, rowNewClassCount, managerClassCount } = scanEnd(CORE_REAL_CONFIG);
        // 解析器自检：行数、行体 new 的类数、管理器类数低于下限即解析失效红，不会静默空扫。
        assert.ok(rowCount >= 50, `行表至少应解析出 50 行（实际 ${rowCount}）——解析器失效时红`);
        assert.ok(rowNewClassCount >= 40, `行表行体至少应 new 出 40 个类（实际 ${rowNewClassCount}）——解析器失效时红`);
        // 下限 77（2026-12-28 重校）：manager/tokenizer 六个管理器随真分词器退役、
        // SessionFilesManager / MessageFloorOps / MessageTranscriptEffectsManager 三个转发壳
        // 管理器删除（后者压缩到指定消息收进 CompactionOps.compactAtMessage），实际类数 79；
        // 本断言只钉解析器不空扫，不是违规基线。
        assert.ok(managerClassCount >= 77, `internal/domain/manager 至少应声明 77 个类（实际 ${managerClassCount}）——解析器失效时红`);
        assert.equal(
            violations.length,
            0,
            `核心包构造参数整改违规 ${violations.length} 处（并行清偿中，收口必须清零）：\n${reportOf(violations)}\n` +
                "——改法按负责人定稿：行体只写 名字: () => new 类()；行类构造函数清空，依赖改取值属性、调用期数据改方法参数；" +
                "服务/管理器构造参数类型里的仓储/取件口/事务/连接/服务/管理器改取值属性（options 里的 testHook、backfillBaseline 一并改）；" +
                "生产代码不 new 管理器类——登记成内部行（行名=类名小驼峰）后经行取；无生产使用方的类连注释一起删",
        );
    });

    it("放行清单自检：三条规则答不了的值对象清单人名即红", () => {
        const violations = scanAllowlist(CORE_REAL_CONFIG);
        assert.equal(violations.length, 0, `放行清单本身不合格：\n${reportOf(violations)}\n——清单条目必须是管理器目录下零依赖构造参数的值对象/错误类，新增要过人`);
    });

    it("守卫有牙（夹具）：①②③④的反例各被抓到，无参行类、数据参数服务与放行清单值对象各放行", () => {
        const root = fixtureRoot({
            // 行表：正例 okRow（无参构造的行类）放行；三个反例行各踩一条
            "api/registry/core-rows.ts": [
                'import { CoreContainer } from "@/api/registry/core-container.js";',
                'import { GoodRow } from "@/api/service/good/impl/good-row.service.js";',
                'import { Made } from "@/api/service/bad/impl/made.service.js";',
                'import { Outer } from "@/internal/domain/manager/m/m.manager.js";',
                'import { Inner } from "@/internal/domain/manager/m/m.manager.js";',
                'import { Pickuped } from "@/internal/domain/manager/m/m.manager.js";',
                "export const coreRows = {",
                "    okRow: () => new GoodRow(),",
                "    nestedRow: () => new Outer(new Inner()),",
                '    pickupRow: () => new Pickuped(CoreContainer.get("conn")),',
                "    paramMadeRow: (rootPath: string) => new Made(rootPath),",
                "};",
            ].join("\n"),
            "api/registry/core-container.ts": 'export const CoreContainer = { get(name: string): unknown { return undefined; } };\n',
            // ① 正例：无参构造的行类放行
            "api/service/good/impl/good-row.service.ts": "export class GoodRow {}\n",
            // ① 反例：行表 new 出的类带构造参数
            "api/service/bad/impl/made.service.ts": "export class Made { constructor(rootPath: string) {} }\n",
            // ③ 正例：服务构造参数只收数据（string）放行；③ 反例在 manager 树
            "api/service/clean/impl/clean.service.ts": "export class CleanService { constructor(id: string) {} }\n",
            // Outer/Inner/Pickuped 供行表嵌套/取件反例引用；OptionsManager 是「options 走私依赖」反例
            "internal/domain/manager/m/m.manager.ts": [
                'import type { ThingRepository } from "@/internal/domain/repository/x/impl/thing.repository.js";',
                "export class Outer {}",
                "export class Inner {}",
                "export class Pickuped {}",
                "export class OptionsManager { constructor(opts: MadeDeps) {} }",
                "interface MadeDeps { baseline: ThingRepository; count: number }",
            ].join("\n"),
            // ③ 反例：仓储类参数、事务取件口参数、参数默认值现取
            "internal/domain/manager/d/dirty.manager.ts": [
                'import { CoreContainer } from "@/api/registry/core-container.js";',
                'import { ThingRepository } from "@/internal/domain/repository/x/impl/thing.repository.js";',
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                "export class RepoParamManager { constructor(repo: ThingRepository) {} }",
                "export class TxParamManager { constructor(tx: TxRepositories) {} }",
                'export class DefaultValueManager { constructor(private conn = CoreContainer.get("conn")) {} }',
            ].join("\n"),
            "internal/domain/repository/x/impl/thing.repository.ts": "export class ThingRepository {}\n",
            "internal/infra/tdbc/ports/repository-manager.port.ts": "export interface TxRepositories { get(): unknown; }\n",
            // ④ 反例：生产代码 new 管理器类
            "internal/domain/manager/agent/agent-runner.manager.ts": "export class AgentRunnerManager {}\n",
            "api/service/agent/impl/uses-runner.service.ts": [
                'import { AgentRunnerManager } from "@/internal/domain/manager/agent/agent-runner.manager.js";',
                "export class UsesRunner { make(): void { const r = new AgentRunnerManager(); void r; } }",
            ].join("\n"),
            // ④ 正例：值对象进放行清单，生产里按调用现造放行
            "internal/domain/manager/vo/session-value.manager.ts": "export class SessionValue { constructor(readonly id: string) {} }\n",
            "api/service/vo/impl/vo-user.service.ts": [
                'import { SessionValue } from "@/internal/domain/manager/vo/session-value.manager.js";',
                'export class VoUser { make(): SessionValue { return new SessionValue("a"); } }',
            ].join("\n"),
        });
        const config: EndConfig = {
            end: "核心包（夹具）",
            srcRoot: root,
            rowTables: [{ abs: join(root, "api/registry/core-rows.ts"), objectName: "coreRows" }],
            serviceDirs: ["api/service"],
            managerDirs: ["internal/domain/manager"],
            restricted: CORE_RESTRICTED,
            allowlist: ["SessionValue"],
        };
        try {
            const { violations } = scanEnd(config);
            // 牙口逐条：①②③④各一个必须被抓到的反例
            assert.ok(violations.some((v) => v.rule === "①行表类构造参数" && v.what.startsWith("Made：")), "规则①反例（行表 new 出的类带构造参数）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "②行体嵌套new" && v.what.startsWith("nestedRow：")), "规则②反例（行体嵌套 new 甲(new 乙)）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "②行体取件进构造" && v.what.startsWith("pickupRow：")), "规则②反例（取件调用直接作为 new 实参）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "②行体按参数现造" && v.what === "paramMadeRow"), "规则②反例（行体按参数现造）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "③构造参数类型·仓储类" && v.what.startsWith("RepoParamManager：")), "规则③反例（构造参数类型是仓储类）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "③构造参数类型·仓储类" && v.what.startsWith("OptionsManager：")), "规则③反例（options 形状走私仓储依赖）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "③构造参数类型·连接、事务取件口" && v.what.startsWith("TxParamManager：")), "规则③反例（构造参数类型是事务取件口）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "③构造参数默认值现取" && v.what.startsWith("DefaultValueManager：")), "规则③反例（构造参数默认值现取）必须被抓到");
            assert.ok(violations.some((v) => v.rule === "④生产代码new管理器类" && v.what === "new AgentRunnerManager(…)"), "规则④反例（生产代码 new 管理器类）必须被抓到");
            // 正例：无参构造的行类、数据参数服务、放行清单值对象各放行
            assert.ok(!violations.some((v) => v.what.includes("GoodRow")), "规则①正例（无参构造的行类）必须放行");
            assert.ok(!violations.some((v) => v.what.startsWith("CleanService：")), "规则③正例（构造参数只收数据的服务）必须放行");
            assert.ok(!violations.some((v) => v.rule === "④生产代码new管理器类" && v.what.includes("SessionValue")), "规则④正例（放行清单里的值对象按调用现造）必须放行");
            // 全量对照：夹具树九处违规一个不漏、一个不多
            assert.deepEqual(
                reportOf(violations),
                [
                    "②行体嵌套new api/registry/core-rows.ts:9 nestedRow：new Outer(… new …)",
                    "②行体取件进构造 api/registry/core-rows.ts:10 pickupRow：new Pickuped(CoreContainer.get(\"conn\"))",
                    "②行体按参数现造 api/registry/core-rows.ts:11 paramMadeRow",
                    "①行表类构造参数 api/service/bad/impl/made.service.ts:1 Made：constructor(rootPath: string)",
                    "③构造参数类型·仓储类 internal/domain/manager/d/dirty.manager.ts:4 RepoParamManager：constructor(… repo: ThingRepository)",
                    "③构造参数类型·连接、事务取件口 internal/domain/manager/d/dirty.manager.ts:5 TxParamManager：constructor(… tx: TxRepositories)",
                    "③构造参数默认值现取 internal/domain/manager/d/dirty.manager.ts:6 DefaultValueManager：constructor(… private conn = CoreContainer.get(\"conn\"))",
                    "③构造参数类型·仓储类 internal/domain/manager/m/m.manager.ts:5 OptionsManager：constructor(… opts: MadeDeps)",
                    "④生产代码new管理器类 api/service/agent/impl/uses-runner.service.ts:2 new AgentRunnerManager(…)",
                ].sort().join("\n"),
                "四条规则的反例各能被抓出，合法形态（无参行类、数据参数、清单值对象）一个不误报",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("放行清单有牙（夹具）：往清单塞带依赖构造参数的类，清单校验必红（清单新增要过人）", () => {
        const root = fixtureRoot({
            "internal/domain/manager/d/dirty.manager.ts": [
                'import { ThingRepository } from "@/internal/domain/repository/x/impl/thing.repository.js";',
                "export class RepoParamManager { constructor(repo: ThingRepository) {} }",
            ].join("\n"),
            "internal/domain/repository/x/impl/thing.repository.ts": "export class ThingRepository {}\n",
        });
        const config: EndConfig = {
            end: "核心包（夹具）",
            srcRoot: root,
            rowTables: [],
            serviceDirs: ["api/service"],
            managerDirs: ["internal/domain/manager"],
            restricted: CORE_RESTRICTED,
            allowlist: ["RepoParamManager"],
        };
        try {
            const violations = scanAllowlist(config);
            assert.deepEqual(
                violations.map((v) => v.rule),
                ["④放行清单条目带依赖构造参数"],
                "清单条目带依赖构造参数必须被清单自检抓到——不许往放行清单里塞带依赖的类",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
