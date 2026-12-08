/**
 * 全仓裸 console 基线守卫（spec C31 / §7.3 二段式第 2 段）。
 *
 * 扫描 `apps/mobile/src/**`（排除 `src/web/**`）：`src/web` 的 `main.ts` /
 * `ToolGroup.tsx` / `snapshot.ts` 是 web bundle 装配/诊断的唯一出口（无 logger 依赖），
 * 按 §7.3 保留并在 spec 清单登记。`lib/platform/run-timing.ts`（`__DEV__` 门控）与
 * `services/log-sink.mobile.ts`（日志落盘 sink 本尊）两个白名单单独固定；
 * 其余业务文件按实测基线**只允许下降**。
 *
 * 口径：spec §7.3 原始实测 20 文件 / 51 处（白名单 2 文件 / 6 处 + 业务 18 文件 / 45 处）；
 * Step 10 把 `session-stream-unit`（5 处）与 `session-stream-unit-manager`（10 处）
 * 收口到 `createLogger` 后，当前实际为 **18 文件 / 36 处**（白名单 2/6 + 业务 16/30）。
 * 两个已清零文件不再保留基线条目（= 0），业务总预算同步收到 30；新增文件或计数上升即红。
 */
import {readFileSync, readdirSync} from 'node:fs';
import {join, relative} from 'node:path';

const SRC_ROOT = join(__dirname, '../src');

/** 白名单：需保留的系统级 console（固定计数，不参与业务 30 处预算）。 */
const WHITELIST_BASELINE: Readonly<Record<string, number>> = {
    'src/lib/platform/run-timing.ts': 5,
    'src/lib/service/storage/log-sink.mobile.ts': 1,
};

/** 业务文件既有基线（spec §7.3；计数只允许下降；已清零文件不保留条目 = 0）。 */
const BUSINESS_BASELINE: Readonly<Record<string, number>> = {
    'src/lib/hooks/chat/useChatComposerController.ts': 1,
    'src/lib/infra/db/connection.ts': 2,
    'src/bootstrap/setup-llm-fetch.ts': 1,
    'src/components/app/novel-master-context.tsx': 1,
    'src/screens/providers/ProviderCreateScreen.tsx': 1,
    'src/lib/hooks/chat/useChatTabMessageActions.ts': 1,
    'src/lib/service/agents/port/agent-run.port.ts': 1,
    'src/lib/service/chat/chat-prompt-tokens.service.ts': 10,
    'src/lib/logic/chat/chat-transcript-telemetry.ts': 1,
    'src/lib/service/cloud-sync/cloud-sync-progress-log.ts': 1,
    'src/lib/logic/chat/run-state-writethrough.ts': 1,
    'src/lib/service/chat/session-prompt-input.service.ts': 5,
    'src/lib/service/vfs/user-vfs-turn.service.ts': 1,
    'src/lib/repository/impl/ui-pref.repository.ts': 1,
    'src/lib/service/chat/composer-draft.service.ts': 1,
    'src/lib/service/appearance/impl/appearance.service.ts': 1,
};

/** 业务文件（白名单之外）裸 console 总预算（当前实际 30 处）。 */
const BUSINESS_BUDGET = 30;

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

    it('业务文件裸 console 总数不超过 30 处（当前实际 30 处）', () => {
        let total = 0;
        for (const [file, count] of actual) {
            if (!(file in WHITELIST_BASELINE)) {
                total += count;
            }
        }
        expect(total).toBeLessThanOrEqual(BUSINESS_BUDGET);
    });
});
