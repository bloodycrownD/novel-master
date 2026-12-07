/**
 * dock 视觉参照面 · RN 侧新址（composer-native-2026-10 Step 2 · 变更点 #9 前半；
 * exp/unistyles 迁入 src/styles）。
 *
 * **来历**：数值原在 `src/web/chat-conversation/styles/dock-style-reference.ts`
 * （chat-webview-unify Step 6 起、cr1-P1-5 瘦身后）。composer-native 迭代要把
 * dock 语义迁回 RN（Step 3/4 的 `NativeChatComposer`），参照面随之搬到 RN 侧
 * 本文件——内容与旧址**逐字同构**（原样保留），测试对旧址文件的引用同步改指
 * 这里（T-CU10 的「RN ⇄ dock.styles.ts」形态）。旧址文件待 Step 6 随 chat-conversation
 * 包一并删除。
 *
 * **现状导出两处**，判据与旧址一致——**RN 真源今天是否还活着**：
 * - `composerToolBtnStyle` —— 共享常量文件 `composer-toolbar.styles.ts` 仍在，本身是纯常量，
 *   re-export 只是让参照面聚在一处、避免日后各抄一份。
 * - `attachmentDraftChipsStyles` —— chips 段唯一幸存的 RN 真源（`AttachmentDraftChips.tsx`
 *   随 legacy 转录引擎退役后仍然在用），且它的 StyleSheet 就是 dock 段 chips 数值的出处。
 *
 * **职责边界**：数值对照表 + **Step 3/4 起的 RN 消费真源**——`NativeChatComposer` /
 * `token-ranges.ts` 的输入框尺寸与胶囊数值从这里的常量取（单源），不再各抄一份；
 * Step 4 的 dock 外围件（容器/hint/error/toolbar）数值同样收进本表；
 * 对照面由 `__tests__/native-composer-dock.test.tsx` 消费（T-NC10 样式逐项 +
 * T-CC-CSS-15 消费方守卫）；web 侧旧对照面随 chat-conversation web 包退役已删。
 */

/**
 * composer 输入框尺寸口径（composer-native-2026-10 Step 3 · D7 高度链）。
 *
 * 数值与 web 侧 `src/web/chat-conversation/webview/model.ts` 的
 * `CONVERSATION_COMPOSER_METRICS` **同构**（5 行封顶公式）：
 * `maxHeight = paddingV×2 + lineHeight×5 = 12 + 110 = 122`。
 * 两处不建 import 依赖（web 包 Step 6 退役，RN 侧常量只对照不引用），
 * T-NC10 样式相等断言守住零漂移。
 */
export const composerInputMetrics = {
    fontSize: 16,
    lineHeight: 22,
    paddingH: 4,
    paddingV: 6,
    minHeight: 56,
    /** 5 行封顶 = paddingV×2 + lineHeight×5 = 12 + 110。 */
    maxHeight: 122,
} as const;

/**
 * token 胶囊视觉数值（D2 补丁一的 span 数值，RN 侧样式映射单源）。
 *
 * 与 Kotlin `RoundedBackgroundSpan` 的消费口径对齐：color 取主题 `primary`、
 * 背景取 `primaryMuted`（颜色值是主题运行时数据，不落本表；本表只锁几何）。
 * borderRadius 8（2026-10-07 真机轮 4→8：用户反馈 4 圆角不明显；胶囊视觉
 * 高约 24（lineHeight 22 + paddingV 2），8 为半高强圆角、药丸观感明确）。
 */
export const composerTokenCapsule = {
    borderRadius: 8,
    paddingHorizontal: 4,
    paddingTop: 1,
    paddingBottom: 1,
} as const;

import {StyleSheet} from 'react-native-unistyles';
import {roundIconButton} from '@/styles/shared/control.styles';
import {fill} from '@/styles/shared/layout.styles';
import {composerToolBtnStyle} from '@/styles/components/chat/composer-toolbar.styles';
import {attachmentDraftChipsStyles} from '@/styles/components/chat/attachment-draft-chips.styles';

/** 引用类工具按钮（⛶ / @ / $）：36 见方圆钮 + hairline 描边 + 内容居中。 */
export {composerToolBtnStyle};

