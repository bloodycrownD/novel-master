/**
 * 登记表逐行测试：行工厂硬规则的可执行核对（spec service-composition §3.4；裁决 8
 * 「行工厂只许拼装对象，不许抛错、不许有副作用」）。
 *
 * 运行时两档：
 * (a) 惰性哨兵取件器档——get/pick 一律回惰性哨兵，经 __callRow 逐行直调工厂：断言
 *     「不抛」且「返回非空普通对象」（装配零副作用、构造期不读 deps 成员）。
 * (b) 真取件器 + 替身条目表档——install 一份哨兵条目表，经 Container.get 走真 getEntry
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
import {AssertionError, SimpleEventBus} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {__callRow, __rowEntries, Container} from '@/lib/container';
import type {ServiceAccessor} from '@/lib/container';

/** 环阴性对照总闸：armed 时 ui-pref 替身在构造期回读本行（模拟自读环）；默认 unarmed，透传真 create，其余档不受影响。 */
const mockRingState = {armed: false};

// ui-pref 替身：透传为默认（unarmed 即真类原样，行产物 = 真实例，原型方法面不掺假）；
// 行体定稿「行体只剩 new」后替身改 Proxy construct 形，armed 时先回读
// Container.get('uiPrefRepository') 再放行真构造——行体此刻正处在 getEntry 的 creating 窗口内，
// 回读即触发防重入 AssertionError（registry.ts getEntry 的 nm-throw 站点）。
jest.mock('@/lib/repository/ui-pref/impl/ui-pref.repository', () => {
    const real = jest.requireActual<typeof import('@/lib/repository/ui-pref/impl/ui-pref.repository')>('@/lib/repository/ui-pref/impl/ui-pref.repository');
    const UiPrefRepository = new Proxy(real.UiPrefRepository, {
        construct(target, args) {
            if (mockRingState.armed) {
                (jest.requireActual('@/lib/container') as typeof import('@/lib/container')).Container.get('uiPrefRepository');
            }
            return Reflect.construct(target, args);
        },
    });
    return {UiPrefRepository};
});

/** 惰性哨兵：非空普通对象——行体拿到的一切依赖、转发行取件链的终值都是它；未登记成员读得
 *  undefined（构造期没有任何行读 deps 成员，读了即装配违规）。曾为自返回函数（vfs/vfsIo
 *  工厂条目会被行体当场调一层，skills 行 get('vfsIo')()），该调用形态随 vfsIoRepository 行化退役，
 *  现行表已无 get('x')() 点；改对象形让 (a) 档「普通对象」断言对转发行取件链同样成立。
 *  service 自引用：成员面转发行（cloudSyncRepository 行 get('cloudSyncSeams').service）取件链再走一层成员后
 *  终值仍是哨兵——行表新增成员面转发时本处随补，(a) 档 typeof 红即提示。 */
const lazySentinel: Record<string, unknown> = {lazySentinel: true, service: undefined};
lazySentinel.service = lazySentinel;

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

/** (b) 档条目表：现有 37 个底层条目（core 前缀改名后的终名），一律惰性哨兵。条目表全量给足，行表随批次扩充读到新条目时不必改本表。 */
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
    'compactionRun',
    'vfs',
    'vfsIo',
    'workplace',
    'coreSkills',
    'secretStore',
    'coreProviders',
    'models',
    'modelRepository',
    'providerRepository',
    'modelRequests',
    'coreSmartSortRule',
    'agentRegistry',
    'abortRegistry',
    'agentAbortRegistry',
    'streamRegistry',
    'searchConfig',
    'tokenCounters',
    'sessionStreamUnitManager',
    'cloudSyncSeams',
] as const;

const stubEntries = Object.fromEntries(STUB_ENTRY_NAMES.map(name => [name, lazySentinel]));
// event.service.ts 构造期直接 Container.get('eventBus').subscribe 订阅 VFS 传输事件；惰性哨兵没有
// subscribe 会误伤构造链——与 CORE_SENTINEL_ENTRIES 同口径，手机容器里的 eventBus 也给真总线。
(stubEntries as Record<string, unknown>).eventBus = new SimpleEventBus();

