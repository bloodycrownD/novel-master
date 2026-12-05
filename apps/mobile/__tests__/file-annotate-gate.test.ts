import {describe, expect, it} from '@jest/globals';
import {FileAnnotateGate} from '@/lib/components/vfs/file-annotate-gate'

// 统一路径模型（Step 15）：门闩不再认 scope 枚举，会话身份由宿主以
// sessionId 传入（路由参数或会话 workplace 路径前缀反解后的产物）。
describe('shouldEnableFileAnnotate (P1-D2 / T-MAN1 gate)', () => {
    it('仅 previewMode + 会话身份为真', () => {
        expect(
            FileAnnotateGate.shouldEnable({
                previewMode: true,
                sessionId: 's1',
            }),
        ).toBe(true);
    });

    it('编辑态无入口', () => {
        expect(
            FileAnnotateGate.shouldEnable({
                previewMode: false,
                sessionId: 's1',
            }),
        ).toBe(false);
    });

    it('非会话文件（无会话身份）无入口', () => {
        expect(
            FileAnnotateGate.shouldEnable({
                previewMode: true,
            }),
        ).toBe(false);
        expect(
            FileAnnotateGate.shouldEnable({
                previewMode: true,
                sessionId: '',
            }),
        ).toBe(false);
    });
});
