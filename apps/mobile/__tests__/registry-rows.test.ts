/**
 * 登记表逐行测试：行工厂硬规则的可执行核对（spec service-composition §3.4；裁决 8
 * 「行工厂只许拼装对象，不许抛错、不许有副作用」）。
 *
 * 运行时两档：
 * (a) 惰性哨兵取件器档——get/pick 一律回惰性哨兵，经 __callRow 逐行直调工厂：断言
 *     「不抛」且「返回非空普通对象」（装配零副作用、构造期不读 deps 成员）。
 * (b) 真取件器 + 替身条目表档——install 一份哨兵条目表，经 Services.get 走真 getEntry
 *     链路逐行构造：构造期绑定的行（get/spread 现取）真走一遍取件链；构造期互读/
 *     自读的环在此红（creating 防重入抛 AssertionError，阴性对照钉住这一行为）。
 * 静态一档：
 * (c) 构造体直接语句扫描（§3.4 第 2 条）——对行表涉及的 impl 工厂函数抽取构造体直接
 *     语句，断言不含 throw / register( / subscribe( / addEventListener( / setTimeout( /
 *     setInterval(（副作用符号清零，含定时器双形态；方法闭包体不算，§3.4 抽取口径）。
 *
 * 行清单不手抄：运行时两档从 registry.ts 的测试专用访问函数 __rowEntries 拿，静态档
 * 从 registry.ts 源码解析 import 与行体定位工厂——行表随批次扩充时三档自动跟上。
 */
import {readFileSync} from 'fs';
import {join, relative} from 'path';
import {AssertionError} from '@novel-master/core/common';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {__callRow, __rowEntries, Services} from '@/lib/service/registry';
import type {ServiceAccessor} from '@/lib/service/registry';

/** 环阴性对照总闸：armed 时 ui-pref 替身在构造期回读本行（模拟自读环）；默认 unarmed，透传真 create，其余档不受影响。 */
const mockRingState = {armed: false};

// ui-pref 替身：透传为默认（真 create 原样参入）；armed 时 create 改回读
// Services.get('uiPref')——行体此刻正处在 getEntry 的 creating 窗口内，回读即触发
// 防重入 AssertionError（registry.ts getEntry 的 nm-throw 站点）。
jest.mock('@/lib/repository/ui-pref/impl/ui-pref.repository', () => {
    const real = jest.requireActual<typeof import('@/lib/repository/ui-pref/impl/ui-pref.repository')>('@/lib/repository/ui-pref/impl/ui-pref.repository');
    return {
        UiPrefRepository: {
            ...real.UiPrefRepository,
            create: (kkv: Parameters<typeof real.UiPrefRepository.create>[0]) => {
                if (!mockRingState.armed) return real.UiPrefRepository.create(kkv);
                return (jest.requireActual('@/lib/service/registry') as typeof import('@/lib/service/registry')).Services.get('uiPref');
            },
        },
    };
});

/** 惰性哨兵：自返回函数——可被调用（vfs/vfsIo 这类工厂条目会被行体当场调一层，skills 行 get('vfsIo')()），链式求值不脱锚；成员读得 undefined（构造期没有任何行读 deps 成员，读了即装配违规）。 */
const lazySentinel = (): unknown => lazySentinel;

/** pick 的懒 getter 组装：与真取件器同款 defineProperty（enumerable，读时才求值），spread 也能取到。 */
function lazyPick(names: readonly string[], read: (name: string) => unknown): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const name of names) {
        Object.defineProperty(out, name, {enumerable: true, get: () => read(name)});
    }
    return out;
}

/** (a) 档取件器：任何名字一律给惰性哨兵——行体拿到的依赖都是「永不缺成员」的假件，专测装配本身。 */
const stubAccessor = {
    pick: (...names: readonly string[]) => lazyPick(names, () => lazySentinel),
    get: () => lazySentinel,
} as unknown as ServiceAccessor; // 哨兵取件器按定义不可能满足 ServiceSet 的成员类型，测试档整体豁免形状

