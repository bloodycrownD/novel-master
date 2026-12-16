/**
 * Mobile annotate store 直连 core 烟测（主测在 core；T-X2-3）。
 */
import {describe, expect, it, afterEach} from '@jest/globals';
import {CoreServices} from '@novel-master/core/registry';
// ComposerSendPolicy 已随 service-rules §一表 8 收进 internal：发送意图判定改经
// 核心扫描服务 evaluateSendIntent（入参/结果类型定进 api/model/chat，同形状）。
// 出口单例已随「不许模块级导出实例」退役：两服务改经核心行现取（均为常驻行——
// annotateDraft 草稿态跨 install 换代保留；两行构造都不读条目）。
const annotateDraftService = CoreServices.get('annotateDraftService');
const ChatAttachmentScanService = CoreServices.get('chatAttachmentScanService');

afterEach(() => {
    annotateDraftService.resetForTests();
});

describe('chat-annotate-draft wiring', () => {
    it('CRUD/chip 直连 core 可用', () => {
        const sessionId = 's-mobile-wire';
        annotateDraftService.add(sessionId, {
            id: 'a1',
            path: '/wire.md',
            originalText: 'x',
            userAnnotation: 'y',
        });
        expect(annotateDraftService.has(sessionId)).toBe(true);
        const chips = annotateDraftService.chips(sessionId);
        expect(chips).toHaveLength(1);
        expect(chips[0]?.action).toBe('annotate');
        expect(chips[0]?.path).toBe('/wire.md');
    });

    it('T-AN4: 仅 hasAnnotateDrafts → resolveComposerSendIntent 可发', () => {
        const intent = ChatAttachmentScanService.evaluateSendIntent({
            text: '',
            canResumeWithoutInput: false,
            hasAnnotateDrafts: true,
            hasModel: true,
        });
        expect(intent.hasSendable).toBe(true);
    });
});
