/**
 * 共享布局预设（2026-12 档位收口）：跨文件逐字重复的纯布局组合。
 * 形态：接收主题、返回样式片段的函数，由消费方样式表的 create(theme => ...)
 * 工厂在体内展开消费（`{...screenFill(theme)}`）——工厂随主题切换重算，预设片段永远拿
 * 当前主题的值（直接引用共享样式表条目会拿到首次求值的快照、换主题
 * 不刷新，故不用那种形态）。
 * 替换规则：只有某处样式条目与本预设属性完全一致（多一项少一项都不算）时才替换，
 * 规则与用量依据见 docs/Iterations/style-scale/scale.md、usage.md。
 * 注意：返回类型不标注 ViewStyle/TextStyle（宽类型会被 unistyles 的映射类型撑成
 * 全属性断点 union，组件侧 style 反而不收）；字符串字面量逐个 as const 收窄，
 * 不然 'center' 推断成 string，展开进 create 工厂过不了检查。
 */
import type {ThemeTokens} from '@/ui/theme/tokens';

/** 占满父容器（24 处 / 21 个文件，fill / flex / root / scroll 等 17 个键名）。 */
export const fill = (theme: ThemeTokens) => ({flex: 1});

/** 页面根容器：占满 + 页面背景色（16 处 / 16 个文件，screens 与 shell 的根节点；原 S8 片内同名函数并入于此）。 */
export const screenFill = (theme: ThemeTokens) => ({flex: 1, backgroundColor: theme.background});

/** 可滚动宿主：占满且允许收缩到 0，滚动区与 Web 容器防溢出（15 处 / 12 个文件）。 */
export const fillMinHeight = (theme: ThemeTokens) => ({flex: 1, minHeight: 0});

/** 居中占满：加载 / 空态容器（4 处 / 4 个文件，center / placeholder / previewLoading）。 */
export const centerFill = (theme: ThemeTokens) => ({flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const});

/** 行头布局：横向排列 + 标准间距 8（4 处 / 4 个文件，header / titleRow / rowMeta）。 */
export const rowHeader = (theme: ThemeTokens) => ({flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spaceSm});