/** (b) 档条目表：spec §3.2 全部 35 个底层条目（core 前缀改名后的终名），一律惰性哨兵。条目表全量给足，行表随批次扩充读到新条目时不必改本表。 */
const STUB_ENTRY_NAMES = [
    'conn',
    'state',
    'preferences',
    'kkv',
    'sessionKkv',
    'projects',
    'sessions',
    'messages',
    'coreUsageStats',
    'messageTranscriptEffects',
    'sessionFs',
    'messageCheckpoint',
    'eventBus',
    'compactionConditions',
    'compactionConditionEvaluator',
    'vfs',
    'vfsIo',
    'workplace',
    'coreSkills',
    'secretStore',
    'coreProviders',
    'providerModels',
    'savedModelRepo',
    'providerRepo',
    'modelRequests',
    'coreSmartSortRule',
    'agentRegistry',
    'abortRegistry',
    'agentAbortRegistry',
    'streamRegistry',
    'searchConfig',
    'coreMcp',
    'tokenCounters',
    'userVfsTurn',
    'sessionStreamUnitManager',
] as const;

const stubEntries = Object.fromEntries(STUB_ENTRY_NAMES.map(name => [name, lazySentinel]));

// —— (c) 构造体直接语句静态扫描（spec §3.4 第 2 条，行表每次变更随跑）——
// 工厂定位不手抄：从 registry.ts 源码解析取值 import 与行体（行表随批次扩充自动跟上）。
// 唯一例外是 agentTurn 行的核心包工厂——jest 把 '@novel-master/core/factory' 映射到 dist
// 产物，构造体扫描按核心包源码路径定位 createTurnService（core 职责方搬文件时此表随改）。
const REGISTRY_SOURCE_PATH = join(__dirname, '../src/lib/service/registry.ts');
const CORE_TURN_SERVICE_IMPL_PATH = join(__dirname, '../../../packages/core/src/api/service/agent/impl/run-agent-turn.service.ts');
const CORE_FACTORY_SOURCES: Record<string, string> = {'AgentServiceFactory.createTurnService': CORE_TURN_SERVICE_IMPL_PATH};
/** 副作用符号表（spec §3.4）：throw 与订阅注册/事件监听/定时器双形态，构造体直接语句里一个都不许有。 */
const FORBIDDEN_CONSTRUCTOR_TOKENS: Array<[RegExp, string]> = [
    [/\bthrow\b/, 'throw'],
    [/\bregister\s*\(/, 'register('],
    [/\bsubscribe\s*\(/, 'subscribe('],
    [/\baddEventListener\s*\(/, 'addEventListener('],
    [/\bsetTimeout\s*\(/, 'setTimeout('],
    [/\bsetInterval\s*\(/, 'setInterval('],
];

/** 解析 registry.ts 源码：取值 import（标识符 → 模块说明符，type import 不收）与行表行体（四空格缩进的 `名: 表达式,` 单行箭头行）。 */
function parseRegistrySource(source: string): {imports: Map<string, string>; rowBodies: Array<[string, string]>} {
    const imports = new Map<string, string>();
    for (const m of source.matchAll(/^import \{([^}]+)\} from ['"]([^'"]+)['"];?$/gm)) {
        for (const piece of m[1].split(',')) {
            const id = piece.trim().split(/\s+as\s+/).pop()?.trim();
            if (id) imports.set(id, m[2]);
        }
    }
    const rowBodies: Array<[string, string]> = [];
    for (const m of source.matchAll(/^    ([A-Za-z][A-Za-z0-9]*): (.+),$/gm)) {
        if (m[2].includes('=>')) rowBodies.push([m[1], m[2]]);
    }
    return {imports, rowBodies};
}

/** 行体里的工厂调用标识（首个 `名字(` 或 `名字.成员(`）；常量行（模块单例直露）没有调用，回 null。 */
function factoryIdent(expr: string): string | null {
    return expr.match(/([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)?)\s*\(/)?.[1] ?? null;
}

/** 工厂标识 → 实现源文件路径：核心包工厂查定位表，mobile 工厂按 registry.ts 的 import 说明符解析。 */
function resolveFactoryFile(factory: string, imports: Map<string, string>): string | null {
    const core = CORE_FACTORY_SOURCES[factory];
    if (core != null) return core;
    const spec = imports.get(factory.split('.')[0]);
    if (spec == null) return null;
    if (spec.startsWith('./')) return join(__dirname, '../src/lib/service', spec) + '.ts';
    if (spec.startsWith('@/')) return join(__dirname, '../src', spec.slice(2)) + '.ts';
    return null;
}

/** 跳过字符串字面量（含转义），回结束引号的下标。 */
function skipString(text: string, open: number): number {
    const quote = text[open];
    for (let i = open + 1; i < text.length; i++) {
        if (text[i] === '\\') { i++; continue; }
        if (text[i] === quote) return i;
    }
    return text.length;
}

/** 跳过一段源码里的注释与字符串后做花括号配平，回与 open 配对的 `}` 下标（找不到回文长）。 */
function blockClose(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') { i = skipString(text, i); continue; }
        if (c === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); if (nl < 0) return text.length; i = nl; continue; }
        if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i); i = end < 0 ? text.length : end + 1; continue; }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) return i; }
    }
    return text.length;
}

