/**
 * 技能域服务单测：exportZip 按树内绝对路径经 deps.vfsIoRepo.exportBytes 发出，
 * deps 里的 io / projects 经窄句柄薄委托透传（统一路径模型：域归属由路径编码）。
 * deps 直接传字面量假依赖（spec §10.2：impl 单测不 mock 模块）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';
import type {SkillsServiceDeps} from '@/lib/service/skills/port/skills.port';
import {createSkillsService} from '@/lib/service/skills/impl/skills.service';

const mockExportBytes = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
});

describe('skills.service', () => {
    it('成员是 deps 的闭包薄委托（service 保持惰性工厂）', async () => {
        const rows = ['row'];
        const list = jest.fn().mockResolvedValue(rows);
        const outcome = {kind: 'done' as const, written: 1, skipped: 0};
        const importZip = jest.fn().mockResolvedValue(outcome);
        const deps = {skills: jest.fn(), vfs: jest.fn(), vfsIo: {import: importZip}, vfsIoRepo: {exportBytes: mockExportBytes}, projects: {list}} as unknown as SkillsServiceDeps;

        const service = createSkillsService(deps);

        // 惰性工厂：装配不触发 deps.skills；每次 service() 新建一个核心服务并包成句柄（与 runtime.skills() 一致）。
        expect(deps.skills).not.toHaveBeenCalled();
        service.service();
        service.service();
        expect(deps.skills).toHaveBeenCalledTimes(2);
        // vfsIo / projects 普通成员：同参委托 deps、返回值原样透传。
        const req = {format: 'zip' as const, targetDir: '/meta/skills/a', bytes: new Uint8Array(), fileName: '', overwriteConfirmed: true};
        await expect(service.vfsIo.import(req)).resolves.toBe(outcome);
        expect(importZip).toHaveBeenCalledWith(req);
        await expect(service.projects.list()).resolves.toBe(rows);
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('exportZip：按传入绝对路径发出，saved / cancelled 原样返回', async () => {
        const io = {};
        mockExportBytes.mockResolvedValueOnce(Result.ok('saved')).mockResolvedValueOnce(Result.ok('cancelled'));
        const service = createSkillsService({skills: jest.fn(), vfsIo: io, vfsIoRepo: {exportBytes: mockExportBytes}} as unknown as SkillsServiceDeps);

        expect((await service.exportZip('/meta/skills/a')).value).toBe('saved');
        // W4 vfsIoRepo 真化收拢：exportBytes 的 io 形参退役（core import 通道由 deps.vfsIo 自持），
        // 断言同步去掉 io 字段（断言语义「按传入绝对路径发出」不变）。
        expect(mockExportBytes).toHaveBeenCalledWith({format: 'zip', path: '/meta/skills/a'});
        expect((await service.exportZip('/projects/p1/meta/skills/b', {fileName: 'b.zip'})).value).toBe('cancelled');
        expect(mockExportBytes).toHaveBeenLastCalledWith({format: 'zip', path: '/projects/p1/meta/skills/b', fileName: 'b.zip'});
    });

    it('exportZip：走单目录平铺分支（不带 paths，包根即技能目录本身）', async () => {
        // 2026-12-06 拍板「导出 ZIP 不套一层目录」的锁：技能导出绝不带 paths（多选导出
        // 才带），exportBytes 据此走 io.export 单目录入口，zip 条目相对技能目录（平铺）。
        mockExportBytes.mockResolvedValue(Result.ok('saved'));
        const service = createSkillsService({skills: jest.fn(), vfsIo: {}, vfsIoRepo: {exportBytes: mockExportBytes}} as unknown as SkillsServiceDeps);

        await service.exportZip('/meta/skills/a', {fileName: 'a.zip'});

        const request = mockExportBytes.mock.calls[0]![0] as {paths?: unknown};
        expect(request.paths).toBeUndefined();
    });

    it('exportZip：失败沿 Result.err 原样返回', async () => {
        const failure = new Error('boom');
        mockExportBytes.mockResolvedValue(Result.err(failure));
        const service = createSkillsService({skills: jest.fn(), vfsIo: {}, vfsIoRepo: {exportBytes: mockExportBytes}} as unknown as SkillsServiceDeps);

        const exported = await service.exportZip('/meta/skills/a');

        expect(!exported.ok && exported.error).toBe(failure);
    });
});
