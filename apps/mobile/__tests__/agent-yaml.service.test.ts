import {describe, expect, it, jest} from '@jest/globals';

const mockSaveDocuments = jest.fn(async (..._args: unknown[]) => undefined);
const mockPick = jest.fn(async (..._args: unknown[]): Promise<Array<{uri: string; name: string}>> => []);
const mockKeepLocalCopy = jest.fn(async (..._args: unknown[]): Promise<Array<{status: string; localUri: string}>> => []);
const mockWriteFile = jest.fn(async (..._args: unknown[]) => undefined);
const mockUnlink = jest.fn(async (..._args: unknown[]) => undefined);
const mockReadFile = jest.fn(async (..._args: unknown[]) => '');

jest.mock('react-native-blob-util', () => ({
    fs: {
        dirs: {CacheDir: '/tmp'},
        writeFile: (...args: any[]) => mockWriteFile(...args),
        unlink: (...args: any[]) => mockUnlink(...args),
        readFile: (...args: any[]) => mockReadFile(...args),
    },
}));

jest.mock('@react-native-documents/picker', () => ({
    errorCodes: {OPERATION_CANCELED: 'OPERATION_CANCELED'},
    isErrorWithCode: (error: any) => Boolean(error?.code),
    isKnownType: () => ({mimeType: null, uti: null}),
    keepLocalCopy: (...args: any[]) => mockKeepLocalCopy(...args),
    pick: (...args: any[]) => mockPick(...args),
    saveDocuments: (...args: any[]) => mockSaveDocuments(...args),
    types: {plainText: 'text/plain'},
}));

import {AgentsServiceImpl} from '@/lib/service/agents/impl/agents.service';
import type {AgentsServiceDeps} from '@/lib/service/agents/port/agents.port';
import {createYamlDocumentManager} from '@/lib/manager/yaml-document.manager';
import {AppError} from '@novel-master/core/common';
import {ErrorMessage} from '@novel-master/core/common';
import {FormatError} from '@/lib/errors/format-error';
import {DocumentIo} from '@/lib/repository/document-io/impl/document-io.repository';
import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';
import type {AgentRegistryService} from '@novel-master/core/service/agent';

/** 壳用例按 T8 口径只验「转调与映射」：agentsRepo 桩按字面量传入类构造（原工厂形态改类）。 */
function yamlService(repo: Partial<AgentRegistryService>): AgentsServiceImpl {
    return new AgentsServiceImpl({agentsRepo: repo as AgentRegistryService, yamlDocumentManager: createYamlDocumentManager({documentIoRepo: DocumentIo, fileIoRepo: RnFileIo})} as unknown as AgentsServiceDeps);
}

describe('agent-yaml.service（端上壳：平台对话框与错误映射）', () => {
    it('exports yaml via temp file + picker save flow', async () => {
        // yaml 与 fileName 由核心 exportYaml 编排给出（红线 R9）；壳只管临时文件与另存框。
        const exportYaml = jest.fn(async () => ({ok: true as const, value: {yaml: 'name: A\nprompts: {}\n', fileName: 'a1.agent.yaml'}}));
        await expect(yamlService({exportYaml}).exportYaml('a1')).resolves.toEqual({ok: true, value: 'saved'});
        expect(mockWriteFile).toHaveBeenCalledWith('/tmp/a1.agent.yaml', 'name: A\nprompts: {}\n', 'utf8');
        expect(mockSaveDocuments).toHaveBeenCalled();
        expect(mockUnlink).toHaveBeenCalledWith('/tmp/a1.agent.yaml');
    });

    it('exportYaml 已知失败套「YAML 导出失败」前缀沿 Result 接力（红线 R8 映射留宿主）', async () => {
        const exportYaml = jest.fn(async () => ({ok: false as const, error: new AppError('AGENT_NOT_FOUND', {detail: 'missing'})}));
        const result = await yamlService({exportYaml}).exportYaml('a1');
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(ErrorMessage.userOf(result.error)).toEqual({key: 'error.agent.yaml_export_failed', params: expect.objectContaining({reason: expect.any(String)})});
    });

    it('rejects non-yaml file names from picker', async () => {
        mockPick.mockResolvedValueOnce([
            {uri: 'file:///sdcard/readme.txt', name: 'readme.txt'},
        ]);
        const importYaml = jest.fn(async () => ({ok: true as const, value: {name: 'x', prompts: {persist: [], dynamic: []}}}));
        await expect(yamlService({importYaml}).importYaml('a1')).rejects.toThrow(/\.yaml/);
        expect(mockKeepLocalCopy).not.toHaveBeenCalled();
        expect(importYaml).not.toHaveBeenCalled();
    });

    it('imports yaml via picker/copy/read and 转调核心 importYaml（yaml 全文透传）', async () => {
        mockPick.mockResolvedValueOnce([
            {uri: 'file:///sdcard/a1.agent.yaml', name: 'a1.agent.yaml'},
        ]);
        mockKeepLocalCopy.mockResolvedValueOnce([
            {status: 'success', localUri: 'file:///tmp/local-a1.agent.yaml'},
        ]);
        mockReadFile.mockResolvedValueOnce(
            'schemaVersion: 1\nname: imported\nprompts: {}\n',
        );
        const importYaml = jest.fn(async () => ({ok: true as const, value: {name: 'imported', prompts: {persist: [], dynamic: []}}}));
        await yamlService({importYaml}).importYaml('a1');
        expect(mockPick).toHaveBeenCalled();
        expect(mockKeepLocalCopy).toHaveBeenCalled();
        expect(mockReadFile).toHaveBeenCalledWith('/tmp/local-a1.agent.yaml', 'utf8');
        // decode / 写入门禁校验 / upsert 落盘都进核心编排；壳转调只透传 agentId 与 yaml 全文。
        expect(importYaml).toHaveBeenCalledWith({agentId: 'a1', yaml: 'schemaVersion: 1\nname: imported\nprompts: {}\n'});
    });
});

