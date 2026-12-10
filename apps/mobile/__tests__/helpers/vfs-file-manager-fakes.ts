/**
 * vfs-file.manager / user-vfs-turn.manager 单测共用的内存 Fake 与 runtime stub
 * （原 vfs-operations.service.test.ts 拆分而来；只 mock 底层与 userVfsTurn 端口
 * 五方法，manager 编排逻辑全部真实执行——op 构造收回 core internal，形状由
 * core 的 build-user-vfs-turn-op 测试锁，这里锁参数透传）。
 */
import {Path} from '@novel-master/core/common';
import {AppError} from '@novel-master/core/common';
import type {VfsListEntry} from '@novel-master/core/model/vfs';
import type {VfsService} from '@novel-master/core/service/vfs';
import type {WorkplaceService} from '@novel-master/core/service/workplace';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

export type FakeEntry = {path: string; kind: 'file' | 'directory'; relativePath: string};

/** 类已退役：FakeVfs 抛 legacy mapper 手搓旧形态对象（name + 字符串短码）。 */
export function notFound(path: string): AppError {
    return new AppError('VFS_NOT_FOUND', {
        detail: `Path not found: ${path}`,
        path,
    });
}

export class FakeVfs {
    files = new Map<string, string>();
    dirs = new Set<string>();
    mkdirCalls: string[] = [];
    /** 注入 delete 失败的路径（模拟批量删除中某项失联）。 */
    failDelete = new Set<string>();
    /** delete 调用记录（含 options：断言 cleanupRules 是否随删除传进 core）。 */
    deleteCalls: {path: string; options?: {recursive?: boolean; cleanupRules?: unknown}}[] = [];

    async read(path: string) {
        const content = this.files.get(path);
        if (content !== undefined) {
            return {ok: true as const, value: {path, content, version: 1, mtimeMs: 0}};
        }
        if (this.dirs.has(path)) {
            return {
                ok: false as const,
                error: new AppError('VFS_IS_DIRECTORY', {
                    detail: `Path is a directory: ${path}`,
                    path,
                }),
            };
        }
        return {ok: false as const, error: notFound(path)};
    }

    async list(dir: string, options?: {recursive?: boolean}) {
        const normalized =
            dir !== '/' && dir.endsWith('/') ? dir.slice(0, -1) : dir;
        const prefix = normalized === '/' ? '/' : `${normalized}/`;
        const out: FakeEntry[] = [];
        if (this.dirs.has(normalized)) {
            out.push({path: normalized, kind: 'directory', relativePath: ''});
        }
        const collect = (path: string, kind: 'file' | 'directory') => {
            if (path === normalized || !path.startsWith(prefix)) {
                return;
            }
            const rest = path.slice(prefix.length);
            if (!options?.recursive && rest.includes('/')) {
                return;
            }
            // relativePath 参照点 = 入参 dir（readdir 语义），换算走核心层 Path.relative。
            const relativePath = Path.relative(normalized, path);
            if (!relativePath.ok) {
                return;
            }
            out.push({path, kind, relativePath: relativePath.value});
        };
        for (const d of this.dirs) {
            collect(d, 'directory');
        }
        for (const f of this.files.keys()) {
            collect(f, 'file');
        }
        return {ok: true as const, value: out as VfsListEntry[]};
    }

    async mkdir(path: string) {
        this.mkdirCalls.push(path);
        this.dirs.add(path);
        return {ok: true as const, value: undefined};
    }

    async write(path: string, content: string) {
        this.files.set(path, content);
        return {ok: true as const, value: {version: 1}};
    }

    async delete(path: string, options?: {recursive?: boolean; cleanupRules?: unknown}) {
        this.deleteCalls.push({path, options});
        if (this.failDelete.has(path)) {
            return {ok: false as const, error: notFound(path)};
        }
        const normalized =
            path.endsWith('/') && path !== '/' ? path.slice(0, -1) : path;
        this.files.delete(normalized);
        this.dirs.delete(normalized);
        for (const key of [...this.files.keys()]) {
            if (key.startsWith(`${normalized}/`)) {
                this.files.delete(key);
            }
        }
        for (const dir of [...this.dirs]) {
            if (dir.startsWith(`${normalized}/`)) {
                this.dirs.delete(dir);
            }
        }
        return {ok: true as const, value: undefined};
    }

