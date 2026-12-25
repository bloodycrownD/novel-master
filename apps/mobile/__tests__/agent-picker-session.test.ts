import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Container} from '@/lib/container';
import type {Agent} from '@novel-master/core/model/agent';

// 选择器行编排已收核心（AgentPickerRows.from）；壳用例按 T8 口径只验 selectedId 拼装与转调。
// 会话读写口改名后（getSessionAgentConfig/setSessionAgentConfig → queryById/updateByParams），
// AgentsService 经核心行取件：sessionRuntimeService（会话）/ agentService（清单）/ persistentStateService（全局指针）。
jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {CoreServices} = require('@novel-master/core/registry') as {CoreServices: {get: jest.Mock}};

const mockSessionQueryById = jest.fn();
const mockSessionUpdateByParams = jest.fn(async () => ({ok: true as const, value: undefined}));
const mockQueryMerged = jest.fn(async (): Promise<{ok: true; value: Agent[]}> => ({ok: true, value: []}));
const mockGetCurrentAgentId = jest.fn(async () => ({ok: true as const, value: undefined as string | undefined}));
const mockSetCurrentAgentId = jest.fn(async () => undefined);

/** 造一条 valid 的合并清单条目（AgentPickerRows.from 只读 id/valid/definition.name/definition.mode）。 */
function agentRow(id: string, name: string): Agent {
    return {id, valid: true, definition: {name, mode: 'primary'}} as unknown as Agent;
}

// core 移除 workspace 回退层后，SessionAgentConfig = { agentId, modelId? }。
function service(sessionAgentConfig: {agentId: string; modelId?: string}) {
    mockSessionQueryById.mockResolvedValue({ok: true, value: {id: 'sess-1', agentConfig: sessionAgentConfig}});
    mockQueryMerged.mockResolvedValue({
        ok: true,
        value: [agentRow('agent-a', '显示名-agent-a'), agentRow('workspace-agent', '显示名-workspace-agent')],
    });
    CoreServices.get.mockImplementation((name: string) => {
        if (name === 'sessionRuntimeService') {
            return {queryById: mockSessionQueryById, updateByParams: mockSessionUpdateByParams};
        }
        if (name === 'agentService') {
            return {queryMergedByProjectId: mockQueryMerged};
        }
        if (name === 'persistentStateService') {
            return {getCurrentAgentId: mockGetCurrentAgentId, setCurrentAgentId: mockSetCurrentAgentId};
        }
        return {};
    });
    Container.register('yamlDocumentManager', {exportWithDialog: jest.fn(), importWithDialog: jest.fn()} as never);
    const svc = Container.get('agentsService');
    return {svc};
}

describe('session 级 agent picker', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCurrentAgentId.mockResolvedValue({ok: true as const, value: undefined});
    });

    it('loadSessionPickerRows：selectedId 直接取会话 agentId', async () => {
        const {svc} = service({agentId: 'agent-a'});
        const loaded = await svc.loadSessionPickerRows('sess-1');
        if (!loaded.ok) throw loaded.error;
        const result = loaded.value;
        expect(result.selectedId).toBe('agent-a');
        expect(result.rows).toHaveLength(2);
        expect(result.rows[0]).toEqual({
            agentId: 'agent-a',
            label: '显示名-agent-a',
        });
        expect(mockSessionQueryById).toHaveBeenCalledWith('sess-1');
    });

    it('selectSessionAgent：写会话 agentId，不动 workspace 全局指针', async () => {
        const {svc} = service({agentId: 'agent-b'});
        await svc.selectSessionAgent('sess-1', 'agent-a');
        expect(mockSessionUpdateByParams).toHaveBeenCalledWith({
            id: 'sess-1',
            agentConfig: {agentId: 'agent-a', modelId: undefined},
        });
        // 不该碰 workspace 全局 state：selectSessionAgent 只触达会话行。
        expect(mockGetCurrentAgentId).not.toHaveBeenCalled();
        expect(mockSetCurrentAgentId).not.toHaveBeenCalled();
    });
});