/**
 * chips 段 RN 真源（原 `AttachmentDraftChips.tsx` 的 `StyleSheet`，组件本体仍在
 * 生产中；exp/unistyles 后样式住 src/styles，组件经新址引用）。
 * 合成包 `.chips__row` / `.chip` / `.chip__label` 的数值全部对照它断言。
 */
export {attachmentDraftChipsStyles};

/* ==================================================================== *
 * Step 4 追加段：dock 外围件（容器 / hint / error / toolbar）
 * 的 RN 数值单源。出处 = 退役前 `ChatComposer.tsx` 的 `styles.*`（dock/box/
 * hintRow/error/toolbar/sendBtn），与 `chat-conversation.css` 的 dock 段
 * （.dock__hint-row / .dock__error / .dock__box / .toolbar）逐项同构；
 * 颜色取 unistyles 主题 token（--border 对应 `borderLight`，映射表见
 * web `host-theme.ts`），随样式表自动跟随明暗与种子色。
 * ==================================================================== */

/**
 * dock 底 padding 基准（web dock 的 `DOCK_PADDING_BASE` 同值迁入）。
 *
 * 键盘弹起时归零、否则 `max(8, safeAreaBottom)` 的派生在
 * `resolveDockBottomPadding`——语义与 web 逐字同构；web 侧那份待 Step 6 随
 * chat-conversation 包退役，两处短暂并存、以 T-NC10 对账。
 */
export const DOCK_PADDING_BASE = 8;

/**
 * dock 底 padding：键盘弹起时归零，否则 `max(base, safeAreaBottom)`。
 *
 * 键盘态由上层以 `keyboardUp` 布尔传入（controller 的 useAnimatedReaction
 * 布尔翻转派生，纪律 B）——RN 侧与 web 不同，不必担心「键盘高度不进视口」
 * 的自判问题，但传参形态保持与 composerState.keyboardUp 同源。
 * nm-style: keep-local — dock 对照面与 web `resolveDockBottomPadding` 逐字同构、以 T-NC10 对账，内联进组件会丢掉 RN⇄web 单源。
 */
export namespace DockStyle {
    // nm-style: keep-local — dock 对照面与 web `resolveDockBottomPadding` 逐字同构、以 T-NC10 对账，内联进组件会丢掉 RN⇄web 单源。
    export function resolveDockBottomPadding(keyboardUp: boolean, safeAreaBottom: number, base: number = DOCK_PADDING_BASE): number {
        return keyboardUp ? 0 : Math.max(base, safeAreaBottom);
    }
}

/**
 * dock 容器与 toolbar 段（退役前 `ChatComposer.tsx` styles 逐项迁入）：
 * dock（实底 + 横向 12 / 顶 4，paddingBottom 运行时由
 * `resolveDockBottomPadding` 覆盖）/ box（输入区单一视觉容器）/ hint / error
 * 文本行 / toolbar 行与发送钮。
 */
export const composerDockStyles = StyleSheet.create(theme => ({
    dock: {
        flexShrink: 0,
        // 实底用主题 background：盖住转录区溢出，键盘顶起时不透出
        backgroundColor: theme.background,
        paddingHorizontal: theme.spaceMd,
        paddingTop: theme.spaceXs,
        paddingBottom: theme.spaceSm,
    },
    box: {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.borderLight,
        backgroundColor: theme.surface,
        borderRadius: theme.fieldCornerRadius,
        paddingHorizontal: theme.spaceSm,
        paddingTop: theme.spaceXs,
        paddingBottom: 6,
    },
    /** 输入区壳（现网 .dock__box 内 .dock__input-area 的等价物）。 */
    inputArea: {
        position: 'relative',
    },
    hintRow: {
        marginBottom: 6,
    },
    hintText: {
        fontSize: theme.fontLg,
        color: theme.primary,
    },
    error: {
        marginBottom: 6,
        fontSize: theme.fontMd,
        color: theme.danger,
    },
    toolbar: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: theme.spaceXs,
        gap: theme.spaceSm,
    },
    toolbarSpacer: {...fill(theme)},
    // 40 见方正圆钮 ⇄ control.roundIconButton 预设（width/height/radius/居中逐项一致）。
    // 圆角是 40 的一半（正圆），不能用 radiusFull（999 数值不同）。
    sendBtn: {...roundIconButton(theme)},
}));