    async renamePath(from: string, to: string) {
        const content = this.files.get(from);
        if (content === undefined) {
            return {ok: false as const, error: notFound(from)};
        }
        const normalizedTo = to !== '/' && to.endsWith('/') ? to.slice(0, -1) : to;
        this.files.delete(from);
        this.files.set(normalizedTo, content);
        return {ok: true as const, value: undefined};
    }

    async renamePrefix(oldDir: string, newDir: string) {
        if (!this.dirs.has(oldDir)) {
            return {ok: false as const, error: notFound(oldDir)};
        }
        const remap = (path: string): string =>
            path === oldDir
                ? newDir
                : path.startsWith(`${oldDir}/`)
                ? `${newDir}${path.slice(oldDir.length)}`
                : path;
        for (const dir of [...this.dirs]) {
            this.dirs.delete(dir);
            this.dirs.add(remap(dir));
        }
        for (const [key, value] of [...this.files.entries()]) {
            this.files.delete(key);
            this.files.set(remap(key), value);
        }
        return {ok: true as const, value: undefined};
    }
}

export function makeUserVfsTurnPort(options?: {rulesCleanupFails?: boolean; onRulesCleanup?: (path: string) => void}) {
    /** userVfsTurn 端口调用记录（五方法合一后按方法名 + 参数透传锁）。 */
    const portCalls: {sessionId: string; method: string; args: unknown[]}[] = [];
    const userVfsTurn = {
        createFile: async (sessionId: string, path: string, content?: string) => {
            portCalls.push({sessionId, method: 'createFile', args: [path, content]});
            return {ok: true as const};
        },
        mkdir: async (sessionId: string, path: string) => {
            portCalls.push({sessionId, method: 'mkdir', args: [path]});
            return {ok: true as const};
        },
        rename: async (sessionId: string, from: string, to: string) => {
            portCalls.push({sessionId, method: 'rename', args: [from, to]});
            return {ok: true as const};
        },
        save: async (sessionId: string, p: unknown) => {
            portCalls.push({sessionId, method: 'save', args: [p]});
            return {ok: true as const};
        },
        delete: async (sessionId: string, path: string, recursive?: boolean) => {
            portCalls.push({sessionId, method: 'delete', args: [path, recursive]});
            return {ok: true as const};
        },
        /** R4 会话通道删除补偿编排 fake：与核心 deleteEntryWithRulesCleanup 同参同果（删后补 deleteRules，失败沿 err 回传）。 */
        deleteEntryWithRulesCleanup: async (params: {sessionId: string; path: string; recursive?: boolean}) => {
            portCalls.push({sessionId: params.sessionId, method: 'deleteEntryWithRulesCleanup', args: [params.path, params.recursive]});
            options?.onRulesCleanup?.(params.path);
            if (options?.rulesCleanupFails) {
                return {ok: false as const, error: new AppError('WORKPLACE_INVALID_RULE_ROW', {detail: '规则清理失败'})};
            }
            return {ok: true as const, value: undefined};
        },
    } as unknown as MobileNovelMasterRuntime['userVfsTurn'];
    return {userVfsTurn, portCalls};
}

/** workplace 工厂假件（镜像 runtime.workplace 形态）：按根路径现建实例，deleteRules 调用按根路径记录。 */
export function makeWorkplace(options?: {deleteRulesFails?: boolean}) {
    const deleteRulesCalls: {rootPath: string; path: string}[] = [];
    const workplace = (rootPath: string) => ({
        rootPath,
        deleteRules: async (path: string) => {
            deleteRulesCalls.push({rootPath, path});
            if (options?.deleteRulesFails) {
                return {ok: false as const, error: new AppError('WORKPLACE_INVALID_RULE_ROW', {detail: '规则清理失败'})};
            }
            return {ok: true as const, value: undefined};
        },
    }) as unknown as WorkplaceService;
    return {workplace, deleteRulesCalls};
}

export function seededVfs(): FakeVfs {
    const vfs = new FakeVfs();
    vfs.files.set('/a.md', 'content-a');
    vfs.files.set('/b.md', 'content-b');
    vfs.dirs.add('/old');
    vfs.dirs.add('/old/sub');
    vfs.files.set('/old/sub/note.md', 'note');
    vfs.dirs.add('/target');
    vfs.files.set('/target/keep.md', 'keep');
    return vfs;
}

export function asVfs(fake: FakeVfs): VfsService {
    return fake as unknown as VfsService;
}
