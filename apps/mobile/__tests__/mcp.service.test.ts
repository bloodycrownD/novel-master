/**
 * 手机端 MCP 服务（api/mcp/mcp.service）：核心包 McpService 端口的手机端实现，
 * 每个方法把参数原样交给核心包 mcpService 行，返回值原样上行。
 * OAuth 浏览器跳转与 deep link 回调在 mcp-oauth-service.test.ts 里覆盖。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';
import {McpServer} from '@novel-master/core/model/mcp';

jest.mock('react-native', () => ({
    Linking: {openURL: jest.fn(), getInitialURL: jest.fn(), addEventListener: jest.fn()},
}));
jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));

import {CoreServices} from '@novel-master/core/registry';
import {McpService} from '@/api/mcp/mcp.service';

const mockCoreGet = CoreServices.get as unknown as jest.Mock<(name: string) => unknown>;

function server(id: string): McpServer {
    return new McpServer(id, '', true, 'http', `https://${id}.example.com/mcp`, 'bearer', `mcp/${id}/bearer`, {timeoutMs: 120_000});
}

describe('McpService（手机端端口转发）', () => {
    let core: Record<string, jest.Mock>;
    let service: McpService;

    beforeEach(() => {
        core = {
            queryByParams: jest.fn(),
            queryById: jest.fn(),
            insert: jest.fn(),
            updateByParams: jest.fn(),
            deleteById: jest.fn(),
            updateToolStatus: jest.fn(),
            renameById: jest.fn(),
            prime: jest.fn(),
            reload: jest.fn(),
            listServersSync: jest.fn(),
            setBearerKey: jest.fn(),
            clearBearerKey: jest.fn(),
            hasBearerKey: jest.fn(),
            oauthStates: jest.fn(),
            authorized: jest.fn(),
            connect: jest.fn(),
            connectUnconnected: jest.fn(),
            serverStatuses: jest.fn(),
            serverTools: jest.fn(),
            closeAll: jest.fn(),
            startOAuth: jest.fn(),
            handleOAuthCallback: jest.fn(),
        };
        mockCoreGet.mockReset().mockReturnValue(core);
        service = new McpService();
    });

    it('行 CRUD 与工具状态 / 换编号：参数原样交核心并返回核心结果', async () => {
        const serverRow = server('a');
        const changes = {id: 'a', description: 'new'};
        const query = {enabled: true};
        const updateResult = Result.ok(1);
        const renameResult = Result.ok({oauthMigrated: true});
        core.queryByParams.mockResolvedValue(Result.ok([serverRow]));
        core.queryById.mockResolvedValue(Result.ok(serverRow));
        core.insert.mockResolvedValue(Result.ok(undefined));
        core.updateByParams.mockResolvedValue(updateResult);
        core.deleteById.mockResolvedValue(Result.ok(undefined));
        core.updateToolStatus.mockResolvedValue(Result.ok(undefined));
        core.renameById.mockResolvedValue(renameResult);

        await expect(service.queryByParams(query)).resolves.toEqual(Result.ok([serverRow]));
        await expect(service.queryById(query)).resolves.toEqual(Result.ok(serverRow));
        await expect(service.insert(serverRow)).resolves.toEqual(Result.ok(undefined));
        await expect(service.updateByParams(changes)).resolves.toBe(updateResult);
        await expect(service.deleteById('a')).resolves.toEqual(Result.ok(undefined));
        await expect(service.updateToolStatus('a', 'tool', 'disabled')).resolves.toEqual(Result.ok(undefined));
        await expect(service.renameById('old', serverRow)).resolves.toBe(renameResult);

        expect(core.queryByParams).toHaveBeenCalledWith(query);
        expect(core.queryById).toHaveBeenCalledWith(query);
        expect(core.insert).toHaveBeenCalledWith(serverRow);
        expect(core.updateByParams).toHaveBeenCalledWith(changes);
        expect(core.deleteById).toHaveBeenCalledWith('a');
        expect(core.updateToolStatus).toHaveBeenCalledWith('a', 'tool', 'disabled');
        expect(core.renameById).toHaveBeenCalledWith('old', serverRow);
        expect(mockCoreGet).toHaveBeenCalledWith('mcpService');
    });

    it('镜像与密钥 / 授权面：逐方法转调核心 mcpService 行', async () => {
        const servers = [server('a')];
        const bearer = Result.ok(true);
        const auth = Result.ok(false);
        const states = Result.ok([{serverId: 'a', authorized: true}]);
        core.prime.mockResolvedValue(undefined);
        core.reload.mockResolvedValue(Result.ok(servers));
        core.listServersSync.mockReturnValue(servers);
        core.setBearerKey.mockResolvedValue(Result.ok(undefined));
        core.clearBearerKey.mockResolvedValue(Result.ok(undefined));
        core.hasBearerKey.mockResolvedValue(bearer);
        core.oauthStates.mockResolvedValue(states);
        core.authorized.mockResolvedValue(auth);

        await expect(service.prime()).resolves.toBe(undefined);
        await expect(service.reload()).resolves.toEqual(Result.ok(servers));
        expect(service.listServersSync()).toBe(servers);
        await expect(service.setBearerKey('a', 'key')).resolves.toEqual(Result.ok(undefined));
        await expect(service.clearBearerKey('a')).resolves.toEqual(Result.ok(undefined));
        await expect(service.hasBearerKey('a')).resolves.toBe(bearer);
        await expect(service.oauthStates()).resolves.toBe(states);
        await expect(service.authorized('a')).resolves.toBe(auth);

        expect(core.prime).toHaveBeenCalledWith();
        expect(core.reload).toHaveBeenCalledWith();
        expect(core.setBearerKey).toHaveBeenCalledWith('a', 'key');
        expect(core.clearBearerKey).toHaveBeenCalledWith('a');
        expect(core.hasBearerKey).toHaveBeenCalledWith('a');
        expect(core.oauthStates).toHaveBeenCalledWith();
        expect(core.authorized).toHaveBeenCalledWith('a');
    });

    it('连接面与 OAuth 接缝：逐方法转调核心 mcpService 行', async () => {
        const status = {serverId: 'a', state: 'ready' as const};
        const statuses = [status];
        const tools = [{serverId: 'a', toolName: 'x'}];
        const startResult = Result.ok({authorizeUrl: 'https://auth.example.com'});
        const callback = {code: 'c', state: 's', error: undefined};
        core.connect.mockResolvedValue(status);
        core.connectUnconnected.mockResolvedValue(undefined);
        core.serverStatuses.mockReturnValue(statuses);
        core.serverTools.mockReturnValue(tools);
        core.closeAll.mockResolvedValue(undefined);
        core.startOAuth.mockResolvedValue(startResult);
        core.handleOAuthCallback.mockResolvedValue(Result.ok(undefined));

        await expect(service.connect('a')).resolves.toBe(status);
        await expect(service.connectUnconnected()).resolves.toBe(undefined);
        expect(service.serverStatuses()).toBe(statuses);
        expect(service.serverTools('a')).toBe(tools);
        await expect(service.closeAll()).resolves.toBe(undefined);
        await expect(service.startOAuth('a', 'nm://oauth/callback')).resolves.toBe(startResult);
        await expect(service.handleOAuthCallback('a', callback)).resolves.toEqual(Result.ok(undefined));

        expect(core.connect).toHaveBeenCalledWith('a');
        expect(core.connectUnconnected).toHaveBeenCalledWith();
        expect(core.serverTools).toHaveBeenCalledWith('a');
        expect(core.closeAll).toHaveBeenCalledWith();
        expect(core.startOAuth).toHaveBeenCalledWith('a', 'nm://oauth/callback');
        expect(core.handleOAuthCallback).toHaveBeenCalledWith('a', callback);
    });
});
