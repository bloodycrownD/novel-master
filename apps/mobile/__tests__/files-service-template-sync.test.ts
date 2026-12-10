/**
 * FilesService 模板同步两口的同参委托单测（mobile-boundary 分层复核补缺）。
 *
 * 背景：useVfsFileManager / template-sync-button 两个 hook 测试的替身都落在
 * files 行的 sessionTemplatePull / sessionTemplatePush 上（hook 侧断言不再穿透到
 * sessions），于是 files 工厂 → deps.sessions 那一截单行转发失去覆盖——本文件把它
 * 钉住：sessionId 同参透传、各调一次、Result 原样透传（成功与失败通道都要）。
 * 服务 impl 单测走「直调工厂 + 字面量假 deps」（spec §10.2），不经登记表。
 */
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import {FilesService} from '@/lib/service/files/impl/files.service';

const mockPull = jest.fn();
const mockPush = jest.fn();

const files = new FilesService({
    vfs: jest.fn(),
    workplace: jest.fn(),
    sessions: {pullSessionTemplate: mockPull, pushSessionTemplate: mockPush} as never,
    userVfsTurnManager: {} as never,
    userVfsTurnRepo: {isUnifiedToolTurnEnabled: () => true} as never,
    vfsIoRepo: {} as never,
} as never);

beforeEach(() => jest.clearAllMocks());

describe('FilesService 模板同步两口的同参委托', () => {
    it('sessionTemplatePull 把 sessionId 原样透传给 sessions.pullSessionTemplate，成功 Result 原样返回', async () => {
        const result = {ok: true as const, value: undefined};
        mockPull.mockResolvedValueOnce(result);
        await expect(files.sessionTemplatePull('s-1')).resolves.toBe(result);
        expect(mockPull).toHaveBeenCalledTimes(1);
        expect(mockPull).toHaveBeenCalledWith('s-1');
    });

    it('sessionTemplatePush 把 sessionId 原样透传给 sessions.pushSessionTemplate，失败 Result 同样原样透传', async () => {
        const failure = {ok: false as const, error: new Error('push failed')};
        mockPush.mockResolvedValueOnce(failure);
        await expect(files.sessionTemplatePush('s-2')).resolves.toBe(failure);
        expect(mockPush).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith('s-2');
    });
});
