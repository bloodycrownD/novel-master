/**
 * T-S2 复制与 T-D1 删除的拦截、清内存编排已收进核心包（复制防重 PROJECT_BUSY_COPYING、
 * 删除只做标记 + EVENT_PROJECT_DELETED 事件驱动清缓存），手机端服务退为项目仓储的
 * 直通面：这里断言各方法对 projectRepository / core 条目的转调形态与错误透传。core 项目
 * 假件登记为核心条目（真仓储读条目），假件成员名用改名后的 getById / deleteByIds。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError} from '@novel-master/core/common';
import {CoreServices} from '@novel-master/core/registry';
import {fakeServices} from '../test-utils/fake-services';
import {ProjectRepository} from '@/lib/repository/project/impl/project.repository';
import {ProjectsService} from '@/lib/service/projects/impl/projects.service';

const busyError = new AppError('PROJECT_BUSY');

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return {promise, resolve};
}

function makeDeps(): Deps {
    const projects = {
        list: jest.fn(async () => []),
        getById: jest.fn(),
        create: jest.fn(),
        rename: jest.fn(),
        deleteByIds: jest.fn(async () => ({ok: true, value: undefined})),
        copy: jest.fn(async () => ({
            ok: true,
            value: {id: 'copy', name: 'P (copy)'},
        })),
    };
    // 真仓储读核心条目假件：成员名与改名后的 core 端口一致（getById / deleteByIds），
    // core 假件上的断言原样保留。
    CoreServices.install({projects: projects as never});
    fakeServices('projectRepository', new ProjectRepository());
    return {projects} as unknown as Deps;
}

type Deps = {
    projects: Record<
        | 'list'
        | 'getById'
        | 'create'
        | 'rename'
        | 'deleteByIds'
        | 'copy',
        jest.Mock
    >;
};

beforeEach(() => {
    jest.clearAllMocks();
});

describe('ProjectsService copy（T-S2）', () => {
    it('复制未完成时再次触发不再被手机端拦截（防重收进核心包）：core.copy 每次触发都调', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: {id: string}}>();
        deps.projects.copy.mockImplementation(() => pending.promise);
        const service = new ProjectsService();

        const first = service.copy('p1');
        expect(deps.projects.copy).toHaveBeenCalledTimes(1);
        // 手机端不再拦（原 'ignored' 静默分支已删）：第二次照常发出，由核心包
        // 返回 PROJECT_BUSY_COPYING 拒绝（拦截语义由核心包测试承接）。
        const second = service.copy('p1');
        expect(deps.projects.copy).toHaveBeenCalledTimes(2);

        pending.resolve({ok: true, value: {id: 'copy'}});
        expect(await first).toEqual({ok: true, value: {id: 'copy'}});
        expect(await second).toEqual({ok: true, value: {id: 'copy'}});
    });

    it('复制成功：副本项目原样带回', async () => {
        const deps = makeDeps();
        const service = new ProjectsService();
        expect(await service.copy('p1')).toEqual({
            ok: true,
            value: {id: 'copy', name: 'P (copy)'},
        });
        expect(deps.projects.copy).toHaveBeenCalledTimes(1);
        expect(deps.projects.copy.mock.calls[0]).toEqual(['p1']);
    });

    it('core.copy 失败：错误原样带回', async () => {
        const deps = makeDeps();
        deps.projects.copy.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const service = new ProjectsService();
        const copied = await service.copy('p1');
        expect(copied.ok).toBe(false);
        if (!copied.ok) {
            expect(copied.error.key).toBe('CHAT_NOT_FOUND');
        }
    });
});

describe('ProjectsService deleteByIds（T-D1）', () => {
    it('成功：一次标记整批、参数原样透传（清内存改由核心包 EVENT_PROJECT_DELETED 事件订阅承接）', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: undefined}>();
        deps.projects.deleteByIds.mockImplementation(() => pending.promise);
        const service = new ProjectsService();

        const flow = service.deleteByIds(['p1', 'p2']);
        // 标记完成前：调用已发出，一次整批。
        expect(deps.projects.deleteByIds).toHaveBeenCalledTimes(1);
        expect(deps.projects.deleteByIds.mock.calls[0][0]).toEqual(['p1', 'p2']);

        pending.resolve({ok: true, value: undefined});
        expect(await flow).toEqual({ok: true, value: undefined});
    });

    it('忙碌：PROJECT_BUSY 错误原样带回', async () => {
        const deps = makeDeps();
        deps.projects.deleteByIds.mockImplementation(async () => ({
            ok: false as const,
            error: busyError,
        }));
        const service = new ProjectsService();

        const deleted = await service.deleteByIds(['p1']);
        expect(deleted.ok).toBe(false);
        if (!deleted.ok) {
            expect(deleted.error.key).toBe('PROJECT_BUSY');
        }
    });

    it('重复触发不再被手机端拦截（删除中锁收进核心包）：core.deleteByIds 每次触发都调', async () => {
        const deps = makeDeps();
        const pending = deferred<{ok: boolean; value: undefined}>();
        deps.projects.deleteByIds.mockImplementation(() => pending.promise);
        const service = new ProjectsService();

        const first = service.deleteByIds(['p1']);
        // 手机端不再拦（原静默忽略分支已删）：第二次照常发出。核心包按
        // 「项目不存在或已删除」拒绝重复删除（CHAT_NOT_FOUND，界面提示删除失败），
        // 该语义由核心包测试承接。
        const second = service.deleteByIds(['p1']);
        expect(deps.projects.deleteByIds).toHaveBeenCalledTimes(2);

        pending.resolve({ok: true, value: undefined});
        expect(await first).toEqual({ok: true, value: undefined});
        expect(await second).toEqual({ok: true, value: undefined});
    });

    it('其他失败：错误原样带回', async () => {
        const deps = makeDeps();
        const service = new ProjectsService();
        deps.projects.deleteByIds.mockImplementation(async () => ({
            ok: false as const,
            error: new AppError('CHAT_NOT_FOUND'),
        }));
        const deleted = await service.deleteByIds(['ghost']);
        expect(deleted.ok).toBe(false);
        if (!deleted.ok) {
            expect(deleted.error).toBeInstanceOf(AppError);
            expect(deleted.error.key).toBe('CHAT_NOT_FOUND');
        }
    });
});
