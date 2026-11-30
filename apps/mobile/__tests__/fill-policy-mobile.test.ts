import {DirRuleForm, FillPolicyMobile} from '@/ui/vfs-file-manager/dir-rule-form'

describe('normalizeFillPolicyForMobile', () => {
    it('maps full to hidden', () => {
        expect(FillPolicyMobile.normalize('full')).toBe('hidden');
    });

    it('passes through filename, header, hidden', () => {
        expect(FillPolicyMobile.normalize('filename')).toBe('filename');
        expect(FillPolicyMobile.normalize('header')).toBe('header');
        expect(FillPolicyMobile.normalize('hidden')).toBe('hidden');
    });
});

describe('DirRuleForm.toForm', () => {
    it('maps historical full fill to hidden in form', () => {
        const form = DirRuleForm.toForm({
            logicalPath: '/docs',
            sortField: 'name',
            sortOrder: 'asc',
            headCount: 1,
            tailCount: 0,
            fillPolicy: 'full',
            ruleEnabled: true,
        });
        expect(form.fillPolicy).toBe('hidden');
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
