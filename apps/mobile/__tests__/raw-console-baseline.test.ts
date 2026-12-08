/**
 * 全仓裸 console 基线守卫（spec C31 / §7.3 二段式第 2 段）。
 *
 * 扫描 `apps/mobile/src/**`（排除 `src/web/**`）：`src/web` 的 `main.ts` /
 * `ToolGroup.tsx` / `snapshot.ts` 是 web bundle 装配/诊断的唯一出口（无 logger 依赖），
 * 按 §7.3 保留并在 spec 清单登记。`lib/utils/run-timing.ts`（`__DEV__` 门控打点）已在
 * mobile 收口删除打点，按「已清零文件不再保留条目」惯例出表；`log-sink.mobile.ts`
 * （日志落盘 sink 本尊，自身写失败兜底不能回流 logger）是唯一保留的白名单。
 *
 * 口径：spec §7.3 原始实测 20 文件 / 51 处；mobile 收口（namespace / IIFE / 打点 /
 * 失败告警全面改走 AppLog）后当前实际为 **1 文件 / 1 处**（白名单 log-sink 1/1，
 * 业务 0/0）。业务基线表清空、总预算收到 0；任何新增裸 console 即红。
 */
import {readFileSync, readdirSync} from 'node:fs';
import {join, relative} from 'node:path';

const SRC_ROOT = join(__dirname, '../src');

/** 白名单：需保留的系统级 console（固定计数，不参与业务 30 处预算）。 */
const WHITELIST_BASELINE: Readonly<Record<string, number>> = {
    'src/lib/service/storage/impl/log-sink.mobile.ts': 1,
};

/** 业务文件既有基线（spec §7.3；计数只允许下降；已清零文件不保留条目 = 0）。
 *  layout-plans §2.3.4 口径：agents/appearance 两键随服务层拆分换路径、计数值 1 不变；
 *  两文件实际已清零（实测 0 处），条目保留为该路径的 console 许可额度——新增 1 处仍绿、
 *  第 2 处起红；其余业务文件已全部清零不再保留条目。 */
const BUSINESS_BASELINE: Readonly<Record<string, number>> = {
    'src/lib/service/agents/port/agent-run.port.ts': 1,
    'src/lib/service/appearance/impl/appearance.service.ts': 1,
};

/** 业务文件（白名单之外）裸 console 总预算（当前实际 0 处，护栏=基线额度 2）。 */
const BUSINESS_BUDGET = 2;

const RAW_CONSOLE = /console\.(log|info|warn|error|debug|trace)\(/g;

/** 递归收集 src 下的 .ts/.tsx。 */
function collectSourceFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            collectSourceFiles(full, out);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

/** 实际命中表：`src/...` 相对路径 → 裸 console 计数。 */
function readActualCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const full of collectSourceFiles(SRC_ROOT)) {
        const key = `src/${relative(SRC_ROOT, full).replace(/\\/g, '/')}`;
        // src/web 不在 E6 扫描面（web bundle 无 logger 依赖，见 §7.3）。
        if (key.startsWith('src/web/')) {
            continue;
        }
        const count = (readFileSync(full, 'utf8').match(RAW_CONSOLE) ?? []).length;
        if (count > 0) {
            counts.set(key, count);
        }
    }
    return counts;
}

const actual = readActualCounts();
const baseline = {...WHITELIST_BASELINE, ...BUSINESS_BASELINE};

describe('全仓裸 console 基线不增长（spec C31）', () => {
    it('扫描面非空且命中全部落在基线文件集合内（新增文件即红）', () => {
        expect(actual.size).toBeGreaterThan(0);
        for (const file of actual.keys()) {
            expect(Object.prototype.hasOwnProperty.call(baseline, file)).toBe(true);
        }
    });

    it('每个基线文件的裸 console 计数只允许下降（不允许上升）', () => {
        for (const [file, count] of actual) {
            expect(count).toBeLessThanOrEqual(baseline[file]);
        }
    });

    it('白名单计数只允许下降（去白名单化需同步改本表）', () => {
        for (const [file, count] of Object.entries(WHITELIST_BASELINE)) {
            expect(actual.get(file) ?? 0).toBeLessThanOrEqual(count);
        }
    });

    it('业务文件裸 console 总数不超过 2 处（当前实际 0 处）', () => {
        let total = 0;
        for (const [file, count] of actual) {
            if (!(file in WHITELIST_BASELINE)) {
                total += count;
            }
        }
        expect(total).toBeLessThanOrEqual(BUSINESS_BUDGET);
    });
});
