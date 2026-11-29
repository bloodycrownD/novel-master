---
date: 2026-11-28 20:16
title: mobile UI「号称 iOS 风格却显简朴」的诊断
keywords: mobile, UI, iOS 风格, 设计系统, tokens, 排版, 触感, bottom-sheet
abstract: 用户觉得 mobile 端 UI 简朴、说明文字乱飞、没有 iOS 美感；诊断结论是只移植了原型的颜色 token，字号/间距/圆角/动效/触感/组件层从未系统化，且不是用了什么默认模板。
---

user:
当前 nm 的 mobile UI 感觉过于简朴，说是 iOS 风格，但文字解释乱飞、各处 UI 没有 iOS 美感。是不是因为用了默认模板、并不是真的 iOS 风格？（只说 mobile，不含 desktop）

assistant:
不是默认模板的问题。apps/mobile 是 RN 0.85 裸 CLI + React Navigation，没有装任何 UI 组件库，全部是 StyleSheet 手写。真正的原因是设计系统只有「颜色」一层：`src/theme/tokens.ts` 是从 examples/mobile 的 HTML 原型 CSS 变量逐值搬来的 iOS 色板（颜色 token 采用率很高，37/39 屏幕接了主题），但字号、字重、间距、圆角、阴影都没有 token——fontSize 14 种取值（282 处）、borderRadius 12 种取值散落手写。

iOS 质感依赖的那几层全部缺失：系统字体（Android 上即 Roboto，无字重/字号层级）、无触感反馈、动画只服务键盘避让、转场用默认值、header 是自绘的居中标题平条、BottomSheetMenu 是 Modal slide 假 sheet（@gorhom/bottom-sheet 装了没接）。

文字乱飞的原因：约 290 处 hint/提示文案集中在 core 的 i18n 目录，大量是「解释产品行为」的说教句（见 RULE #293），渲染样式不统一——FormField 的 hint 是 12px，FormSectionCard 的 hint 是 13px，其余屏幕各写各的局部 styles.hint。

基础组件层薄且采用不齐：ui/、form/、chrome/ 三组自研组件存在，但 23/39 屏幕用 ui/，SessionDetailScreen、AgentEditorScreen、ProviderCreateScreen 等十几个文件绕开它裸拼 View/Text/Pressable；没有共享 ListRow、EmptyState，没有按压反馈。

一句话：iOS 配色 + Android 身体 + web 原型骨架。只做了诊断，用户尚未决定是否动工。

user:
看了 nm-code-style skill 后追问：样式/动画 RN 生态应该有成熟组件了吧？apps/mobile 代码也有点野蛮生长，RN 应该有合理的代码风格；所以优化的话是 UI 风格和代码风格两方面受益？

assistant:
两面受益，成立，但要校正两点预期。其一，RN「样式成熟」指的是原语（StyleSheet/Flexbox/Reanimated/gesture-handler）和生态库成熟，RN 核心并不自带 iOS 那套成品外观（没有内置的模糊材质、列表行、大标题导航）；能一键给 iOS 质感的库只有 gluestack / tamagui / NativeWind 这类，全是第三方，而且换了组件库也不等于有了排版 token 和动效。其二，nm-code-style skill 是面向 core 的 OOP/错误通道规则，对 mobile 只有 bare-exports 门禁在管，没有任何 RN 专属约定（文件大小、屏幕瘦身、样式内联、字号字面量）。

建议：不整体换组件库，在现有 tokens + ui/form/chrome 基础上补齐，把已装的 reanimated / gesture-handler / @gorhom/bottom-sheet（零 import）真正接上，再加触感；代码风格给 skill 补一节 RN 约定，并用 eslint-plugin-react-native 的 no-inline-styles / no-color-literals 把 token 采用机器化。尚未动工。

user:
不同意「RN 成熟的是底层能力，不是成品外观」，质疑没做网络搜索就下结论。

assistant:
承认没搜就下结论，补搜后修正：RN 生态的成品样式确实成熟，人家低估了。现状是四类产品：样式系统（NativeWind 4 稳定、5 仍 preview；Unistyles；Tamagui）、组件套件（react-native-paper = Material 3；gluestack-ui 与 React Native Reusables = 源码拷进仓库的 shadcn 模式）、动画层（Reanimated 4 + Gesture Handler 是标配，几乎无套件自带动效）、原生视图封装（@expo/ui 用 SwiftUI / Jetpack Compose）。RN 核心本身仍不带 iOS 外观的组件，这点成立，但「要自己拼」说重了。

对本项目关键的事实：mobile 只出 Android，@expo/ui 的 SwiftUI 部分、callstack/liquid-glass、expo-glass-effect 这些最「iOS」的方案全是 iOS 26 专属，用不上。Android 上真正原生的答案是 Material 3（react-native-paper）。所以有一个要用户拍板的选择：跟平台走 Material 3（装库即得、成熟），或坚持 iOS 观感走拷贝源码 + 自建 token 的路线。@expo/ui 能否在裸 RN 工程用未核实。

