/**
 * NativeChatComposer 专用补充样式（exp/unistyles 迁入 src/styles）：
 * 共享几何来自 native-composer/dock.styles（composerDockStyles / composerToolBtnStyle /
 * attachmentDraftChipsStyles），这里只收 composer dock 渲染处原先内联叠加的主题色。
 */
import {StyleSheet} from 'react-native-unistyles';

/** 发送/终止钮三分支（SendButton.resolve 的 variant，disabled 优先）→ 主题底色。 */
export type ComposerSendVariant = 'primary' | 'danger' | 'disabled';

export const nativeChatComposerStyles = StyleSheet.create(theme => ({
    /** composer 内状态 chip：底 surface、描边 borderLight（AttachmentDraftChips 共享形状上是 border，composer 侧原叠加就是 borderLight）。 */
    chip: {backgroundColor: theme.surface, borderColor: theme.borderLight},
    /** 引用类圆钮（⛶/@/$）的描边色：形状共用 composerToolBtnStyle，色在这里。 */
    toolBtnTint: {borderColor: theme.borderLight},
    /** ⛶ 字形：钉死 lineHeight=字号 + 关 fontPadding（真机居中修正，2026-10-12）。 */
    fullscreenGlyph: {color: theme.textSecondary, fontSize: 20, lineHeight: 20, includeFontPadding: false},
    /** @ / $ 字形。 */
    toolGlyph: {color: theme.textSecondary, fontSize: theme.fontXxl},
    /** 发送/终止钮底色：查表而非三元链。 */
    sendBtn: (variant: ComposerSendVariant) => ({backgroundColor: {primary: theme.primary, danger: theme.danger, disabled: theme.borderLight}[variant]}),
}));
