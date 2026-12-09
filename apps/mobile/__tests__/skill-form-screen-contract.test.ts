/**
 * SkillFormScreen（mobile 技能表单页）源码契约——承接原 NewSkillModal 的
 * ZIP 导入分支契约 + 新表单页的接线约定：
 * - CR D-1：zip 落盘前过保留名新建门（assertSkillNameNotReservedForCreate）。
 * - front matter 重写经 lib/logic/skills/skill-ui 再导出消费 core 单源。
 * - 技能名称（目录名）行可编辑：suggestSkillName 出建议值随展示名跟随
 *   （用户手改后不再跟随）；edit 三行就地提交走 updateSkillInfo 单字段 commit
 *   （改名走 newName），writeSkillFile 经 writeSkillDoc helper 解包 Result。
 *
 * 整屏组件依赖太重（runtime/keyboard/modal），按本仓惯例钉源码契约。
 *
 * 源码契约测豁免（tests/G-3）：表单页依赖导航、键盘避让与弹层体系，
 * TestRenderer 行为化需 mock 整条链；本文件锁的是 zip 落盘前的保留名
 * 校验顺序、重写分支的直写形态与名称生成接线，属于调用时序契约，源码断言保留。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const src = readFileSync(
    join(__dirname, '..', 'src', 'screens', 'skills', 'SkillFormScreen.tsx'),
    'utf8',
);
const skillUiSrc = readFileSync(join(__dirname, '..', 'src', 'lib', 'logic', 'skills', 'skill-ui.ts'), 'utf8');

describe('SkillFormScreen ZIP 导入源码契约（CR D-1）', () => {
    it('D-1：vfsIo.import 之前过保留名新建门，拒绝时不落盘', () => {
        const assertIdx = src.indexOf('assertSkillNameNotReservedForCreate(');
        // 登记表时代：屏幕经 Services.get('skills') 具名取件，vfsIo.import 调用面变为
        // `Services.get('skills').vfsIo.import(`——字面量同步（断言语义「先保留名门后落盘」不变）。
        const importIdx = src.indexOf("Services.get('skills').vfsIo.import(");
        expect(assertIdx).toBeGreaterThanOrEqual(0);
        expect(importIdx).toBeGreaterThanOrEqual(0);
        // 校验必须发生在 zip 落盘之前（同名 await 调用，抛错即中止后续落盘）
        expect(assertIdx).toBeLessThan(importIdx);
        // 调用形态：域 + 名 + project 域 projectId（排版容忍，锁首参为 domain 变量名）
        expect(src).toMatch(/assertSkillNameNotReservedForCreate\(\s*domainArg,/);
    });

    it('重写分支经 writeSkillDoc helper 直写 writeSkillFile（解包 Result），无 readSkillFile / expectedVersion 残留', () => {
        // 重写分支（表单值与 zip 元数据不一致时触发）：分支内走 writeSkillDoc（helper 体内 writeSkillFile）。
        const branchIdx = src.indexOf('imported.preview.name !== skillName');
        expect(branchIdx).toBeGreaterThanOrEqual(0);
        // writeSkillDoc helper：定义与两处调用都在（writeSkillDoc 出现 ≥3 次），
        // 且失败分流在 helper 体内（!w.ok → toast + false，失败即中止不假成功）。
        expect(src).toContain('writeSkillFile(');
        expect(src.match(/writeSkillDoc/g)!.length).toBeGreaterThanOrEqual(3);
        const helperIdx = src.indexOf('const writeSkillDoc = useCallback(');
        expect(helperIdx).toBeGreaterThanOrEqual(0);
        expect(helperIdx).toBeLessThan(branchIdx);
        expect(src).toMatch(/if \(!w\.ok\) \{/);
        // 文件写入版本校验已整体下线（last-write-wins）：全文不得再出现
        // readSkillFile / expectedVersion 残留。
        expect(src).not.toContain('readSkillFile(');
        expect(src).not.toContain('expectedVersion');
        // 页面不直接碰 runtime：技能调用一律经 Services.get().skills
        expect(src).not.toMatch(/\bruntime\./);
    });
});

describe('SkillFormScreen 消费 core 单源与名称生成', () => {
    it('经 skill-ui 再导出消费 SkillFrontMatterValues，无私有实现', () => {
        expect(src).toMatch(/import \{SkillFrontMatterValues, NewSkillDoc\} from '@\/lib\/logic\/skills\/skill-ui'/);
        // 私有实现不存在：不得出现旧签名的函数定义
        expect(src).not.toMatch(/function withFrontMatterValues\(/);
    });

    it('skill-ui.ts 再导出来自 core 单源', () => {
        expect(skillUiSrc).toMatch(
            /export \{SkillFrontMatterValues\} from '@novel-master\/core\/common'/,
        );
    });

    it('技能名称可编辑：建议值随展示名生成（suggestSkillName），用户手改后不再跟随（nameTouched）', () => {
        expect(src).toMatch(/import \{suggestSkillName\} from '@\/lib\/logic\/skills\/skill-name-suggest'/);
        expect(src).toMatch(/suggestSkillName\(displayName\)/);
        // 跟随开关：手改过（nameTouched）就不再被展示名变化覆盖，清空后恢复跟随。
        expect(src).toMatch(/nameTouched/);
    });

    it('edit 改名就地提交：updateSkillInfo 的 newName（核心层目录迁移单源），提交前解包 Result', () => {
        expect(src).toMatch(/\{newName: next\}/);
        // 登记表时代：空参 get 改具名取件（守卫规则十一②），字面量同步。
        const commitIdx = src.indexOf("const r = await Services.get('skills').service().updateSkillInfo(");
        const okIdx = src.indexOf('if (!r.ok)');
        expect(commitIdx).toBeGreaterThanOrEqual(0);
        expect(okIdx).toBeGreaterThan(commitIdx);
    });
});
