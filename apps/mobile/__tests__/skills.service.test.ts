/**
 * 技能域服务单测（api/skills/skills.service）：核心包 SkillService 端口的手机端实现，
 * 七个方法逐个把参数原样交给核心包 skillsService 行，返回值原样上行。
 * 另存为 / 选文件是界面动作（SkillsSettingsScreen 直接调系统文件管理器），不在服务内。
 */
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result} from '@novel-master/core/common';

jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));

import {CoreServices} from '@novel-master/core/registry';
import {SkillsService} from '@/api/skills/skills.service';

const mockCoreGet = CoreServices.get as unknown as jest.Mock<(name: string) => unknown>;

describe('SkillsService（手机端端口转发）', () => {
    let core: Record<string, jest.Mock>;
    let service: SkillsService;

    beforeEach(() => {
        core = {
            queryByLocation: jest.fn(),
            queryValidSkillByProjectId: jest.fn(),
            insert: jest.fn(),
            updateByParams: jest.fn(),
            deleteByParams: jest.fn(),
            exportZip: jest.fn(),
            parseZip: jest.fn(),
        };
        mockCoreGet.mockReset().mockReturnValue(core);
        service = new SkillsService();
    });

    it('七个端口方法逐参数原样转调核心 skillsService 行，结果原样上行', async () => {
        const skills = [{name: 'a', domain: 'global'}];
        const location = {domain: 'global' as const, name: 'a'};
        const filter = {domain: 'global' as const};
        const insertParams = {skill: skills[0]};
        const bytes = new Uint8Array([1, 2, 3]);
        const zipInfo = {name: 'a', displayName: 'A'};
        core.queryByLocation.mockResolvedValue(Result.ok(skills));
        core.queryValidSkillByProjectId.mockResolvedValue(Result.ok(skills));
        core.insert.mockResolvedValue(Result.ok(undefined));
        core.updateByParams.mockResolvedValue(Result.ok(undefined));
        core.deleteByParams.mockResolvedValue(Result.ok(undefined));
        core.exportZip.mockResolvedValue(Result.ok(bytes));
        core.parseZip.mockResolvedValue(Result.ok(zipInfo));

        await expect(service.queryByLocation(filter)).resolves.toEqual(Result.ok(skills));
        await expect(service.queryValidSkillByProjectId('p1')).resolves.toEqual(Result.ok(skills));
        await expect(service.insert(insertParams)).resolves.toEqual(Result.ok(undefined));
        await expect(service.updateByParams(location, skills[0]!)).resolves.toEqual(Result.ok(undefined));
        await expect(service.deleteByParams(location)).resolves.toEqual(Result.ok(undefined));
        await expect(service.exportZip(location)).resolves.toEqual(Result.ok(bytes));
        await expect(service.parseZip(bytes)).resolves.toEqual(Result.ok(zipInfo));

        expect(core.queryByLocation).toHaveBeenCalledWith(filter);
        expect(core.queryValidSkillByProjectId).toHaveBeenCalledWith('p1');
        expect(core.insert).toHaveBeenCalledWith(insertParams);
        expect(core.updateByParams).toHaveBeenCalledWith(location, skills[0]);
        expect(core.deleteByParams).toHaveBeenCalledWith(location);
        expect(core.exportZip).toHaveBeenCalledWith(location);
        expect(core.parseZip).toHaveBeenCalledWith(bytes);
        expect(mockCoreGet).toHaveBeenCalledWith('skillsService');
    });

    it('失败沿 Result.err 原样上行（exportZip 例子）', async () => {
        const failure = new Error('boom');
        core.exportZip.mockResolvedValue(Result.err(failure));

        const exported = await service.exportZip({domain: 'global', name: 'a'});

        expect(!exported.ok && exported.error).toBe(failure);
    });
});