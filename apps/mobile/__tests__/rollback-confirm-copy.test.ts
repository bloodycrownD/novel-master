import {describe, expect, it} from '@jest/globals';
// RollbackConfirmView 已随 service-rules §一表 14 收进 internal，descriptor 成员由
// ChatParts 吸收（成员名逐字保留）：改经核心 chat 服务单例直测（chat-link-nav.test 同款）。
import {ChatParts} from '@novel-master/core/service/chat';
import {chatTranslator} from '@/lib/utils/i18n/chat';

describe('rollback-confirm-copy (mobile)', () => {
    it('T-M1: undo_send primary 含「及之后」', () => {
        const message = chatTranslator(ChatParts.descriptor('undo_send', 'primary'));
        expect(message).toMatch(/及之后/);
        expect(message).toMatch(/撤销相关文件修改/);
    });

    it('rewind primary 含「之后」但不含「及之后」', () => {
        const message = chatTranslator(ChatParts.descriptor('rewind', 'primary'));
        expect(message).toMatch(/之后/);
        expect(message).not.toMatch(/及之后/);
    });
});
