/**
 * FilesService 模板同步两口的同参委托单测（mobile-boundary 分层复核补缺）。
 *
 * 背景：useVfsFileManager / template-sync-button 两个 hook 测试的替身都落在
 * files 行的 sessionTemplatePull / sessionTemplatePush 上（hook 侧断言不再穿透到
 * sessions），于是 files 工厂 → deps.sessions 那一截单行转发失去覆盖——本文件把它
 * 钉住：sessionId 同参透传、各调一次、Result 原样透传（成功与失败通道都要）。
 * 服务 impl 单测的对象装配改道（原直调工厂 + 字面量假 deps）：假件登记进
 * 登记表后取 files 行（类内取值属性调用时现取）。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';

const mockPull = jest.fn<(sessionId: string) => Promise<Result<void, AppError>>>();
const mockPush = jest.fn<(sessionId: string) => Promise<Result<void, AppError>>>();

Container.register('sessions', {pullSessionTemplate: mockPull, pushSessionTemplate: mockPush} as never);
const files = Container.get('files');

beforeEach(() => {
    jest.clearAllMocks();
});

describe('FilesService 模板同步两口的同参委托', () => {
    it('sessionTemplatePull 把 sessionId 原样透传给 sessions.pullSessionTemplate，成功 Result 原样返回', async () => {
        const result = Result.ok(undefined);
        mockPull.mockResolvedValueOnce(result);
        await expect(files.sessionTemplatePull('s-1')).resolves.toBe(result);
        expect(mockPull).toHaveBeenCalledTimes(1);
        expect(mockPull).toHaveBeenCalledWith('s-1');
    });

    it('sessionTemplatePush 把 sessionId 原样透传给 sessions.pushSessionTemplate，失败 Result 同样原样透传', async () => {
        const failure = Result.err(new AppError('PROVIDER_HTTP_ERROR', {detail: 'push failed'}));
        mockPush.mockResolvedValueOnce(failure);
        await expect(files.sessionTemplatePush('s-2')).resolves.toBe(failure);
        expect(mockPush).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith('s-2');
    });
});
