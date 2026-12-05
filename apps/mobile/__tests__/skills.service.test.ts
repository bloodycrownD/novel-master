/**
 * 技能域服务单测：exportZip 按树内绝对路径经注册表 vfsIo.exportBytes 发出，
 * deps 里的 io / projects 原样透传（统一路径模型：域归属由路径编码）。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/errors';
import type {SkillsServiceDeps} from '@/lib/service/skills/skills.service';
import {createSkillsService} from '@/lib/service/skills/skills.service';

const mockExportBytes = jest.fn();
jest.mock('@/lib/repository/repositories', () => ({
    Repositories: {get: () => ({vfsIo: {exportBytes: mockExportBytes}})},
}));

beforeEach(() => {
    jest.clearAllMocks();
});

describe('skills.service', () => {
    it('成员直接露出 deps（service 保持惰性工厂）', () => {
        const skills = jest.fn();
        const deps = {skills, vfsIo: {}, projects: {}} as unknown as SkillsServiceDeps;

        const service = createSkillsService(deps);

        expect(service.service).toBe(skills);
        expect(service.vfsIo).toBe(deps.vfsIo);
        expect(service.projects).toBe(deps.projects);
        expect(skills).not.toHaveBeenCalled();
    });

    it('exportZip：按传入绝对路径发出，saved / cancelled 原样返回', async () => {
        const io = {};
        mockExportBytes.mockResolvedValueOnce(Result.ok('saved')).mockResolvedValueOnce(Result.ok('cancelled'));
        const service = createSkillsService({skills: jest.fn(), vfsIo: io} as unknown as SkillsServiceDeps);

        expect((await service.exportZip('/meta/skills/a')).value).toBe('saved');
        expect(mockExportBytes).toHaveBeenCalledWith({io, format: 'zip', path: '/meta/skills/a'});
        expect((await service.exportZip('/projects/p1/meta/skills/b', {fileName: 'b.zip'})).value).toBe('cancelled');
        expect(mockExportBytes).toHaveBeenLastCalledWith({io, format: 'zip', path: '/projects/p1/meta/skills/b', fileName: 'b.zip'});
    });

    it('exportZip：失败沿 Result.err 原样返回', async () => {
        const failure = new Error('boom');
        mockExportBytes.mockResolvedValue(Result.err(failure));
        const service = createSkillsService({skills: jest.fn(), vfsIo: {}} as unknown as SkillsServiceDeps);

        const exported = await service.exportZip('/meta/skills/a');

        expect(!exported.ok && exported.error).toBe(failure);
    });
});
