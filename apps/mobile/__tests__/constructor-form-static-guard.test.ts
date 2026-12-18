/**
 * 构造参数整改静态守卫（手机端）——对象装配方案 docs/Iterations/object-wiring/spec.md 与
 * 负责人构造参数定稿（2026-12-12/13）。四条规则由共用引擎
 * packages/core/test/architecture/ctor-form-lib.ts 执行，核心包守卫
 * （packages/core/test/architecture/constructor-form.test.ts）是同款引擎的另一实例，
 * 两端口径一致，不另立第二套说法：
 * ① 行表（lib/container/index.ts 的 rows）行体 new 出的类，constructor 必须零参——依赖改
 *    取值属性 Container.get(行名)（用的时候才取件），调用那一刻才知道的值是方法参数；
 * ② 行体只许纯 new 形态：不许嵌套 new（new 的实参里又有 new）、不许把取件调用（Container.get /
 *    CoreServices.get / 一切 .get(，含行体自带的 get 形参）的返回值直接作为 new 的实参、
 *    不许按参数现造（带参数的箭头体里 new 对象）；纯转发行（get => CoreServices.get('x')）
 *    不 new，不在本规则命中面（registry-rows.test.ts 的 FORWARD_ROW_PATTERN 同口径）；
 * ③ lib/service 与 lib/manager 下的类，constructor 参数类型里不许出现仓储类、取件口类型、
 *    事务取件口、连接类型、别的服务或管理器类——按参数类型的 import 来源目录判（lib 三层
 *    按解析后的相对路径；@novel-master/core 跨包说明符按原文：registry 取件口、service/*
 *    服务出口、common 里的引擎三类型 LazyRegistry / RegistryAccessor / RegistryRow）；
 *    本地 interface / type alias 收进去的 options 参数往里看一层（堵「options 走私依赖」）；
 *    构造参数默认值里现造 / 现取同红；
 * ④ lib/manager 下的类只许行表 new：手机端 src 生产代码（剔除行表文件与测试）其它位置
 *    new 管理器类即红——被别的文件 new 的管理器类必须登记成内部行（行名 = 类名小驼峰，
 *    行体 () => new 类()，构造函数清空）。
 *
 * 值对象与错误类放行清单（规则④）：只装调用数据、零依赖构造参数的类照旧在方法里现造，
 * 清单在下方 MOBILE_VALUE_OBJECT_ALLOWLIST，有名字、引擎机械校验（命中依赖构造参数即清单红）；
 * 清单新增要过人（负责人批准），不许为了变绿往里塞带依赖的类。
 *
 * 与既有手机端守卫的分工（互不重复计同一件事）：object-construction-static-guard.test.ts 管
 * 模块级实例导出、换名转发、工厂函数三种出口写法；accessor-getter-static-guard.test.ts 管
 * 取值属性方法体形态；registry-rows.test.ts 管行工厂副作用与防重入；chat-sessions-static-guard
 * 等业务静态守卫管各自的面；本文件管「构造函数收了什么」与「行体 / 管理器由谁 new」。
 *
 * 现状红是预期的：手机端三层（服务三片、仓储与管理器、同层依赖整改）与守卫并行改造中——
 * 收口时本守卫的真实树用例必须绿；牙口用例（夹具树跑同一套引擎）任何时刻都必须绿。
 */
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'fs';
import {tmpdir} from 'os';
import {dirname, join} from 'path';
import {describe, expect, it} from '@jest/globals';

// 共用引擎在 packages/core/test 下（不在 mobile tsconfig 文件清单内），走 require 引入避开 TS6307；
// 下面按引擎公开面做本地结构类型声明，保持配置与结果断言仍有类型约束。
type RestrictedSource = {
    kind: string;
    family: 'storage' | 'object';
    matchesRel?: (rel: string) => boolean;
    matchesSpec?: (spec: string, names: string[]) => boolean;
};