describe('agent-yaml.service 核心编排语义（壳转调与映射契约）', () => {
    // R1 后 decode / 写入门禁校验 / upsert 落盘都进核心 importYaml；本组按 T8 口径
    // 只锁「壳」的转调形状与红线 R8 错误映射。decode 错误键（CONFIG_DECODE_INVALID_SCHEMA /
    // AGENT_INVALID_SCHEMA）与未知工具拒绝的真源断言随 §一表 1/5 搬家核心
    // （packages/core/test/agent/agent-definition-io.test.ts、agent-definition.test.ts:130、
    // agent-tool-policy.test.ts:123/:133——mcp 在名单内同批锁定），此处不再重复直构核心服务。

    /** 与 encode(toWire) 应产出内容一致的手写 YAML（wire 形态）。 */
    const MCP_TOOLS_YAML = `schemaVersion: 1
name: mcp-agent
prompts:
  persistEnabled: false
  dynamicEnabled: false
  persist: {}
  dynamic: {}
tools:
  allow:
    - search
    - mcp
    - curl
`;

    const PLAIN_TOOLS_YAML = `schemaVersion: 1
name: plain-agent
prompts:
  persistEnabled: false
  dynamicEnabled: false
  persist: {}
  dynamic: {}
tools:
  allow:
    - search
    - curl
`;

    /** 让 picker/keepLocalCopy/readFile 把 yamlText 喂进 importYaml。 */
    function stubPickRead(yamlText: string): void {
        mockPick.mockResolvedValueOnce([
            {uri: 'file:///sdcard/round-trip.agent.yaml', name: 'round-trip.agent.yaml'},
        ]);
        mockKeepLocalCopy.mockResolvedValueOnce([
            {status: 'success', localUri: 'file:///tmp/local-round-trip.agent.yaml'},
        ]);
        mockReadFile.mockResolvedValueOnce(yamlText);
    }

    it('导入：mcp 工具集 yaml 全文经壳转调进核心 importYaml', async () => {
        stubPickRead(MCP_TOOLS_YAML);
        const importYaml = jest.fn(async () => ({ok: true as const, value: {name: 'mcp-agent', prompts: {persist: [], dynamic: []}}}));
        const result = await yamlService({importYaml}).importYaml('a1');
        expect(result.ok).toBe(true);
        expect(importYaml).toHaveBeenCalledWith({agentId: 'a1', yaml: MCP_TOOLS_YAML});
    });

    it('导入：不含 mcp 的 yaml 全文经壳转调进核心 importYaml', async () => {
        stubPickRead(PLAIN_TOOLS_YAML);
        const importYaml = jest.fn(async () => ({ok: true as const, value: {name: 'plain-agent', prompts: {persist: [], dynamic: []}}}));
        const result = await yamlService({importYaml}).importYaml('a1');
        expect(result.ok).toBe(true);
        expect(importYaml).toHaveBeenCalledWith({agentId: 'a1', yaml: PLAIN_TOOLS_YAML});
    });

    it('tools 里的未知工具名被核心拒绝后，壳套「YAML 无效」前缀（红线 R8 映射）', async () => {
        stubPickRead(`schemaVersion: 1
name: unknown-tool-agent
prompts: {}
tools:
  allow:
    - search
    - no_such_tool_xyz
`);
        // 核心写入门禁（AGENT_INVALID_TOOL_POLICY，文案含未知名）的拒绝语义由
        // agent-tool-policy.test.ts 锁定；此处锁宿主映射：normalizeYaml 把原文放进 {reason}，
        // 界面经 FormatError 取 descriptor 翻译。
        const importYaml = jest.fn(async () => ({ok: false as const, error: new AppError('AGENT_INVALID_TOOL_POLICY', {detail: 'Unknown tool: no_such_tool_xyz'})}));
        const result = await yamlService({importYaml}).importYaml('a1');
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(FormatError.format(result.error)).toContain('no_such_tool_xyz');
        expect(ErrorMessage.userOf(result.error)).toEqual({key: 'error.agent.yaml_invalid', params: expect.objectContaining({reason: expect.stringContaining('no_such_tool_xyz')})});
    });
});
