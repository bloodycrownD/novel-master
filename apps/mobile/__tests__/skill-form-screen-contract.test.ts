/**
 * SkillFormScreen（mobile 技能表单页）源码契约——承接原 NewSkillModal 的
 * ZIP 导入分支契约 + 新表单页的接线约定（技能服务端口收敛后形态）：
 * - CR D-1（断言对象搬家）：新建 / 导入落盘的先后保证住核心编排
 *   （SkillsService.insert 内部：域内查重 → SKILL.md 转出 → 落盘）；屏幕侧锁
 *   「唯一提交入口」——新建与导入都经 skills.insert({skill, files})，不得绕过
 *   直打 vfsIo.import / 保留名门旧链。
 * - edit 三行就地提交走 updateByParams(location, skill) 交改后的 Skill 实体
 *   （改名用 .with({name})，核心层迁移目录并整篇重写 SKILL.md）；删除走
 *   deleteByParams(location)。front matter 重写不再经 lib/logic/skills/skill-ui
 *   再导出（本地薄壳，不再导出被收回零件），屏幕无私有 front matter 实现。
 * - 技能名称（目录名）行可编辑：suggestSkillName 出建议值随展示名跟随
 *   （用户手改后不再跟随）。
 *
 * 整屏组件依赖太重（runtime/keyboard/modal），按本仓惯例钉源码契约。
 *
 * 源码契约测豁免（tests/G-3）：表单页依赖导航、键盘避让与弹层体系，
 * TestRenderer 行为化需 mock 整条链；本文件锁的是提交入口与失败分流形态、
 * 名称生成接线，属于调用时序契约，源码断言保留。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const src = readFileSync(
    join(__dirname, '..', 'src', 'screens', 'skills', 'SkillFormScreen.tsx'),
    'utf8',
);
const skillUiSrc = readFileSync(join(__dirname, '..', 'src', 'lib', 'logic', 'skills', 'skill-ui.ts'), 'utf8');

describe('SkillFormScreen 提交入口源码契约（CR D-1，技能服务端口收敛后形态）', () => {
    it('D-1：新建 / 导入都经唯一入口 skills.insert({skill, files})（查重与落盘住核心），不得绕过直打落盘 / 保留名门', () => {
        // 顺序保证（查重 → SKILL.md 转出 → 落盘）住核心 insert 编排内（核心 port
        // 契约），屏幕侧锁唯一提交入口与无绕过。
        expect(src).toContain("Container.get('skills').insert({skill, files})");
        expect(src).not.toContain('vfsIo.import(');
        expect(src).not.toContain('assertSkillNameNotReservedForCreate(');
    });

    it('重写分支随编排进核心：提交失败分流停表单（不假成功），屏幕不直写文件、无零件残留', () => {
        // 失败分流：!submitted.ok → toast 核心层错误并 return（失败即中止不假成功）。
        expect(src).toMatch(/if \(!submitted\.ok\) \{/);
        // 落盘与 front matter 重写都在核心：屏幕不再出现 writeSkillFile 与零件。
        expect(src).not.toContain('writeSkillFile(');
        expect(src).not.toContain('SkillFrontMatterRewriter');
        expect(src).not.toContain('NewSkillDoc');
        // 文件写入版本校验已整体下线（last-write-wins）：全文不得再出现
        // readSkillFile / expectedVersion 残留。
        expect(src).not.toContain('readSkillFile(');
        expect(src).not.toContain('expectedVersion');
        // 页面不直接碰 runtime：技能调用一律经 Container.get('skills')
        expect(src).not.toMatch(/\bruntime\./);
    });
});

describe('SkillFormScreen 经服务行消费 core 单源与名称生成', () => {
    it('提交经 skills 服务行调 insert（新建与导入同一入口），无私有实现', () => {
        expect(src).toContain("Container.get('skills').insert({skill, files})");
        // 私有实现不存在：不得出现旧签名的函数定义
        expect(src).not.toMatch(/function withFrontMatterValues\(/);
    });

    it('skill-ui.ts 为本地薄壳：不再再导出被收回零件（无 core/common 边）', () => {
        expect(skillUiSrc).not.toMatch(/export \{SkillFrontMatterRewriter\} from/);
        expect(skillUiSrc).not.toMatch(/export \{NewSkillDoc\} from/);
        expect(skillUiSrc).not.toContain('@novel-master/core/common');
    });

    it('技能名称可编辑：建议值随展示名生成（suggestSkillName），用户手改后不再跟随（nameTouched）', () => {
        expect(src).toMatch(/import \{suggestSkillName\} from '@\/lib\/logic\/skills\/skill-name-suggest'/);
        expect(src).toMatch(/suggestSkillName\(displayName\)/);
        // 跟随开关：手改过（nameTouched）就不再被展示名变化覆盖，清空后恢复跟随。
        expect(src).toMatch(/nameTouched/);
    });

    it('edit 改名就地提交：.with({name}) 构改后实体再经 updateByParams（核心层目录迁移单源），提交前解包 Result', () => {
        expect(src).toMatch(/\.with\(\{name: next\}\)/);
        const commitIdx = src.indexOf("const r = await Container.get('skills').updateByParams(editTarget, nextSkill)");
        const okIdx = src.indexOf('if (!r.ok)');
        expect(commitIdx).toBeGreaterThanOrEqual(0);
        expect(okIdx).toBeGreaterThan(commitIdx);
    });
});