// —— 核心行表的一代哨兵条目（di 方案 Step 4 的 freshCore 口径，skspDb 按申报给假件；(a)(b) 两档都需要）——
// 行表五行直取核心行表（agentTurn、uiPrefRepository←kkv、promptUsageRepository←promptUsage、
// fileHistoryRepository←fileHistory、runRepository←agentTurn 转手），CoreServices 条目不装即「未登记」
// AssertionError，(a)(b) 两档五行与阴性对照全红。conn / skspDb 给惰性哨兵假件（行体纯装配，
// 构造期不读成员；agentTurn→mcp→secretStore 构造链要读 skspDb，不装即红——fresh-core 不装
// 是因为核心测试没有行消费它，手机端行表消费）；eventBus 给真总线（防哨兵缺方法误伤构造链）；
// requestFnFor 给误取即抛的假函数；可选四键显式 undefined（引擎视同未装——手机不装
// agentTurnExtras / skspEnv，sessionFsOptions 未进本测试触达的构造链，均与「没装」同语义）。
const CORE_SENTINEL_ENTRIES = {
    conn: lazySentinel,
    eventBus: new SimpleEventBus(),
    requestFnFor: (timeoutMs: number): never => { throw new Error(`requestFnFor is not wired in registry-rows tests (timeoutMs=${timeoutMs})`); },
    yieldFn: undefined,
    sessionFsOptions: undefined,
    skspDb: lazySentinel,
    skspEnv: undefined,
    agentTurnExtras: undefined,
} as unknown as Parameters<typeof CoreServices.install>[0];
// (a) 档经 __callRow 直调行体，行体内的 CoreServices.get 同样要有一代条目才不炸。
CoreServices.install(CORE_SENTINEL_ENTRIES);

/** 产物成员面计数：自有可枚举成员 + 原型自有方法名（constructor 除外）。行产物从对象字面量
 *  工厂改 class 后，方法在原型上、Object.keys 只数自有——「非空普通对象」的「非空」口径随之
 *  扩到原型方法，仍钉「产物非空壳」这一件事（无自有成员且无方法的空 class 实例照旧红）。 */
function productMemberCount(created: object): number {
    const proto = Object.getPrototypeOf(created);
    const protoMembers = proto == null || proto === Object.prototype ? [] : Object.getOwnPropertyNames(proto).filter(name => name !== 'constructor');
    return Object.keys(created).length + protoMembers.length;
}

