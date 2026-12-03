/**
 * 技能域服务单测：exportZip 经注册表 vfsIo.exportBytes 发出，deps 里的 io / projects 原样透传。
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
        const deps = {skills, globalMetaVfs: jest.fn(), projectMetaVfs: jest.fn(), projects: {}, vfsIo: {}} as unknown as SkillsServiceDeps;

        const service = createSkillsService(deps);

        expect(service.service).toBe(skills);
        expect(service.metaVfs.global).toBe(deps.globalMetaVfs);
        expect(service.metaVfs.project).toBe(deps.projectMetaVfs);
        expect(service.projects).toBe(deps.projects);
        expect(service.vfsIo).toBe(deps.vfsIo);
        expect(skills).not.toHaveBeenCalled();
    });

    it('exportZip：默认根目录，saved / cancelled 原样返回', async () => {
        const scope = {kind: 'global-meta'} as const;
        const io = {};
        const projects = {};
        mockExportBytes.mockResolvedValueOnce(Result.ok('saved')).mockResolvedValueOnce(Result.ok('cancelled'));
        const service = createSkillsService({skills: jest.fn(), globalMetaVfs: jest.fn(), projectMetaVfs: jest.fn(), projects, vfsIo: io} as unknown as SkillsServiceDeps);

        expect((await service.exportZip(scope)).value).toBe('saved');
        expect(mockExportBytes).toHaveBeenCalledWith({io, projects, scope, format: 'zip', path: '/'});
        expect((await service.exportZip(scope, {directoryPath: '/meta/skills/a', fileName: 'a.zip'})).value).toBe('cancelled');
        expect(mockExportBytes).toHaveBeenLastCalledWith({io, projects, scope, format: 'zip', path: '/meta/skills/a', fileName: 'a.zip'});
    });

    it('exportZip：失败沿 Result.err 原样返回', async () => {
        const failure = new Error('boom');
        mockExportBytes.mockResolvedValue(Result.err(failure));
        const service = createSkillsService({skills: jest.fn(), globalMetaVfs: jest.fn(), projectMetaVfs: jest.fn(), projects: {}, vfsIo: {}} as unknown as SkillsServiceDeps);

        const exported = await service.exportZip({kind: 'global-meta'});

        expect(!exported.ok && exported.error).toBe(failure);
    });
});
