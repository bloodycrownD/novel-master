import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {createAgentsService} from '@/lib/service/agents/impl/agents.service'

const mockSetCurrentAgentId = jest.fn(async () => undefined);
const mockGetCurrentAgentId = jest.fn(
    async () => ({ok: true as const, value: undefined as string | undefined}),
);
const mockListAgentIds = jest.fn(async () => [] as string[]);
// 错误通道迁移后 registry.get 走 Result 通道（生产侧 `def.ok` 判定）；
// vfs 统一路径重构后签名是 get(projectId, agentId)，picker 传 undefined 只查全局层。
// 返回类型放宽为 name/mode 宽字符串：mockImplementation 各用例返回不同 mode 字面量。
const mockGet = jest.fn(async (_projectId: string | undefined, id: string): Promise<{ok: true; value: {name: string; mode: string}}> => ({
    ok: true,
    value: {name: 'writer', mode: 'all'},
}));

function mockRuntime() {
    return {
        state: {
            getCurrentAgentId: mockGetCurrentAgentId,
            setCurrentAgentId: mockSetCurrentAgentId,
        },
        agentRegistry: {
            listAgentIds: mockListAgentIds,
            get: mockGet,
        },
        yamlDocumentManager: {exportWithDialog: jest.fn(), importWithDialog: jest.fn()},
    };
}

describe('AgentPickerModal (picker service)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCurrentAgentId.mockResolvedValue({ok: true as const, value: undefined});
        mockListAgentIds.mockResolvedValue([]);
    });

    it('T-P2: loadAgentPickerRows returns no rows when registry empty', async () => {
        const loaded = await createAgentsService(mockRuntime() as never).picker.loadRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([]);
    });

    it('T-P1: selectWorkspaceAgent calls setCurrentAgentId', async () => {
        await createAgentsService(mockRuntime() as never).picker.selectWorkspace('a2');
        expect(mockSetCurrentAgentId).toHaveBeenCalledWith('a2');
    });

    it('marks first row current when no explicit current agent id', () => {
        const {isRowSelected} = createAgentsService(mockRuntime() as never).picker;
        expect(isRowSelected('a1', 0, undefined)).toBe(true);
        expect(isRowSelected('a2', 1, undefined)).toBe(false);
    });

    it('loads agent display labels from registry', async () => {
        mockListAgentIds.mockResolvedValue(['a1', 'a2']);
        mockGet.mockImplementation(async (_projectId: string | undefined, id: string) => ({
            ok: true as const,
            value: {name: id === 'a1' ? 'Alpha' : 'Beta', mode: 'all'},
        }));

        const labeled = await createAgentsService(mockRuntime() as never).picker.loadRows();
        if (!labeled.ok) throw labeled.error;
        expect(labeled.value.rows).toEqual([
            {agentId: 'a1', label: 'Alpha'},
            {agentId: 'a2', label: 'Beta'},
        ]);
    });

    it('T-AC7: filters out agents whose mode is subagent (AC-7)', async () => {
        mockListAgentIds.mockResolvedValue(['primary', 'sub', 'all']);
        mockGet.mockImplementation(async (_projectId: string | undefined, id: string) => {
            if (id === 'primary') {
                return {ok: true as const, value: {name: 'Primary', mode: 'primary'}};
            }
            if (id === 'sub') {
                return {ok: true as const, value: {name: 'Sub', mode: 'subagent'}};
            }
            return {ok: true as const, value: {name: 'All', mode: 'all'}};
        });

        const loaded = await createAgentsService(mockRuntime() as never).picker.loadRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([
            {agentId: 'primary', label: 'Primary'},
            {agentId: 'all', label: 'All'},
        ]);
    });
});
