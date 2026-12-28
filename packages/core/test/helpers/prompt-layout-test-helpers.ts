/**
 * Agent runner 测试用 sessionKkv / worktree mock。
 */
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";
import type { FileCacheRepository } from "../../src/internal/domain/repository/session-kkv/impl/file-cache.repository.js";
import type { WorkplaceManager } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import type { WorkplaceRuleView } from "../../src/api/model/workplace/workplace-rule-view.js";

type MemorySessionKkv = SessionKkvPort & { listKeys(sessionId: string, domain: string): Promise<Result<string[], AppError>> };

/** 进程内内存 {@link SessionKkvPort}（单测用；listKeys 仅测试断言辅助）。 */
export function createMemorySessionKkv(): MemorySessionKkv {
    const map = new Map<string, string>();
    const slot = (sessionId: string, domain: string, key: string) =>
        `${sessionId}\0${domain}\0${key}`;
    return {
        async get(sessionId, domain, key) {
            return Result.ok(map.get(slot(sessionId, domain, key)) ?? null);
        },
        async getByKeys(sessionId, domain, keys) {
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

/**
 * 同后端的 file_cache 仓储假件：域字面量与生产仓储一致（"file_cache"），读写清转调
 * 内存 kkv。file_cache 域改走 FileCacheRepository 行后，单测用它把内存 kkv 垫进
 * fileCacheRepository 行（clear-session-prompt-caches / load-or-fill 同款）。
 */
export function fileCacheRepositoryOverSessionKkv(kkv: MemorySessionKkv): FileCacheRepository {
    const port = {
        // 内存 kkv 的 get 直接回原始值（无信封），与仓储端口的 string | null 同形
        get: (sessionId: string, key: string) => kkv.get(sessionId, "file_cache", key),
        getByKeys: (sessionId: string, keys: readonly string[]) => kkv.getByKeys(sessionId, "file_cache", keys),
        set: (sessionId: string, key: string, value: string) => kkv.set(sessionId, "file_cache", key, value),
        clear: (sessionId: string) => kkv.clearDomain(sessionId, "file_cache"),
    };
    return port as unknown as FileCacheRepository;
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
