/**
 * 命名弹窗（新建文件/目录、重命名）接线契约（regression: 弹窗宽度塌陷的替代保障）。
 * 背景：旧 VfsPromptModal（ModalShell center）迁移时未声明宽度，弹窗缩到与 placeholder
 * 同宽。该组件已退役，统一换成 ui/dialog/TextInputDialog（AppDialog 承载）：
 * 宽度由 AppDialog 卡片的显式 `width: '100%' + maxWidth: 420` 保障，不再依赖调用方面板。
 * 注：与 modal-shell-variant 同款源码契约手法（渲染链含懒加载模块，TestRenderer 不稳）。
 * 样式迁移 B（2026-12-07）：AppDialog 的卡片宽度键搬去
 * styles/ui/dialog/AppDialog.styles.ts，宽度契约断言跟随新家。
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const fmSrc = readFileSync(
    join(__dirname, '../src/components/vfs/VfsFileManager.tsx'),
    'utf8',
);

describe('命名弹窗换 TextInputDialog（旧 VfsPromptModal 已退役）', () => {
    it('VfsFileManager 渲染通用 TextInputDialog：visible 系 prompt、autoFocus、validate 内联校验、testID vfs-prompt', () => {
        expect(fmSrc).toContain('<TextInputDialog');
        expect(fmSrc).toContain('visible={fm.prompt != null}');
        expect(fmSrc).toContain('initialValue={fm.prompt?.defaultValue}');
        expect(fmSrc).toContain('validate={value =>');
        // 条目名校验改经 vfs 服务行单源（service-rules §一表 26：EntryNameValidator 收核心，
        // 端上经 validateEntryName 窄口转调）——守卫仍钉「validate 内联走单源校验器」。
        expect(fmSrc).toContain("Container.get('vfsService').validateEntryName(value)");
        expect(fmSrc).toContain('testID="vfs-prompt"');
        // 旧组件零残留。
        expect(fmSrc).not.toContain('VfsPromptModal');
    });

    it('旧宽度回归由 AppDialog 卡片接管：显式 width 100% + maxWidth，center 收缩包裹不再塌宽', () => {
        const appDialogStylesSrc = readFileSync(join(__dirname, '../src/styles/ui/dialog/AppDialog.styles.ts'), 'utf8');
        expect(appDialogStylesSrc).toMatch(/maxWidth:\s*420/);
        expect(appDialogStylesSrc).toMatch(/width:\s*'100%'/);
    });
});
