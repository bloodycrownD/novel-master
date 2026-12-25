/**
 * agent-yaml.service：AgentsService 壳的 YAML 导出/导入编排与错误映射（T8 口径）。
 *
 * 架构收敛后：壳的 exportYaml/importYaml 负责核心编解码编排（queryAgentFromGlobal →
 * encode → exportWithDialog；importWithDialog → decode → insert），而对话框流（临时文件 +
 * 另存框 / pick + keepLocalCopy + 读文件，含非 .yaml 拒绝）已下沉到 YamlDocumentManager，
 * 由 document-io.test.ts 逐条覆盖。本套 mock 核心 agentService 行与 yamlDocumentManager 行，
 * 只锁壳的编排形状与红线 R8 错误映射（yaml_export_failed / yaml_invalid 前缀）。
 *
 * 旧版按「壳转调核心 exportYaml/importYaml」立意（注入 agentsRepository 假件验转调），
 * 该结构随对象装配改道退役：壳现在自己 decode/encode 并 insert，无独立可注入的核心 yaml 方法。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {AppError, Result, ErrorMessage} from '@novel-master/core/common';
import {AgentYamlCodec} from '@novel-master/core/model/agent';
import {FormatError} from '@/lib/errors/format-error';
import {Container} from '@/lib/container';

// AgentsService 取件已收敛到核心行 + 容器行：agentService（query/insert）经 CoreServices 现取，
// 对话框编排经 Container 的 yamlDocumentManager 行现取。两者都在调用时现取 mock，故可逐用例换桩。
jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {CoreServices} = require('@novel-master/core/registry') as {CoreServices: {get: jest.Mock}};

const mockQueryAgentFromGlobal = jest.fn();
const mockInsert = jest.fn();
const mockExportWithDialog = jest.fn();
const mockImportWithDialog = jest.fn();

/** 最小合法 wire YAML（persist/dynamic 均为空 map，过 decode/encode 的三区布局校验）。 */
const VALID_YAML = 'schemaVersion: 1\nname: A\nprompts:\n  persist: {}\n  dynamic: {}\n';

/** mock 核心 agentService 行 + yamlDocumentManager 行后取真 AgentsService（类内取值属性调用时现取）。 */
function yamlService() {
    CoreServices.get.mockImplementation((name: string) => {
        if (name === 'agentService') {
            return {queryAgentFromGlobal: mockQueryAgentFromGlobal, insert: mockInsert};
        }
        return {};
    });
    Container.register('yamlDocumentManager', {exportWithDialog: mockExportWithDialog, importWithDialog: mockImportWithDialog} as never);
    return Container.get('agentsService');
}

describe('agent-yaml.service（壳编排：导出）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('exportYaml：query → encode → exportWithDialog 返回 saved', async () => {
        const decoded = AgentYamlCodec.decode(VALID_YAML);
        expect(decoded.ok).toBe(true);
        mockQueryAgentFromGlobal.mockResolvedValue(decoded);
        mockExportWithDialog.mockResolvedValue('saved');
        const result = await yamlService().exportYaml('a1');
        expect(result).toEqual({ok: true, value: 'saved'});
        // 壳把编码后的 YAML 全文 + `${agentId}.agent.yaml` 文件名交给对话框编排。
        expect(mockExportWithDialog).toHaveBeenCalledWith(expect.any(String), 'a1.agent.yaml');
    });

    it('exportYaml：query 失败套「YAML 导出失败」前缀沿 Result 接力（红线 R8 映射留宿主）', async () => {
        mockQueryAgentFromGlobal.mockResolvedValue(Result.err(new AppError('AGENT_NOT_FOUND', {agentId: 'a1', detail: 'missing'})));
        const result = await yamlService().exportYaml('a1');
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(ErrorMessage.userOf(result.error)).toEqual({key: 'error.agent.yaml_export_failed', params: expect.objectContaining({reason: expect.any(String)})});
    });

    it('exportYaml：登记无此智能体 → 不落对话框，Result 失败', async () => {
        mockQueryAgentFromGlobal.mockResolvedValue(Result.ok(null));
        const result = await yamlService().exportYaml('a1');
        expect(result.ok).toBe(false);
        expect(mockExportWithDialog).not.toHaveBeenCalled();
    });
});

describe('agent-yaml.service（壳编排：导入与错误映射）', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('importYaml：对话框喂 YAML 全文 → decode → insert 落盘成功', async () => {
        // 真 importWithDialog 把读到的 YAML 全文交给 consume 回调；这里以 mock 复现该转交。
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<Result<void, Error>>) => consume(VALID_YAML));
        mockInsert.mockResolvedValue(Result.ok(undefined));
        const result = await yamlService().importYaml('a1');
        expect(result).toEqual({ok: true, value: undefined});
        // 壳用 YAML 原文构造 Agent 落盘：source 是全文、decoded 是解码结果（valid=true）。
        expect(mockInsert).toHaveBeenCalledTimes(1);
        const inserted = mockInsert.mock.calls[0]![0] as {id: string; source: string; valid: boolean};
        expect(inserted.id).toBe('a1');
        expect(inserted.source).toBe(VALID_YAML);
        expect(inserted.valid).toBe(true);
    });

    it('importYaml：insert 拒绝未知工具 → 壳套「YAML 无效」前缀（红线 R8 映射）', async () => {
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<Result<void, Error>>) => consume(VALID_YAML));
        mockInsert.mockResolvedValue(Result.err(new AppError('AGENT_INVALID_TOOL_POLICY', {detail: 'Unknown tool: no_such_tool_xyz'})));
        const result = await yamlService().importYaml('a1');
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(FormatError.format(result.error)).toContain('no_such_tool_xyz');
        expect(ErrorMessage.userOf(result.error)).toEqual({key: 'error.agent.yaml_invalid', params: expect.objectContaining({reason: expect.stringContaining('no_such_tool_xyz')})});
    });

    it('importYaml：decode 失败（非法 YAML）→ 壳套「YAML 无效」前缀', async () => {
        // prompts.persist 不是 map → decode 三区布局校验拒绝 → 壳映射 yaml_invalid（未触达 insert）。
        mockImportWithDialog.mockImplementation(async (consume: (yaml: string) => Promise<Result<void, Error>>) => consume('schemaVersion: 1\nname: A\nprompts:\n  persist: notamap\n  dynamic: {}\n'));
        const result = await yamlService().importYaml('a1');
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(ErrorMessage.userOf(result.error)).toEqual({key: 'error.agent.yaml_invalid', params: expect.objectContaining({reason: expect.any(String)})});
        expect(mockInsert).not.toHaveBeenCalled();
    });
});