// —— (c) 构造体直接语句静态扫描（spec §3.4 第 2 条，行表每次变更随跑）——
// 工厂定位不手抄：从 registry.ts 源码解析取值 import 与行体（行表随批次扩充自动跟上）。
// 原来核心包工厂（createTurnService / createPromptUsage / VfsRuntimeFactory.createFileHistory）
// 走手抄定位表；di 登记表后行体不再直调核心包工厂——直取核心行表的纯转发行由
// FORWARD_ROW_PATTERN 放过，其余工厂源文件一律按 registry.ts 的 import 说明符解析。
const REGISTRY_SOURCE_PATH = join(__dirname, '../src/lib/container/index.ts');
/** 副作用符号表（spec §3.4）：throw 与订阅注册/事件监听/定时器双形态，构造体直接语句里一个都不许有。 */
const FORBIDDEN_CONSTRUCTOR_TOKENS: Array<[RegExp, string]> = [
    [/\bthrow\b/, 'throw'],
    [/\bregister\s*\(/, 'register('],
    [/\bsubscribe\s*\(/, 'subscribe('],
    [/\baddEventListener\s*\(/, 'addEventListener('],
    [/\bsetTimeout\s*\(/, 'setTimeout('],
    [/\bsetInterval\s*\(/, 'setInterval('],
];

/** 纯转发行形态（get => get('x')[.成员]，以及 di 登记表后直取核心行表的
 *  get => CoreServices.get('x') / 零参 () => CoreServices.get('x')）：没有自己的工厂构造体，
 *  构造期唯一动作是取件——§3.4 扫描对象不存在，静态档放过；防重入（构造期成环）由
 *  (b) 档阴性对照钉住。原来只放行本端取件器 get('x')；现在并入 CoreServices.get('x')
 *  纯转发（语义同一件事：构造期唯一动作是取件）。 */
const FORWARD_ROW_PATTERN = /^(?:get|\(\))\s*=>\s*(?:get|CoreServices\.get)\('[A-Za-z][A-Za-z0-9]*'\)(?:\.[A-Za-z][A-Za-z0-9]*)?$/;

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

/** 工厂标识 → 实现源文件路径：按 registry.ts 的 import 说明符解析（核心行表纯转发行到不了这里，见 FORWARD_ROW_PATTERN）。 */
function resolveFactoryFile(factory: string, imports: Map<string, string>): string | null {
    const spec = imports.get(factory.split('.')[0]);
    if (spec == null) return null;
    if (spec.startsWith('../service/')) return join(__dirname, '../src/lib/service', spec.slice('../service/'.length)) + '.ts';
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

/** 在 impl 源码里定位工厂函数体：nm-style 纪律保证签名一行（参数不拆行），体开括号 = 签名行最后一个 `{`。
 *  行工厂改 class 形态后按 `export class` 声明行定位（体 = 类体，directStatements 口径剥方法留 constructor 与字段初始化式）；末位方法简写兜底认对象字面量方法（如 VfsRuntimeFactory.createFileHistory）。 */
function findFactoryBody(source: string, name: string): string | null {
    const patterns = [new RegExp(`\\bexport (?:async )?function ${name}\\b`), new RegExp(`\\bexport const ${name}\\b`), new RegExp(`\\bstatic ${name}\\s*\\(`), new RegExp(`\\b${name}\\s*:[^=]*=>`), new RegExp(`\\bexport class ${name}\\b`), new RegExp(`\\b${name}\\s*\\(`)];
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

/** back 是否方法 / 函数签名尾（name(...) 或 name(...): 类型注解——返回类型注解形态如
 *  `): void`、`): string` 不以 ')' / '>' 结尾，须截到冒号前再判），是则回签名里的函数名
 *  （控制流关键字或方法名 / 'constructor'），不是签名尾回 null。 */
function signatureKeyword(back: string): string | null {
    let tail = back;
    const colon = tail.lastIndexOf(':');
    if (colon >= 0) tail = tail.slice(0, colon);
    tail = tail.trimEnd();
    if (!tail.endsWith(')')) {
        // 参数类型注解 + 返回类型注解并存（`name(x: T): R {`）：参数冒号截断后括号不闭合，
        // 改截最后一个 `):`（参数表收括号紧跟返回注解冒号）保住闭合再判——不然方法签名
        // 整段漏剥，签名文本（如薄门面的 `subscribe(` 方法名）会假阳性命中副作用符号表。
        const parenColon = tail.lastIndexOf('):');
        if (parenColon < 0) return null;
        tail = tail.slice(0, parenColon + 1);
    }
    let depth = 0;
    let parenOpen = -1;
    for (let k = tail.length - 1; k >= 0 && parenOpen < 0; k--) {
        if (tail[k] === ')') depth++;
        else if (tail[k] === '(') { depth--; if (depth === 0) parenOpen = k; }
    }
    if (parenOpen < 0) return null;
    return tail.slice(0, parenOpen).trimEnd().match(/([A-Za-z]+)$/)?.[1] ?? null;
}

/** §3.4 抽取口径的执行体：收集构造体直接语句文本。闭包体（箭头块体、function 声明体、方法
 *  简写体、带返回类型注解的签名体）与单表达式箭头的表达式整体剥除——它们只在方法调用期执行；
 *  控制流块（if/for/while/switch/catch/else）与对象字面量保留——成员初始化式在构造期
 *  求值，属于直接语句。字符串内容与注释不参与判定。 */
function directStatements(body: string): string {
    let out = '';
    for (let i = 0; i < body.length; i++) {
        const c = body[i];
        if (c === '"' || c === "'" || c === '`') { i = skipString(body, i); out += ' '; continue; }
        if (c === '/' && body[i + 1] === '/') { const nl = body.indexOf('\n', i); if (nl < 0) break; i = nl; continue; }
        if (c === '/' && body[i + 1] === '*') { const end = body.indexOf('*/', i); i = end < 0 ? body.length : end + 1; continue; }
        if (c === '=' && body[i + 1] === '>' && !'<>=!'.includes(body[i - 1] ?? '')) {
            // 箭头分两处：初始化式的单表达式箭头（自上一语句边界 `;`/`}` 以来文本里有独立
            // 赋值等号——前后不带 =!<>+-*/&| 的 `=`，`=>` 自己的等号不算）的表达式只在调用期
            // 执行，跳到本层语句结束（, ; 或所属字面量的 }）；类型位箭头（方法签名里的
            // 参数/返回函数类型，边界以来只有 `=>` 的等号）不是可执行语句，按普通字符流出，
            // 交给下方签名剥除统一收走。
            const boundary = Math.max(out.lastIndexOf(';'), out.lastIndexOf('}'));
            const hasStandaloneAssign = /(?<![=!<>+\-*/&|])=(?![=>])/.test(out.slice(boundary + 1));
            if (hasStandaloneAssign) {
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
            out += c;
            continue;
        }
        if (c !== '{') { out += c; continue; }
        const back = body.slice(0, i).replace(/\/\*[\s\S]*?\*\/\s*$/, '').trimEnd();
        if (/=>$/.test(back)) { i = blockClose(body, i); out += ' '; continue; } // 箭头块体：闭包，剥除（带返回类型注解的方法签名以 > 结尾但不以 => 结尾，交给下方 signatureKeyword 剥签名+体）
        const keyword = signatureKeyword(back);
        if (keyword != null) {
            if (['if', 'for', 'while', 'switch', 'catch', 'constructor'].includes(keyword)) { out += '{'; continue; } // 控制流块 / class 构造体：内部是直接语句，保留（class 工厂的构造期执行体 = constructor 体 + 字段初始化式，§3.4 第 2 条的扫描对象）
            i = blockClose(body, i); // function 声明体 / 方法简写体（含带返回类型注解的签名）：闭包，剥除
            // 签名一并剥除：方法签名不是构造期执行的语句，但其文本（方法名 + 形参）会流出成
            // `subscribe(` 这类副作用符号假阳性——从上一语句边界（`;`/`}` 之后）截断只留直接语句。
            const boundary = Math.max(out.lastIndexOf(';'), out.lastIndexOf('}'));
            out = boundary >= 0 ? out.slice(0, boundary + 1) : '';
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
        beforeEach(() => {
            // 新单服务构造期会经 Container.get 取 eventBus 等条目（ChangeNotifier 构造持有），
            // (a) 档像 (b) 档一样先装一份全哨兵条目表，保证行工厂本身不因缺条目抛。
            Container.install(stubEntries as unknown as MobileRuntimeCore);
        });

        it.each(rows)('%s 行', name => {
            const created = __callRow(name, stubAccessor); // 不抛由「执行到这里没有错误」保证，抛错即本用例红
            expect(typeof created).toBe('object');
            expect(created).not.toBeNull();
            expect(Array.isArray(created)).toBe(false);
            expect(productMemberCount(created as Record<string, unknown>)).toBeGreaterThan(0); // class 实例方法在原型上，「非空」口径 = 自有 + 原型方法（见 productMemberCount）
        });
    });

    describe('(b) 真取件器 + 替身条目表档：构造期绑定行真走 getEntry 链', () => {
    beforeEach(() => {
        Container.install(stubEntries as unknown as MobileRuntimeCore); // install 顺带清行缓存，用例之间不串代
        CoreServices.install(CORE_SENTINEL_ENTRIES); // 核心行缓存同步清零——直取核心行表的行在 (b) 档每次真走一遍核心构造链
    });

        afterEach(() => {
            mockRingState.armed = false; // 阴性对照的总闸逐用例归零，武装态不漏进相邻用例
        });

        it.each(rows)('%s 行', name => {
            expect(() => Container.get(name)).not.toThrow();
        });

        it('阴性对照：武装 ui-pref 替身构造期回读本行，creating 防重入必抛 AssertionError（环在此红）', () => {
            // 前提守住：回读目标必须是登记行——否则「未登记」AssertionError 会冒充防重入红（假绿）。
            expect(rows.some(([rowName]) => rowName === 'uiPrefRepository')).toBe(true);
            mockRingState.armed = true;
            expect(() => Container.get('uiPrefRepository')).toThrow(AssertionError);
            expect(() => Container.get('uiPrefRepository')).toThrow(/构造期互读\/自读/); // 消息钉死防重入这一守卫，与其它 AssertionError 区分
            mockRingState.armed = false;
        });
    });

    describe('(c) 构造体直接语句静态扫描：不许 throw / 订阅注册 / 定时器（spec §3.4 第 2 条）', () => {
        const {imports, rowBodies} = parseRegistrySource(readFileSync(REGISTRY_SOURCE_PATH, 'utf8'));

        it.each(rowBodies)('%s 行的工厂构造体', (name, expr) => {
            if (FORWARD_ROW_PATTERN.test(expr)) return; // 纯转发行无构造体可扫（注释见 FORWARD_ROW_PATTERN），静态档直接放过
            const factory = factoryIdent(expr);
            if (factory == null) {
                expect(expr).toMatch(/^\(\) => [A-Za-z]/); // 无工厂调用的只许是常量行（模块单例直露，无构造体可扫）
                return;
            }
            const file = resolveFactoryFile(factory, imports);
            expect(file).not.toBeNull(); // 行表加行必须能让本扫描定位到工厂源文件，定位缺失红出来修
            const body = findFactoryBody(readFileSync(file!, 'utf8'), factory.includes('.') ? factory.split('.')[1] : factory);
            if (process.env.NM_DBG_ROW === 'annotateDraft') console.error('DBGBODY name=' + name + ' file=' + file + ' hasAsyncList=' + String(body).includes('async list') + ' head=' + JSON.stringify(String(body).slice(0, 160)));
            expect(body).not.toBeNull(); // 工厂签名形态变了定位规则跟不上时红出来修，不许静默跳过
            const direct = directStatements(body!);
            const hits = FORBIDDEN_CONSTRUCTOR_TOKENS.filter(([pattern]) => pattern.test(direct)).map(([, label]) => label);
            if (hits.length > 0) console.error(`行 ${name} 的工厂 ${factory}（${relative(join(__dirname, '../..'), file!)}）构造体直接语句含副作用符号：${hits.join('、')}\n——直接语句文本——\n${direct}`);
            expect(hits).toEqual([]);
        });
    });
});
