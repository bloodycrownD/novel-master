import type {VfsEntryRule} from '@novel-master/core/model/vfs';
import {DirRuleForm} from '@/lib/logic/vfs/dir-rule-form'

describe('DirRuleForm.normalizeFillPolicy', () => {
    it('maps full to hidden', () => {
        expect(DirRuleForm.normalizeFillPolicy('full')).toBe('hidden');
    });

    it('passes through filename, header, hidden', () => {
        expect(DirRuleForm.normalizeFillPolicy('filename')).toBe('filename');
        expect(DirRuleForm.normalizeFillPolicy('header')).toBe('header');
        expect(DirRuleForm.normalizeFillPolicy('hidden')).toBe('hidden');
    });
});

describe('DirRuleForm.toForm', () => {
    it('maps historical full fill to hidden in form', () => {
        // 历史遗留值 `full` 不在现行 FillPolicy 联合里：模拟旧持久化规则的边界断言。
        const form = DirRuleForm.toForm({
            kind: 'directory',
            enabled: true,
            sortField: 'name',
            sortOrder: 'asc',
            headCount: 1,
            tailCount: 0,
            fillPolicy: 'full',
        } as VfsEntryRule);
        expect(form).toEqual({
            kind: 'directory',
            enabled: true,
            sortField: 'name',
            sortOrder: 'asc',
            headCount: 1,
            tailCount: 0,
            fillPolicy: 'hidden',
        });
    });

    it('文件规则不经归一化，原样返回', () => {
        const rule: VfsEntryRule = {kind: 'file', inclusionMode: 'hide'};
        expect(DirRuleForm.toForm(rule)).toBe(rule);
    });
});

