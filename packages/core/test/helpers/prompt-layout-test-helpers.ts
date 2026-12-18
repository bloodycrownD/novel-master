/**
 * Agent runner 测试用 sessionKkv / worktree mock。
 */
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { SessionKkvService } from "../../src/api/model/session-kkv/session-kkv.js";
import type { WorkplaceManager } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import type { WorkplaceRuleView } from "../../src/api/model/workplace/workplace-rule-view.js";

type MemorySessionKkv = SessionKkvService & { listKeys(sessionId: string, domain: string): Promise<Result<string[], AppError>> };

/** 进程内内存 {@link SessionKkvService}（单测用；listKeys 仅测试断言辅助）。 */
export function createMemorySessionKkv(): MemorySessionKkv {
    const map = new Map<string, string>();
    const slot = (sessionId: string, domain: string, key: string) =>
        `${sessionId}\0${domain}\0${key}`;
    return {
        async get(sessionId, domain, key) {
            return Result.ok(map.get(slot(sessionId, domain, key)) ?? null);
        },
        async getMany(sessionId, domain, keys) {
            const found = new Map<string, string>();
            for (const key of keys) {
                const value = map.get(slot(sessionId, domain, key));
                if (value != null) {
                    found.set(key, value);
                }
            }
            return Result.ok(found);
        },
        async set(sessionId, domain, key, value) {
            map.set(slot(sessionId, domain, key), value);
            return Result.ok(undefined);
        },
        async delete(sessionId, domain, key) {
            map.delete(slot(sessionId, domain, key));
            return Result.ok(undefined);
        },
        async clearDomain(sessionId, domain) {
            const prefix = `${sessionId}\0${domain}\0`;
            for (const k of [...map.keys()]) {
                if (k.startsWith(prefix)) {
                    map.delete(k);
                }
            }
            return Result.ok(undefined);
        },
        async listKeys(sessionId, domain) {
            const prefix = `${sessionId}\0${domain}\0`;
            return Result.ok([...map.keys()]
                .filter((k) => k.startsWith(prefix))
                .map((k) => k.slice(prefix.length)));
        },
    };
}

/** 最小 WorkplaceManager 假件：不读条目，规则视图为空、持久块只回 workplaceDisplay、列表行与文件树为空。 */
export function mockWorkplaceService(workplaceDisplay = "WT"): Pick<WorkplaceManager, "evaluateRuleView" | "materializeLiveView" | "materializePersistBlock" | "renderFileTree"> {
    const emptyRuleView: WorkplaceRuleView = { rootPath: "/", rows: [], displayByPath: new Map(), dirPathSet: new Set(), fileSet: new Set(), allDirs: new Set(), dirRuleMap: new Map(), fileRuleMap: new Map(), mtimeByPath: new Map(), dirMtimeByPath: new Map(), fileCountByDir: new Map(), smartRules: [] };
    return {
        evaluateRuleView: async () => Result.ok(emptyRuleView),
        materializeLiveView: async () => Result.ok({ listRows: [], filetreeDisplay: "" }),
        materializePersistBlock: async () => Result.ok({ workplaceDisplay }),
        renderFileTree: async () => Result.ok(""),
    };
}

/** 空 layout（仅运行时 chat）。 */
export const emptyPromptLayout = {
    persist: [],
    dynamic: [],
} as const;
