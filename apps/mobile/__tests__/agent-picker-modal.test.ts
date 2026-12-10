import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {AgentsServiceImpl} from '@/lib/service/agents/impl/agents.service'
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {AgentsServiceDeps} from '@/lib/service/agents/port/agents.port';

const mockSetCurrentAgentId = jest.fn(async () => undefined);
const mockGetCurrentAgentId = jest.fn(
    async () => ({ok: true as const, value: undefined as string | undefined}),
);
// 选择器行编排已收核心（R1 pickerRows：subagent 过滤与坏文件 label 回退在管理器）；
// 壳用例按 T8 口径只验「行透传 + currentId 拼装」。
const mockPickerRows = jest.fn(async (): Promise<{ok: true; value: readonly {agentId: string; label: string}[]}> => ({ok: true, value: []}));

/** deps 假件按字面量传入类构造（T6：createXxx(fakeDeps) → new XxxService(fakeDeps)）。 */
function service(agentsRepo: Partial<AgentRegistryService> = {}) {
    return new AgentsServiceImpl({
        agentsRepo: {pickerRows: mockPickerRows, ...agentsRepo} as unknown as AgentRegistryService,
        state: {getCurrentAgentId: mockGetCurrentAgentId, setCurrentAgentId: mockSetCurrentAgentId, getCurrentModelId: jest.fn()},
        sessions: {getSessionAgentConfig: jest.fn(), updateSessionAgentConfig: jest.fn()},
        coreProviders: {list: jest.fn()},
        providerModels: {selectableList: jest.fn()},
        yamlDocumentManager: {exportWithDialog: jest.fn(), importWithDialog: jest.fn()},
    } as unknown as AgentsServiceDeps);
}

describe('AgentPickerModal (picker service)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCurrentAgentId.mockResolvedValue({ok: true as const, value: undefined});
        mockPickerRows.mockResolvedValue({ok: true as const, value: []});
    });

    it('T-P2: loadAgentPickerRows returns no rows when registry empty', async () => {
        const loaded = await service().picker.loadRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([]);
        expect(mockPickerRows).toHaveBeenCalledTimes(1);
    });

    it('T-P1: selectWorkspaceAgent calls setCurrentAgentId', async () => {
        await service().picker.selectWorkspace('a2');
        expect(mockSetCurrentAgentId).toHaveBeenCalledWith('a2');
    });

    it('marks first row current when no explicit current agent id', () => {
        const {isRowSelected} = service().picker;
        expect(isRowSelected('a1', 0, undefined)).toBe(true);
        expect(isRowSelected('a2', 1, undefined)).toBe(false);
    });

    it('picker 行数据转调核心 pickerRows（display label 由核心编排给出）', async () => {
        mockPickerRows.mockResolvedValue({ok: true as const, value: [{agentId: 'a1', label: 'Alpha'}, {agentId: 'a2', label: 'Beta'}]});

        const labeled = await service().picker.loadRows();
        if (!labeled.ok) throw labeled.error;
        expect(labeled.value.rows).toEqual([
            {agentId: 'a1', label: 'Alpha'},
            {agentId: 'a2', label: 'Beta'},
        ]);
    });

    it('T-AC7: 选择器行不含 subagent（过滤在核心 pickerRows，壳透传）', async () => {
        mockPickerRows.mockResolvedValue({ok: true as const, value: [{agentId: 'primary', label: 'Primary'}, {agentId: 'all', label: 'All'}]});

        const loaded = await service().picker.loadRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([
            {agentId: 'primary', label: 'Primary'},
            {agentId: 'all', label: 'All'},
        ]);
    });
});
