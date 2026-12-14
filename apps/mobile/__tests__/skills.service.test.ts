/**
 * 技能域服务单测：exportZip 按树内绝对路径经 vfsIoRepository 行的 exportBytes 发出，
 * R2 三成员（previewSkillZip / importSkillZip / createSkillDoc）与 projects 经
 * 窄句柄薄委托透传（统一路径模型：域归属由路径编码）。
 * 对象装配拍板后服务改类、依赖改取值属性现取：假件填 fake-services 槽位再 new。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
import {fakeServices} from '../test-utils/fake-services';
import {SkillsService} from '@/lib/service/skills/impl/skills.service';

const mockExportBytes = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
});

describe('skills.service', () => {
    it('成员是登记行的取值属性薄委托（构造零取件，service() 逐次现取）', async () => {
        const rows = ['row'];
        const list = jest.fn().mockResolvedValue(rows);
        const outcome = {ok: true as const, value: {written: 1, skipped: 0}};
        const preview = jest.fn().mockResolvedValue(outcome);
        const importZip = jest.fn().mockResolvedValue(outcome);
        const createDoc = jest.fn().mockResolvedValue(outcome);
        const core = {previewSkillZip: preview, importSkillZip: importZip, createSkillDoc: createDoc};
        const coreSkills = jest.fn().mockReturnValue(core);
        fakeServices('coreSkills', coreSkills);
        fakeServices('vfs', jest.fn());
        fakeServices('vfsIoRepository', {exportBytes: mockExportBytes});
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
        await expect(service.projects.list()).resolves.toBe(rows);
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('exportZip：按传入绝对路径发出，saved / cancelled 原样返回', async () => {
        mockExportBytes.mockResolvedValueOnce(Result.ok('saved')).mockResolvedValueOnce(Result.ok('cancelled'));
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfs', jest.fn());
        fakeServices('vfsIoRepository', {exportBytes: mockExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        expect((await service.exportZip('/meta/skills/a')).value).toBe('saved');
        // W4 vfsIoRepository 真化收拢：exportBytes 的 io 形参退役，
        // 断言同步去掉 io 字段（断言语义「按传入绝对路径发出」不变）。
        expect(mockExportBytes).toHaveBeenCalledWith({format: 'zip', path: '/meta/skills/a'});
        expect((await service.exportZip('/projects/p1/meta/skills/b', {fileName: 'b.zip'})).value).toBe('cancelled');
        expect(mockExportBytes).toHaveBeenLastCalledWith({format: 'zip', path: '/projects/p1/meta/skills/b', fileName: 'b.zip'});
    });

    it('exportZip：走单目录平铺分支（不带 paths，包根即技能目录本身）', async () => {
        // 2026-12-06 拍板「导出 ZIP 不套一层目录」的锁：技能导出绝不带 paths（多选导出
        // 才带），exportBytes 据此走 io.export 单目录入口，zip 条目相对技能目录（平铺）。
        mockExportBytes.mockResolvedValue(Result.ok('saved'));
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfs', jest.fn());
        fakeServices('vfsIoRepository', {exportBytes: mockExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        await service.exportZip('/meta/skills/a', {fileName: 'a.zip'});

        const request = mockExportBytes.mock.calls[0]![0] as {paths?: unknown};
        expect(request.paths).toBeUndefined();
    });

    it('exportZip：失败沿 Result.err 原样返回', async () => {
        const failure = new Error('boom');
        mockExportBytes.mockResolvedValue(Result.err(failure));
        fakeServices('coreSkills', jest.fn());
        fakeServices('vfs', jest.fn());
        fakeServices('vfsIoRepository', {exportBytes: mockExportBytes});
        fakeServices('projects', {list: jest.fn()});
        const service = new SkillsService();

        const exported = await service.exportZip('/meta/skills/a');

        expect(!exported.ok && exported.error).toBe(failure);
    });
});