type EndConfig = {
    end: string;
    srcRoot: string;
    rowTables: Array<{abs: string; objectName: string}>;
    serviceDirs: string[];
    managerDirs: string[];
    restricted: RestrictedSource[];
    allowlist: string[];
};

type Violation = {rule: string; rel: string; line: number; what: string; why: string};

type CtorFormLib = {
    scanAllowlist: (config: EndConfig) => Violation[];
    scanEnd: (config: EndConfig) => {
        violations: Violation[];
        rowCount: number;
        rowNewClassCount: number;
        managerClassCount: number;
    };
};

const {scanAllowlist, scanEnd} = require('../../../packages/core/test/architecture/ctor-form-lib') as CtorFormLib;

const MOBILE_ROOT = join(__dirname, '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');

/** 规则③的受限 import 来源（手机端口径：lib 三层按解析后的相对路径，core 跨包按说明符原文；family 见引擎说明）。 */
const MOBILE_RESTRICTED: RestrictedSource[] = [
    {kind: '仓储类', family: 'storage', matchesRel: (rel) => rel.startsWith('lib/repository/')},
    {kind: '管理器类', family: 'object', matchesRel: (rel) => rel.startsWith('lib/manager/')},
    {kind: '取件口', family: 'storage', matchesRel: (rel) => rel === 'lib/container/index.ts'},
    {kind: '服务类', family: 'object', matchesRel: (rel) => rel.startsWith('lib/service/')},
    {kind: '核心包取件口', family: 'storage', matchesSpec: (spec) => spec === '@novel-master/core/registry'},
    {kind: '核心包服务出口', family: 'object', matchesSpec: (spec) => spec.startsWith('@novel-master/core/service/')},
    {kind: '核心包取件引擎类型', family: 'storage', matchesSpec: (spec, names) => spec === '@novel-master/core/common' && names.some((n) => ['LazyRegistry', 'RegistryAccessor', 'RegistryRow'].includes(n))},
];

/**
 * 规则④值对象与错误类放行清单（有名字；新增要过人——负责人批准后才许加，引擎会机械校验
 * 「清单条目必须零依赖构造参数」）。手机端 lib/manager 下按「构造参数只收数据、不收仓储/
 * 取件口/事务/连接/服务/管理器」机械核验后列入（见交付说明的清单逐条对照）。
 */
const MOBILE_VALUE_OBJECT_ALLOWLIST: string[] = [];

const MOBILE_REAL_CONFIG: EndConfig = {
    end: '手机端',
    srcRoot: SRC_ROOT,
    rowTables: [{abs: join(SRC_ROOT, 'lib/container/index.ts'), objectName: 'rows'}],
    serviceDirs: ['lib/service'],
    managerDirs: ['lib/manager'],
    restricted: MOBILE_RESTRICTED,
    allowlist: MOBILE_VALUE_OBJECT_ALLOWLIST,
};

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'nm-ctor-form-mobile-'));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), {recursive: true});
        writeFileSync(full, src);
    }
    return root;
}

function reportOf(violations: Array<{rule: string; rel: string; line: number; what: string}>): string {
    return violations.map((v) => `${v.rule} ${v.rel}:${v.line} ${v.what}`).sort().join('\n');
}

