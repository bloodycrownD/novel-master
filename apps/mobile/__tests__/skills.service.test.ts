/**
 * 技能域服务单测：exportZip 按树内绝对路径经 vfsIoService 行导出，再经 vfsIoDocumentManager
 * 另存为（completed / cancelled 走 Outcome）；R2 三成员（previewSkillZip / importSkillZip /
 * createSkillDoc）与 projects 经窄句柄薄委托透传（统一路径模型：域归属由路径编码）。
 * 对象装配拍板后服务改类、依赖改取值属性现取：假件填 fake-services 槽位再 new。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Cancelled, Completed, Result} from '@novel-master/core/common';
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {SkillsService} from '@/lib/service/skills/impl/skills.service';

const mockExportZip = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSaveExportBytes = jest.fn<(...args: unknown[]) => Promise<unknown>>();

beforeEach(() => {
    jest.clearAllMocks();
});

describe('skills.service', () => {
    it('成员是登记行的取值属性薄委托（构造零取件，service() 逐次现取）', async () => {
        const rows = ['row'];
        const list = jest.fn<() => Promise<unknown>>().mockResolvedValue(Result.ok(rows));
        const outcome = {ok: true as const, value: {written: 1, skipped: 0}};
        const preview = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(outcome);
        const importZip = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(outcome);
        const createDoc = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(outcome);
        const core = {previewSkillZip: preview, importSkillZip: importZip, createSkillDoc: createDoc};
        const coreSkills = jest.fn<() => unknown>().mockReturnValue(core);
        fakeServices('coreSkills', coreSkills);
        fakeServices('vfsIoService', {exportZip: mockExportZip});
        fakeServices('vfsIoDocumentManager', {saveExportBytes: mockSaveExportBytes});
        fakeServices('projects', {list});

        const service = new SkillsService();

        // 惰性现取：装配不触发 coreSkills 行读取；每次 service() 现取一次（换代靠行缓存清空的取件语义）。
        expect(coreSkills).not.toHaveBeenCalled();
        service.service();
        service.service();
        expect(coreSkills).toHaveBeenCalledTimes(2);
        // R2 三成员 / projects：同参委托 deps.skills() 实例、返回值原样透传。
        const bytes = new Uint8Array();
        const importParams = {domain: 'global' as const, bytes, name: 'a', displayName: 'A', description: 'd'};
        const createParams = {domain: 'global' as const, name: 'a', displayName: 'A', description: 'd', bodyVariant: 'mobile' as const};
        const handle = service.service();
        await expect(handle.previewSkillZip(bytes)).resolves.toBe(outcome);
        expect(preview).toHaveBeenCalledWith(bytes);
        await expect(handle.importSkillZip(importParams)).resolves.toBe(outcome);
        expect(importZip).toHaveBeenCalledWith(importParams);
        await expect(handle.createSkillDoc(createParams)).resolves.toBe(outcome);
        expect(createDoc).toHaveBeenCalledWith(createParams);
        await expect(service.projects.list()).resolves.toEqual(Result.ok(rows));
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('exportZip：按传入绝对路径发出，completed / cancelled Outcome 原样返回', async () => {
        const exportedBytes = new Uint8Array([1, 2, 3]);
        const completedOutcome = Result.ok(new Completed(undefined));
        const cancelledOutcome = Result.ok(new Cancelled('user-stop'));
        mockExportZip.mockResolvedValue(Result.ok(exportedBytes));
        mockSaveExportBytes.mockResolvedValueOnce(completedOutcome).mockResolvedValueOnce(cancelledOutcome);
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfsIoService', {exportZip: mockExportZip});
        fakeServices('vfsIoDocumentManager', {saveExportBytes: mockSaveExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        await expect(service.exportZip('/meta/skills/a')).resolves.toBe(completedOutcome);
        expect(mockExportZip).toHaveBeenNthCalledWith(1, {baseDirectory: '/meta/skills/a', paths: ['/meta/skills/a']});
        expect(mockSaveExportBytes).toHaveBeenNthCalledWith(1, exportedBytes, 'a.zip');
        await expect(service.exportZip('/projects/p1/meta/skills/b', {fileName: 'b.zip'})).resolves.toBe(cancelledOutcome);
        expect(mockExportZip).toHaveBeenNthCalledWith(2, {baseDirectory: '/projects/p1/meta/skills/b', paths: ['/projects/p1/meta/skills/b']});
        expect(mockSaveExportBytes).toHaveBeenNthCalledWith(2, exportedBytes, 'b.zip');
    });

    it('exportZip：走单目录平铺分支（包根即技能目录本身）', async () => {
        // 2026-12-06 拍板「导出 ZIP 不套一层目录」的锁：技能导出以技能目录为
        // baseDirectory 且只选该目录，zip 条目相对技能目录（平铺）。
        const exportedBytes = new Uint8Array([9]);
        mockExportZip.mockResolvedValue(Result.ok(exportedBytes));
        mockSaveExportBytes.mockResolvedValue(Result.ok(new Completed(undefined)));
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfsIoService', {exportZip: mockExportZip});
        fakeServices('vfsIoDocumentManager', {saveExportBytes: mockSaveExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        await service.exportZip('/meta/skills/a', {fileName: 'a.zip'});

        expect(mockExportZip).toHaveBeenCalledWith({baseDirectory: '/meta/skills/a', paths: ['/meta/skills/a']});
        expect(mockSaveExportBytes).toHaveBeenCalledWith(exportedBytes, 'a.zip');
    });

    it('exportZip：失败沿 Result.err 原样返回', async () => {
        const failure = new Error('boom');
        mockExportZip.mockResolvedValue(Result.err(failure));
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfsIoService', {exportZip: mockExportZip});
        fakeServices('vfsIoDocumentManager', {saveExportBytes: mockSaveExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        const exported = await service.exportZip('/meta/skills/a');

        expect(!exported.ok && exported.error).toBe(failure);
    });
});
