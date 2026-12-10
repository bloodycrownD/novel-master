import {describe, expect, it, jest} from '@jest/globals';
import {AgentsServiceImpl} from '@/lib/service/agents/impl/agents.service'
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {AgentsServiceDeps} from '@/lib/service/agents/port/agents.port';

// 选择器行编排已收核心（R1 pickerRows）；壳用例按 T8 口径只验 currentId 拼装与转调。
const mockPickerRows = jest.fn(async () => ({
    ok: true as const,
    value: [
        {agentId: 'agent-a', label: '显示名-agent-a'},
        {agentId: 'workspace-agent', label: '显示名-workspace-agent'},
    ] as const,
}));

// core 移除 workspace 回退层后，SessionAgentConfig = { agentId, modelId? }。
function service(sessionAgentConfig: {agentId: string; modelId?: string}) {
    const sessions = {
        getSessionAgentConfig: jest.fn(async () => ({ok: true as const, value: sessionAgentConfig})),
        updateSessionAgentConfig: jest.fn(async () => sessionAgentConfig),
    };
    const state = {getCurrentAgentId: jest.fn(async () => 'workspace-agent'), setCurrentAgentId: jest.fn(), getCurrentModelId: jest.fn()};
    const svc = new AgentsServiceImpl({
        agentsRepo: {pickerRows: mockPickerRows} as unknown as AgentRegistryService,
        state,
        sessions,
        coreProviders: {list: jest.fn()},
        providerModels: {selectableList: jest.fn()},
        yamlDocumentManager: {exportWithDialog: jest.fn(), importWithDialog: jest.fn()},
    } as unknown as AgentsServiceDeps);
    return {svc, sessions, state};
}

describe('session 级 agent picker', () => {
    it('loadSessionAgentPickerRows：currentId 直接取会话 agentId', async () => {
        const {svc, sessions} = service({agentId: 'agent-a'});
        const loaded = await svc.picker.loadSessionRows('sess-1');
        if (!loaded.ok) throw loaded.error;
        const result = loaded.value;
        expect(result.currentId).toBe('agent-a');
        expect(result.rows).toHaveLength(2);
        expect(result.rows[0]).toEqual({
            agentId: 'agent-a',
            label: '显示名-agent-a',
        });
        expect(sessions.getSessionAgentConfig).toHaveBeenCalledWith('sess-1');
    });

    it('selectSessionAgent：写会话 agentId，不动 workspace 全局指针', async () => {
        const {svc, sessions, state} = service({agentId: 'agent-b'});
        await svc.picker.selectSession('sess-1', 'agent-a');
        expect(sessions.updateSessionAgentConfig).toHaveBeenCalledWith(
            'sess-1',
            {
                agentId: 'agent-a',
            },
        );
        // 不该碰 workspace 全局 state：picker.selectSession 闭包只触达 sessions。
        expect(state.getCurrentAgentId).not.toHaveBeenCalled();
        expect(state.setCurrentAgentId).not.toHaveBeenCalled();
    });
});