user:
要的不是 iOS 风格而是「现代、好看、不原始」，风格不限；从这个角度选路线一（Material 3 / react-native-paper），代价更小。另外担心代码风格的结论又是没搜就下的。

assistant:
补搜后修正代码风格结论。mobile 并非「没有风格」：eslint.config.mjs 已经是 RN 官方 flat 基线 + 三端共享 TS 规则 + WebView 老浏览器守卫，目录也是按类型分（components / screens / hooks / services / theme / navigation），属于通行结构，不建议重组成 feature-based。真正的问题是不阻断：实测 eslint 结果 errors 53、warnings 484，而 package.json 的 lint 是 `--max-warnings 321`（按理现在过不了，未逐条核实）。警告分布：no-void 162、no-explicit-any 104、react-native/no-inline-styles 97、no-unused-vars 69、no-shadow 31、react-hooks/exhaustive-deps 28、no-undef 17。

react-native/no-inline-styles 官方基线里已经开着（warn 级），no-color-literals 没开；eslint-plugin-react-native 作者声明维护活跃度低，规则能用但不会演进。Ignite 的架构文档两次抓取都失败，「屏幕瘦身、逻辑抽 hook」只是通行做法、没有拿到具体出处。

react-native-paper 接入需要 safe-area-context（已装）和 vector-icons 字体；与 RN 0.85 的兼容性没查到明确说明，动工前要先在真机验证。用户已拍板路线一，尚未动工。

user:
再问：Material 是给安卓风格的好选择，但不是唯一、也不一定是最好的吧？

assistant:
对，不是唯一。候选按对本项目的适配排：react-native-paper（5.15.x，周下载 619k 全场最高，原生依赖只要 safe-area-context 和图标字体，最省事，但观感就是 Google Material、偏扁平）；HeroUI Native（1.1.x，周下载 445k，观感更现代，依赖 Reanimated / Gesture Handler / Worklets / SVG + Tailwind 写法的 Uniwind + 原生 TrueSheet，前几样项目已装）；gluestack-ui v5 / React Native Reusables（源码拷进仓库，依赖 NativeWind v5 预览版或 Uniwind，自由度最高、要自己定样式）；Tamagui（配置最重）；Patine（2026-11 才首发，太新，其对比页本身是厂商写的）。Paper 是否支持 Material You 动态取色没核实。「好看」是主观判断，建议用户先看各库演示再定。

user:
两条线确认：UI 风格做简单 HTML demo 供挑选；代码风格写一个 nm rn style skill 供审查。并问 nm-code-style 的规则为什么 RN 用不上、hook 应该也能用吧？

assistant:
承认之前「基本用不上」说过头了。修正：mobile 的 services / storage / runtime / db / vfs 等 .ts 逻辑层 nm-code-style 全部适用；只有「散落函数聚成 namespace / 对象」的 OOP 化不适用于组件和 hook（组件必须是函数、hook 不能在 class 里调，React 官方规则），其余各条照常。UI 层是 Result 的解包点，事件处理器和异步回调里不要 throw（Error Boundary 不捕获）。

本轮产出：`examples/ui-style-demos/`（index.html，Material 3 用 @material/web 真组件、HeroUI 用 @heroui/styles 真实 CSS、shadcn 栏按 token 手写；子代理没能在浏览器里实跑，只做了 CDN 可达性和标签配对校验，待用户打开确认）；`.agents/skills/nm-rn-style/SKILL.md` 草稿（每条标了 官方 / 工具 / 社区 / 约定 四级来源）。调研纠正了几个流传说法：RN 官方 ESLint 基线里 exhaustive-deps 是 error、且没开 no-unused-styles / no-color-literals；RN 官方不推荐 FlashList；iOS 触控目标现行最低是 28pt；没有单文件行数上限的公认数字。

user:
demo 三种风格看起来基本一样；问题是不同设计语言的交互习惯不同，同一套界面设计换皮区别不大。

assistant:
承认上一版只换皮（要求子代理做同样布局）。已重做 `examples/ui-style-demos/`：每种风格按自身规范组织，6 个画面（会话详情、服务商列表、空状态、新建表单、菜单打开态、带底部导航的会话主页），入口页加「交互差异对照」表。M3 = FAB + contextual top bar 多选 + 分组 list + md-menu；HeroUI = 顶栏按钮组 + 行尾 ⋯ dropdown + Modal 表单 + Chip/Toast；shadcn = ghost 按钮 + DropdownMenu + Sheet 表单 + Popover/Command 组合框。M3 的 bottom sheet、search view 没做（后者 app 本身没有搜索入口）。仍未经真实浏览器验证。用户尚未选定风格。