/** 括号族（() {} []）配平：字符串与注释不计数，回与 open 配对的闭括号下标（找不到回文长）。 */
function exprClose(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') { i = skipString(text, i); continue; }
        if (c === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); if (nl < 0) return text.length; i = nl; continue; }
        if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i); i = end < 0 ? text.length : end + 1; continue; }
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { depth--; if (depth === 0) return i; }
    }
    return text.length;
}

/** 在 impl 源码里定位工厂函数体：nm-style 纪律保证签名一行（参数不拆行），体开括号 = 签名行最后一个 `{`。 */
function findFactoryBody(source: string, name: string): string | null {
    const patterns = [new RegExp(`\\bexport (?:async )?function ${name}\\b`), new RegExp(`\\bexport const ${name}\\b`), new RegExp(`\\bstatic ${name}\\s*\\(`), new RegExp(`\\b${name}\\s*:[^=]*=>`)];
    for (const pattern of patterns) {
        const line = source.split('\n').find(candidate => pattern.test(candidate));
        if (line == null) continue;
        const lineStart = source.indexOf(line);
        const open = line.lastIndexOf('{');
        if (open < 0) {
            // 单表达式箭头：表达式整体就是装配本体——跨行字面量从 => 后首个括号配平取全
            const arrow = source.indexOf('=>', lineStart);
            let start = arrow + 2;
            while (/\s/.test(source[start])) start++;
            const end = '([{'.includes(source[start]) ? exprClose(source, start) + 1 : source.indexOf('\n', start);
            return source.slice(start, end);
        }
        return source.slice(lineStart + open + 1, blockClose(source, lineStart + open));
    }
    return null;
}

/** §3.4 抽取口径的执行体：收集构造体直接语句文本。闭包体（箭头块体、function 声明体、方法
 *  简写体、带返回类型注解的签名体）与单表达式箭头的表达式整体剥除——它们只在方法调用期执行；
 *  控制流块（if/for/while/switch/catch/try/do/else）与对象字面量保留——成员初始化式在构造期
 *  求值，属于直接语句。字符串内容与注释不参与判定。 */
function directStatements(body: string): string {
    let out = '';
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c === '"' || c === "'" || c === '`') { i = skipString(body, i); out += ' '; continue; }
        if (c === '/' && body[i + 1] === '/') { const nl = body.indexOf('\n', i); if (nl < 0) break; i = nl; continue; }
        if (c === '/' && body[i + 1] === '*') { const end = body.indexOf('*/', i); i = end < 0 ? body.length : end + 1; continue; }
        if (c === '=' && body[i + 1] === '>' && !'<>=!'.includes(body[i - 1] ?? '')) {
            // 单表达式箭头：表达式只在调用期执行，跳到本层语句结束（, ; 或所属字面量的 }）
            let depth = 0;
            let j = i + 2;
            while (j < body.length) {
                const d = body[j];
                if (d === '"' || d === "'" || d === '`') { j = skipString(body, j) + 1; continue; }
                if (d === '(' || d === '[' || d === '{') depth++;
                else if (d === ')' || d === ']' || d === '}') { if (depth === 0) break; depth--; }
                else if (depth === 0 && (d === ',' || d === ';')) break;
                j++;
            }
            out += '=> ';
            i = j - 1;
            continue;
        }
        if (c !== '{') { out += c; continue; }
        const back = body.slice(0, i).replace(/\/\*[\s\S]*?\*\/\s*$/, '').trimEnd();
        if (/=>$/.test(back) || />$/.test(back)) { i = blockClose(body, i); out += ' '; continue; } // 箭头块体 / 返回类型注解后的签名体：闭包，剥除
        if (back.endsWith(')')) {
            let depth = 0;
            let parenOpen = -1;
            for (let k = i - 1; k >= 0 && parenOpen < 0; k--) {
                if (body[k] === ')') depth++;
                else if (body[k] === '(') { depth--; if (depth === 0) parenOpen = k; }
            }
            const keyword = body.slice(0, Math.max(parenOpen, 0)).trimEnd().match(/([A-Za-z]+)$/)?.[1] ?? '';
            if (['if', 'for', 'while', 'switch', 'catch'].includes(keyword)) { out += '{'; continue; } // 控制流块：内部是直接语句，保留
            i = blockClose(body, i); // function 声明体 / 方法简写体：闭包，剥除
            out += ' ';
            continue;
        }
        out += '{'; // 对象字面量 / 裸块：保留（成员初始化式在构造期求值）
    }
    return out;
}

