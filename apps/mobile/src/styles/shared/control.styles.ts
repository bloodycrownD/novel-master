/**
 * 共享控件预设（2026-12 档位收口）：跨文件逐字重复的图标按钮 / 状态组合。
 * 形态：接收主题、返回样式片段的函数（与 layout / text / panel 预设一致），由消费方
 * 样式表的 create(theme => ...) 工厂在体内展开消费（`{...disabledOpacity(theme)}`）。
 * 本组三条目取值全是字面量、不读主题，仍统一收 theme 参数，消费方调用形态保持一致。
 * 替换规则：只有某处样式条目与本预设属性完全一致（多一项少一项都不算）时才替换，
 * 规则与用量依据见 docs/Iterations/style-scale/scale.md、usage.md。
 * 注意：返回类型不标注 ViewStyle/TextStyle（宽类型会被 unistyles 的映射类型撑成
 * 全属性断点 union，组件侧 style 反而不收）；字符串字面量逐个 as const 收窄，
 * 不然 'center' 推断成 string，展开进 create 工厂过不了检查。
 */
import type {ThemeTokens} from '@/ui/theme/tokens';

/** 方形图标按钮：40×40、10 圆角、内容居中（3 处，app-header iconBtn / vfs-file-manager iconBtn / TemplateSyncButton iconBtn）。 */
export const squareIconButton = (theme: ThemeTokens) => ({width: 40, height: 40, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const});

/** 圆形图标按钮：40×40、20 圆角（2 处，composer dock sendBtn / directory-rule-sheet helpBtn）。 */
export const roundIconButton = (theme: ThemeTokens) => ({width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const});

/** 禁用态半透明：统一 0.45（6 处 / 6 个文件，ListCard / ListRow / PreferenceLongTextBoxRow / PreferenceRow / PreferenceSwitch / Stepper）。 */
export const disabledOpacity = (theme: ThemeTokens) => ({opacity: 0.45});