describe('构造参数整改静态守卫（手机端：行表行体 / 构造函数参数 / 管理器托管）', () => {
    it('真实树：四条规则 + 放行清单自检零违规（无账本；并行清偿中此刻红是预期的，收口必须清零）', () => {
        const {violations, rowCount, rowNewClassCount, managerClassCount} = scanEnd(MOBILE_REAL_CONFIG);
        // 解析器自检：行数、行体 new 的类数、管理器类数低于下限即解析失效红，不会静默空扫。
        expect(rowCount).toBeGreaterThanOrEqual(50);
        expect(rowNewClassCount).toBeGreaterThanOrEqual(40);
        expect(managerClassCount).toBeGreaterThanOrEqual(8);
        if (violations.length > 0) {
            // eslint-disable-next-line no-console
            console.error(`构造参数整改守卫命中 ${violations.length} 处：\n${reportOf(violations)}`);
        }
        expect(violations).toEqual([]);
    });

    it('放行清单自检：清单条目必须真是管理器目录下零依赖构造参数的值对象/错误类', () => {
        expect(scanAllowlist(MOBILE_REAL_CONFIG)).toEqual([]);
    });

    it('守卫有牙（夹具）：①②③④的反例各被抓到，无参行类、数据参数管理器与放行清单值对象各放行', () => {
        const root = fixtureRoot({
            // 行表：正例 okRow（无参构造的行类）放行；三个反例行各踩一条
            'lib/container/index.ts': [
                "import { GoodRow } from '@/lib/service/good/impl/good-row.service';",
                "import { Made } from '@/lib/service/bad/impl/made.service';",
                "import { Outer } from '@/lib/manager/m/m.manager';",
                "import { Inner } from '@/lib/manager/m/m.manager';",
                "import { Pickuped } from '@/lib/manager/m/m.manager';",
                'export type ServiceAccessor = { get(name: string): unknown };',
                'const Container = { get(name: string): unknown { return undefined; } };',
                'const rows = {',
                "    okRow: () => new GoodRow(),",
                "    nestedRow: () => new Outer(new Inner()),",
                "    pickupRow: () => new Pickuped(Container.get('conn')),",
                "    madeRow: (rootPath: string) => new Made(rootPath),",
                '};',
            ].join('\n'),
            // ① 正例：无参构造的行类放行
            'lib/service/good/impl/good-row.service.ts': 'export class GoodRow {}\n',
            // ① 反例：行表 new 出的类带构造参数
            'lib/service/bad/impl/made.service.ts': 'export class Made { constructor(rootPath: string) {} }\n',
            // ③ 反例：options 走私仓储依赖（m.manager）与仓储类参数（下一条）；Outer/Inner/Pickuped 供行表反例引用
            'lib/manager/m/m.manager.ts': [
                "import type { ThingRepository } from '@/lib/repository/x/impl/thing.repository';",
                'export class Outer {}',
                'export class Inner {}',
                'export class Pickuped {}',
                'export class OptionsManager { constructor(opts: MadeDeps) {} }',
                'interface MadeDeps { baseline: ThingRepository; count: number }',
            ].join('\n'),
            // ③ 反例：核心包取件口参数（typeof CoreServices）、服务类参数；③ 正例：数据参数管理器放行
            'lib/manager/d/dirty.manager.ts': [
                "import { CoreServices } from '@novel-master/core/registry';",
                "import { AgentsPort } from '@/lib/service/agents/impl/agents.service';",
                'export class CoreParamManager { constructor(private core: typeof CoreServices) {} }',
                'export class ServiceParamManager { constructor(other: AgentsPort) {} }',
                'export class DataParamManager { constructor(id: string) {} }',
            ].join('\n'),
            'lib/repository/x/impl/thing.repository.ts': 'export class ThingRepository {}\n',
            'lib/service/agents/impl/agents.service.ts': 'export class AgentsPort {}\n',
            // ④ 反例：生产代码 new 管理器类
            'lib/manager/agent/agent-run.manager.ts': 'export class AgentRunManager {}\n',
            'lib/service/agents/impl/uses-manager.service.ts': [
                "import { AgentRunManager } from '@/lib/manager/agent/agent-run.manager';",
                'export class UsesManager { make(): void { const r = new AgentRunManager(); void r; } }',
            ].join('\n'),
            // ④ 正例：值对象进放行清单，生产里按调用现造放行
            'lib/manager/vo/unit-value.manager.ts': 'export class UnitValue { constructor(readonly id: string) {} }\n',
            'lib/service/vo/impl/vo-user.service.ts': [
                "import { UnitValue } from '@/lib/manager/vo/unit-value.manager';",
                "export class VoUser { make(): UnitValue { return new UnitValue('a'); } }",
            ].join('\n'),
        });
        const config: EndConfig = {
            end: '手机端（夹具）',
            srcRoot: root,
            rowTables: [{abs: join(root, 'lib/container/index.ts'), objectName: 'rows'}],
            serviceDirs: ['lib/service'],
            managerDirs: ['lib/manager'],
            restricted: MOBILE_RESTRICTED,
            allowlist: ['UnitValue'],
        };
        try {
            const {violations} = scanEnd(config);
            const byRuleWhat = violations.map((v) => `${v.rule}|${v.what}`);
            // 牙口逐条：①②③④各一个必须被抓到的反例
            expect(byRuleWhat).toContain('①行表类构造参数|Made：constructor(rootPath: string)');
            expect(byRuleWhat).toContain('②行体嵌套new|nestedRow：new Outer(… new …)');
            expect(byRuleWhat).toContain("②行体取件进构造|pickupRow：new Pickuped(Container.get('conn'))");
            expect(byRuleWhat).toContain('②行体按参数现造|madeRow');
            expect(byRuleWhat).toContain('③构造参数类型·仓储类|OptionsManager：constructor(… opts: MadeDeps)');
            expect(byRuleWhat).toContain('③构造参数类型·核心包取件口|CoreParamManager：constructor(… private core: typeof CoreServices)');
            expect(byRuleWhat).toContain('③构造参数类型·服务类|ServiceParamManager：constructor(… other: AgentsPort)');
            expect(byRuleWhat).toContain('④生产代码new管理器类|new AgentRunManager(…)');
            // 正例：无参构造的行类、数据参数管理器、放行清单值对象各放行
            expect(byRuleWhat.some((s) => s.includes('GoodRow'))).toBe(false);
            expect(byRuleWhat.some((s) => s.startsWith('③构造参数类型·') && s.includes('DataParamManager'))).toBe(false);
            expect(byRuleWhat).not.toContain('④生产代码new管理器类|new UnitValue(…)');
            // 全量对照：夹具树八处违规一个不漏、一个不多
            expect(reportOf(violations)).toBe([
                '②行体嵌套new lib/container/index.ts:10 nestedRow：new Outer(… new …)',
                "②行体取件进构造 lib/container/index.ts:11 pickupRow：new Pickuped(Container.get('conn'))",
                '②行体按参数现造 lib/container/index.ts:12 madeRow',
                '①行表类构造参数 lib/service/bad/impl/made.service.ts:1 Made：constructor(rootPath: string)',
                '③构造参数类型·核心包取件口 lib/manager/d/dirty.manager.ts:3 CoreParamManager：constructor(… private core: typeof CoreServices)',
                '③构造参数类型·服务类 lib/manager/d/dirty.manager.ts:4 ServiceParamManager：constructor(… other: AgentsPort)',
                '③构造参数类型·仓储类 lib/manager/m/m.manager.ts:5 OptionsManager：constructor(… opts: MadeDeps)',
                '④生产代码new管理器类 lib/service/agents/impl/uses-manager.service.ts:2 new AgentRunManager(…)',
            ].sort().join('\n'));
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });

    it('放行清单有牙（夹具）：往清单塞带依赖构造参数的类，清单校验必红（清单新增要过人）', () => {
        const root = fixtureRoot({
            'lib/manager/d/dirty.manager.ts': [
                "import { ThingRepository } from '@/lib/repository/x/impl/thing.repository';",
                'export class RepoParamManager { constructor(repo: ThingRepository) {} }',
            ].join('\n'),
            'lib/repository/x/impl/thing.repository.ts': 'export class ThingRepository {}\n',
        });
        const config: EndConfig = {
            end: '手机端（夹具）',
            srcRoot: root,
            rowTables: [],
            serviceDirs: ['lib/service'],
            managerDirs: ['lib/manager'],
            restricted: MOBILE_RESTRICTED,
            allowlist: ['RepoParamManager'],
        };
        try {
            expect(scanAllowlist(config).map((v) => v.rule)).toEqual(['④放行清单条目带依赖构造参数']);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});
