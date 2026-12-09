/**
 * 登记表逐行测试：行工厂硬规则的可执行核对（spec service-composition §3.4 第 1 条；
 * 裁决 8「行工厂只许拼装对象，不许抛错、不许有副作用」）。
 *
 * 两档：
 * (a) 惰性哨兵取件器档——get/pick 一律回惰性哨兵，经 __callRow 逐行直调工厂：断言
 *     「不抛」且「返回非空普通对象」（装配零副作用、构造期不读 deps 成员）。
 * (b) 真取件器 + 替身条目表档——install 一份哨兵条目表，经 Services.get 走真 getEntry
 *     链路逐行构造：构造期绑定的行（get/spread 现取）真走一遍取件链；构造期互读/
 *     自读的环在此红（creating 防重入抛 AssertionError，阴性对照钉住这一行为）。
 *
 * 行清单不手抄：从 registry.ts 的测试专用访问函数 __rowEntries 拿，行表随批次扩充
 * 时本测试自动跟上（生产零消费，keep 注释由 registry.ts 登记）。
 */
import {AssertionError} from '@novel-master/core/common';
import type {MobileRuntimeCore} from '@/lib/manager/runtime.port';
import {__callRow, __rowEntries, Services} from '@/lib/service/registry';
import type {ServiceAccessor} from '@/lib/service/registry';

// updates.service.ts:23 构造期还读旧 Repositories holder（W1 fold 前的过渡形态），
// 裸环境下 Repositories.get() 抛「未注入」。给一份空壳让装配走通；两档断言都不
// 读这些成员，行体对它们的消费都在方法闭包里，不进本测试的构造期路径。
jest.mock('@/lib/repository/repositories', () => ({
    Repositories: {get: () => ({uiPref: {}, fileIo: {}, appearancePref: {}})},
}));

/** 环阴性对照总闸：armed 时 ui-pref 替身在构造期回读本行（模拟自读环）；默认 unarmed，透传真 create，其余档不受影响。 */
const mockRingState = {armed: false};

// ui-pref 替身：透传为默认（真 create 原样参入）；armed 时 create 改回读
// Services.get('uiPref')——行体此刻正处在 getEntry 的 creating 窗口内，回读即触发
// 防重入 AssertionError（registry.ts getEntry 的 nm-throw 站点）。
jest.mock('@/lib/repository/impl/ui-pref.repository', () => {
    const real = jest.requireActual<typeof import('@/lib/repository/impl/ui-pref.repository')>('@/lib/repository/impl/ui-pref.repository');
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
});
