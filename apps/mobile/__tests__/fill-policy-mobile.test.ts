import {type WorkplaceDirRule} from '@novel-master/core/model/workplace';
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
        // 历史遗留值 `full` 不在现行 FillPolicy 联合里：模拟旧持久化行的边界断言。
        const form = DirRuleForm.toForm({
            dirPath: '/docs',
            sortField: 'name',
            sortOrder: 'asc',
            headCount: 1,
            tailCount: 0,
            fillPolicy: 'full',
            ruleEnabled: true,
        } as WorkplaceDirRule);
        expect(form.fillPolicy).toBe('hidden');
        // 新键形（Step 12）：dirPath 原样回填进表单初值。
        expect(form.dirPath).toBe('/docs');
    });
});

describe('DirRuleForm.defaults', () => {
    it('uses Core default header fill', () => {
        expect(DirRuleForm.defaults('/docs').fillPolicy).toBe('header');
        expect(DirRuleForm.defaults('/docs').ruleEnabled).toBe(true);
    });
});

describe('DirRuleForm.empty', () => {
    it('无持久化规则时 ruleEnabled 为 false', () => {
        expect(DirRuleForm.empty('/docs').ruleEnabled).toBe(false);
    });
});
