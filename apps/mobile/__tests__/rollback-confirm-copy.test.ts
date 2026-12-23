import {describe, expect, it} from '@jest/globals';
// RollbackConfirmView 已随 service-rules §一表 14 收进 internal，descriptor 成员由
// ChatParts 吸收：对象装配后核心出口单例退役，descriptor 逻辑本体即 RollbackConfirmView
// 零件（chatParts 行的成员本体），直测零件与生产行为同源。
import {RollbackConfirmView} from '../../../packages/core/dist/internal/domain/component/message/rollback-confirm.js';
import {chatTranslator} from '@/lib/utils/i18n/chat';

describe('rollback-confirm-copy (mobile)', () => {
    it('T-M1: undo_send primary 含「及之后」', () => {
        const message = chatTranslator(RollbackConfirmView.descriptor('undo_send', 'primary'));
        expect(message).toMatch(/及之后/);
        expect(message).toMatch(/撤销相关文件修改/);
    });

    it('rewind primary 含「之后」但不含「及之后」', () => {
        const message = chatTranslator(RollbackConfirmView.descriptor('rewind', 'primary'));
        expect(message).toMatch(/之后/);
        expect(message).not.toMatch(/及之后/);
    });
});
