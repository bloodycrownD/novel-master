import {describe, expect, it, jest} from '@jest/globals';
import {VfsMarkdownPreviewEngine} from '@/lib/service/files/impl/vfs-markdown-preview-engine.service';
import {APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE} from '@/lib/repository/ui-pref/app-ui-keys';

/** 行为等价真实 readEnumPref 的字面量假件：allowed 内取 KKV 原值、缺/非法回退 fallback（与仓储解析口径一致，不弱化原断言语义）。 */
const fakeUiPref = (kkvValue: string | undefined) => ({
    readEnumPref: jest.fn(async <T extends string>(_key: string, allowed: readonly T[], fallback: T): Promise<T> => (kkvValue != null && (allowed as readonly string[]).includes(kkvValue) ? (kkvValue as T) : fallback)),
});

describe('vfs-markdown-preview-engine', () => {
    it('defaults to webview in all builds', () => {
        expect(new VfsMarkdownPreviewEngine({uiPref: fakeUiPref(undefined) as never}).default()).toBe('webview');
    });

    it('honors KKV override to rn', async () => {
        const uiPref = fakeUiPref('rn');
        expect(await new VfsMarkdownPreviewEngine({uiPref: uiPref as never}).read()).toBe('rn');
        expect(uiPref.readEnumPref).toHaveBeenCalledWith(APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE, ['rn', 'webview'], 'webview');
    });

    it('falls back to webview when KKV unset', async () => {
        const uiPref = fakeUiPref(undefined);
        expect(await new VfsMarkdownPreviewEngine({uiPref: uiPref as never}).read()).toBe('webview');
        expect(uiPref.readEnumPref).toHaveBeenCalledWith(APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE, ['rn', 'webview'], 'webview');
    });
});