describe('登记表逐行：行工厂硬规则（spec §3.4 / 裁决 8）', () => {
    const rows = __rowEntries();

    describe('(a) 惰性哨兵取件器档：纯装配、不抛、返回非空普通对象', () => {
        it.each(rows)('%s 行', name => {
            const created = __callRow(name, stubAccessor); // 不抛由「执行到这里没有错误」保证，抛错即本用例红
            expect(typeof created).toBe('object');
            expect(created).not.toBeNull();
            expect(Array.isArray(created)).toBe(false);
            expect(Object.keys(created as Record<string, unknown>).length).toBeGreaterThan(0);
        });
    });

    describe('(b) 真取件器 + 替身条目表档：构造期绑定行真走 getEntry 链', () => {
        beforeEach(() => {
            Services.install(stubEntries as unknown as MobileRuntimeCore); // install 顺带清行缓存，用例之间不串代
        });

        afterEach(() => {
            mockRingState.armed = false; // 阴性对照的总闸逐用例归零，武装态不漏进相邻用例
        });

        it.each(rows)('%s 行', name => {
            expect(() => Services.get(name)).not.toThrow();
        });

        it('阴性对照：武装 ui-pref 替身构造期回读本行，creating 防重入必抛 AssertionError（环在此红）', () => {
            // 前提守住：回读目标必须是登记行——否则「未登记」AssertionError 会冒充防重入红（假绿）。
            expect(rows.some(([rowName]) => rowName === 'uiPref')).toBe(true);
            mockRingState.armed = true;
            expect(() => Services.get('uiPref')).toThrow(AssertionError);
            expect(() => Services.get('uiPref')).toThrow(/构造期互读\/自读/); // 消息钉死防重入这一守卫，与其它 AssertionError 区分
            mockRingState.armed = false;
        });
    });

    describe('(c) 构造体直接语句静态扫描：不许 throw / 订阅注册 / 定时器（spec §3.4 第 2 条）', () => {
        const {imports, rowBodies} = parseRegistrySource(readFileSync(REGISTRY_SOURCE_PATH, 'utf8'));

        it.each(rowBodies)('%s 行的工厂构造体', (name, expr) => {
            const factory = factoryIdent(expr);
            if (factory == null) {
                expect(expr).toMatch(/^\(\) => [A-Za-z]/); // 无工厂调用的只许是常量行（模块单例直露，无构造体可扫）
                return;
            }
            const file = resolveFactoryFile(factory, imports);
            expect(file).not.toBeNull(); // 行表加行必须能让本扫描定位到工厂源文件，定位缺失红出来修
            const body = findFactoryBody(readFileSync(file!, 'utf8'), factory.includes('.') ? factory.split('.')[1] : factory);
            expect(body).not.toBeNull(); // 工厂签名形态变了定位规则跟不上时红出来修，不许静默跳过
            const direct = directStatements(body!);
            const hits = FORBIDDEN_CONSTRUCTOR_TOKENS.filter(([pattern]) => pattern.test(direct)).map(([, label]) => label);
            if (hits.length > 0) console.error(`行 ${name} 的工厂 ${factory}（${relative(join(__dirname, '../..'), file!)}）构造体直接语句含副作用符号：${hits.join('、')}\n——直接语句文本——\n${direct}`);
            expect(hits).toEqual([]);
        });
    });
});
