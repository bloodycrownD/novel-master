import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Container} from '@/lib/container';
import type {Agent} from '@novel-master/core/model/agent';

// AgentsService 的取件已收敛到核心行（persistentStateService / agentService）：
// 壳用例只验「行派生 + currentId 拼装 + 选择写指针」，核心服务经 registry mock 供桩。
jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {CoreServices} = require('@novel-master/core/registry') as {CoreServices: {get: jest.Mock}};

const mockSetCurrentAgentId = jest.fn(async () => undefined);
const mockGetCurrentAgentId = jest.fn(
    async () => ({ok: true as const, value: undefined as string | undefined}),
);
// 选择器行编排已收核心（AgentPickerRows.from：subagent 过滤与坏文件 label 回退在派生侧）；
// 壳用例按 T8 口径只验「合并清单透传 + currentId 拼装」。
const mockQueryMerged = jest.fn(async (): Promise<{ok: true; value: Agent[]}> => ({ok: true, value: []}));

/** 造一条 valid 的合并清单条目（AgentPickerRows.from 只读 id/valid/definition.name/definition.mode）。 */
function agentRow(id: string, name: string, mode: string = 'primary'): Agent {
    return {id, valid: true, definition: {name, mode}} as unknown as Agent;
}

/** 核心行供桩后取真 AgentsService（类内取值属性调用时现取 mock 核心行）。 */
function service() {
    CoreServices.get.mockImplementation((name: string) => {
        if (name === 'persistentStateService') {
            return {getCurrentAgentId: mockGetCurrentAgentId, setCurrentAgentId: mockSetCurrentAgentId};
        }
        if (name === 'agentService') {
            return {queryMergedByProjectId: mockQueryMerged};
        }
        return {};
    });
    Container.register('yamlDocumentManager', {exportWithDialog: jest.fn(), importWithDialog: jest.fn()} as never);
    return Container.get('agentsService');
}

describe('AgentPickerModal (picker service)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetCurrentAgentId.mockResolvedValue({ok: true as const, value: undefined});
        mockQueryMerged.mockResolvedValue({ok: true as const, value: []});
    });

    it('T-P2: loadPickerRows returns no rows when registry empty', async () => {
        const loaded = await service().loadPickerRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([]);
        expect(mockQueryMerged).toHaveBeenCalledTimes(1);
    });

    it('T-P1: selectWorkspaceAgent calls setCurrentAgentId', async () => {
        await service().selectWorkspaceAgent('a2');
        expect(mockSetCurrentAgentId).toHaveBeenCalledWith('a2');
    });

    it('marks first row current when no explicit current agent id', () => {
        const {isPickerRowSelected} = service();
        expect(isPickerRowSelected('a1', 0, undefined)).toBe(true);
        expect(isPickerRowSelected('a2', 1, undefined)).toBe(false);
    });

    it('picker 行数据由合并清单派生（display label 由核心 AgentPickerRows 给出）', async () => {
        mockQueryMerged.mockResolvedValue({
            ok: true as const,
            value: [agentRow('a1', 'Alpha'), agentRow('a2', 'Beta')],
        });

        const labeled = await service().loadPickerRows();
        if (!labeled.ok) throw labeled.error;
        expect(labeled.value.rows).toEqual([
            {agentId: 'a1', label: 'Alpha'},
            {agentId: 'a2', label: 'Beta'},
        ]);
    });

    it('T-AC7: 选择器行不含 subagent（过滤在核心 AgentPickerRows.from，壳透传合并清单）', async () => {
        mockQueryMerged.mockResolvedValue({
            ok: true as const,
            value: [agentRow('primary', 'Primary', 'primary'), agentRow('helper', 'Helper', 'subagent')],
        });

        const loaded = await service().loadPickerRows();
        if (!loaded.ok) throw loaded.error;
        expect(loaded.value.rows).toEqual([{agentId: 'primary', label: 'Primary'}]);
    });
});