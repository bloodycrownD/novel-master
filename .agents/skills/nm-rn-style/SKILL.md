---
name: nm-rn-style
description: novel-master 的 React Native 代码风格（apps/mobile 的目录结构、组件、hook、样式、动画）。写或改 mobile 界面代码、审 mobile 的 RN 部分、给 mobile 配 lint、决定新文件放哪时使用。通用 TS 规则仍看 nm-code-style，本文件只管 RN 特有的部分。
---

# nm RN 代码风格

> 状态：草稿，待用户审查（2026-11-28 起）。每条后面标了来源等级，改规则前先看等级：
> **[官方]** React / React Native / 平台官方文档原文；**[工具]** 已装 lint 规则的默认行为；
> **[社区]** 主流工程模板或大型开源 RN 应用的通行做法；**[约定]** 本仓库自定、没有外部出处。
> 出处清单在文末。

## 1. nm-code-style 哪些管 mobile、哪些不管

mobile 的 `lib/`（service、manager、repository、hooks）、`db/`、`shell/` 里不带 JSX 的 `.ts` 逻辑代码是普通 TypeScript，**nm-code-style 全部适用**：private 方法内联、签名一行、不写链式三元、错误走 `Result`、不变量走 assert、裸导出与 OOP 化。

`.tsx` 组件与 `use*` hook 是 React 的函数式范式，nm-code-style 里「把散落函数聚成 namespace / 对象」这一条不适用：组件必须是函数，hook 不能在 class 里调用 [官方]。其它各条（签名一行、不写链式三元、不变量走 assert）照常适用。

错误通道在 UI 层的落点：service 返回 `Result`；hook / 事件处理器里**解包**，失败转成界面状态（提示、禁用、空态）。不要在事件处理器或异步回调里 throw——Error Boundary 不捕获这两处 [官方]。渲染期才可能发生的编程错误直接 assert，交给 Error Boundary。

## 2. 组件与 hook

- 组件、hook 都用函数声明，不用 class；唯一例外是 Error Boundary [官方]。
- 不在组件内部再定义组件 [官方]（`react/no-unstable-nested-components`）。
- hook 只在顶层调用，不在循环、条件、嵌套函数、`try/catch` 里调用，且在任何 early return 之前 [官方]（`react-hooks/rules-of-hooks`）。
- 依赖数组必须完整 [官方]（`react-hooks/exhaustive-deps`，RN 基线里是 error）。
- 名字以 `use` 开头的函数必须内部调用了至少一个 hook；不调 hook 的纯函数不叫 `useXxx` [官方]。
- 不做仪式性的 `useMemo` / `useCallback` / `React.memo`。只在三种情况手写：计算确实贵且依赖少变、值要传给 `memo` 子组件、值是其它 hook 的依赖 [官方]。例外：Reanimated / Gesture Handler 的手势对象必须 `useMemo` [官方]。
- 一个 hook 只做一组相关的事；屏幕里成块的有状态逻辑抽成 `use*` hook，放 `lib/hooks/<功能>/` 下，跨功能的放 `lib/hooks/common/`（见 §6）[社区]。**没有**「屏幕必须薄到什么程度」的量化标准，不为此单独重构。

## 3. 样式

- `StyleSheet.create` 写在组件文件末尾的模块顶层常量里，不放渲染函数内，不放 `useMemo` 里 [官方][社区]。
- 渲染里不写带字面量值的内联样式对象 [工具]（`react-native/no-inline-styles`，warn 级）。只装变量（来自 props / 动画值）的内联对象允许。
- 颜色、字号、圆角、间距走主题 token（位置 `src/ui/theme`），不写字面量 [约定]。当前 token 只有颜色，字号/间距/圆角补齐前，新增代码至少不要引入新的字号取值。
- `style={[a]}` 这种单元素数组不写，直接 `style={a}` [工具]（`no-single-element-style-arrays`）。
- 不用的样式键删掉 [工具]（`no-unused-styles`）。
- 用户可见文字一律走 i18n catalog，不在 JSX 里写死中文 [约定]。
- 文字默认跟随系统字号缩放；固定尺寸容器里的文字设 `maxFontSizeMultiplier` [官方]。

## 4. 列表与无障碍

- 长列表用 `FlatList` 并设 `keyExtractor`；条目高度固定时给 `getItemLayout`；`renderItem` 不用内联箭头函数 [官方]。是否换 FlashList 是性能决策，官方没有推荐 [官方]。
- 可点击元素 `role="button"` 并有 `accessibilityLabel`；纯图标按钮必须设 label [官方]。`role` 优先于 `accessibilityRole` [官方]。
- 触控目标 Android ≥ 48dp，小控件用 `hitSlop` 扩热区 [官方]。

## 5. 动画（Reanimated / Gesture Handler）

- 每帧变化的值放 `useSharedValue`，不用 React state 驱动动画 [官方]。
- 不在渲染期间读写 `.value`；shared value 里不存函数；UI 线程回调 JS 用 `scheduleOnRN` [官方]。
- worklet 只捕获用到的小变量，不整个捕获 `theme` 之类的大对象 [官方]。
- 优先动画 `transform` / `opacity`，不动画宽高和位置 [官方]。
- `GestureHandlerRootView` 尽量靠近应用根部；`Modal` 内容要单独再包一层 [官方]。

## 6. 目录与放置

结构是**按层分、层在前功能在后**（用户 2026-12-02 定，[约定]）。2026-12 目录归位已完成（提交 b6e010d51、c89aa89fb、40f684dcd）：`components/`、`screens/`、`services/`、`hooks/`、`theme/`、`storage/`、`utils/`、`config-forms/`、`debug/`、`navigation/`、`runtime/`、`vfs/` 等老目录全部退役，守卫里残留的老目录断言留作反向禁区，防复辟。只有 app 组装层不可复用，其余层都可能被多个页面复用；要守的边界是**非业务组件（`ui/`）与业务组件（`lib/components/`）不混**，而不是让功能之间互相看不见。

```text
apps/mobile/src/
├── App.tsx                     根组件：runtime 装配、ThemeProvider → PaperProvider、导航、加载/失败屏
├── polyfills.ts                全局 polyfill（应用根 index.js 最先 import）
├── shell/                      应用组装（唯一不可复用）
│   ├── navigation/             根导航组装三件：RootNavigator、MainTabBar、StackScreenLayout
│   └── providers/              根级包装：ThemeProvider、PaperThemeBridge、ToastHost
├── ui/                         非业务组件层：只收 props / children，不 import lib 业务层的运行时值与 shell
│   ├── button/  dialog/  sheet/  drawer/  popover-menu/  batch/  list-card/
│   │   preference-row/  toast/ …       通用控件封装（含 paper 封装），按控件类别分目录
│   ├── theme/                  token（由种子色生成）、nm token → paper 主题、useTheme
│   └── editor-shell/  webview-host/  rich-content/ …   纯净层目录（WebView 宿主、富文本渲染）
├── lib/                        业务层，按 <层>/<功能>/ 分，逐层只准向下
│   ├── screens/<feature>/      页面
│   ├── components/<feature>/   业务组件；chrome/（AppHeader、header-config）、app/（运行时装配簇）
│   ├── hooks/<feature>/        页面与组件的状态逻辑；common/（跨功能 hook、HeaderContext、路由参数契约）
│   ├── service/                统一出口 services.ts / service-set.port.ts
│   │   └── <feature>/          对 core 的一组操作，返回 Result；types.ts 放这里
│   ├── manager/                跨功能流程编排（非 React）；runtime.port.ts 等契约类型
│   ├── repository/
│   │   ├── port/               仓储契约（纯类型，零运行时导出）
│   │   ├── impl/               实现：封装 core 服务、本地文件、KKV、系统文件选择器
│   │   ├── repository-factory.ts 唯一 import impl 值的地方
│   │   └── repositories.ts     运行时注册表：启动时 provide，各层 get
│   ├── common/                 跨功能通用纯函数与常量（零 React）
│   ├── errors/  icons/         错误格式化、图标清单（按类别归位，不作杂物筐）
│   └── app-toast.ts            零 React 依赖的模块级 toast 桥（service 层弹提示用）
├── db/                         SQLite 连接、库文件路径、常量
├── i18n/                       各域文案入口，catalog 由 core 构建期生成（YAML 唯一真源）
├── shims/                      Node 内置模块、AWS SDK 的 RN shim
├── types/                      全局 .d.ts
└── web/                        WebView 前端源（见 §8）
```

依赖方向只有一条，逐层只准向下：`shell → lib/screens → lib/components → lib/hooks → lib/service → lib/manager → lib/repository/port`，末端接 core / 本地文件 / KKV；`lib/` 不许反向 import `shell/`。守卫在 `__tests__/chat-sessions-static-guard.test.ts`（T-U0 ui 纯度、T-U1 层方向、T-U2 仓储 port/impl）与 `__tests__/lib/placement-rules.test.ts`（老目录禁区、toast 真源）。

新文件放哪，按顺序问三个问题：

1. **是不是业务？** 非业务组件进 `ui/`，业务的进 `lib/`。
2. **是哪一层？** 页面 `screens`、业务组件 `components`、状态逻辑 `hooks`、core 出口 `service`、跨功能编排 `manager`、持久化出口 `repository`。
3. **是哪个功能？** 功能名（`appearance`、`chat`、`projects`、`vfs`…）在各层保持一致，它只是子目录名，不是边界。

放置规则：

- **同层之间不同功能可以直接互相引用**，不需要先提升。
- **`ui/` 是非业务组件层**：谁都能用，自己不 import `shell/`，对 `lib/` 业务层不产生运行时值依赖（type-only 豁免；`lib/manager`、`lib/repository` 连类型导入都不许，守卫钉着）。业务组件不许放进 `ui/`，非业务组件不许放进 `lib/components/`。
- **通用件的落点**：跨功能复用的非业务组件进 `ui/<类别>`；跨功能的纯函数、常量进 `lib/common/`；零 React 依赖的模块级桥（`app-toast`）留 `lib/` 顶层。只被一个功能用的不提前下沉，归那个功能的目录；`lib/errors`、`lib/icons` 按类别归位，不作杂物筐。
- **契约类型的落点**：仓储契约在 `lib/repository/port/`；运行时等跨功能契约在 `lib/manager/*.port.ts`；单个功能的类型在该功能的 `service/<feature>/types.ts`；跨功能 hook 与路由参数契约在 `lib/hooks/common/`。使用方依赖类型一律从契约文件取。
- **React 相关的东西不进 `lib/manager`、`lib/repository` 和基础设施（`lib/common`、`lib/errors`、`lib/icons`、`app-toast`）**：组件、hook、context 只在 `lib/screens`、`lib/components`、`lib/hooks`、`ui`、`shell`。
- **仓储分 port / impl，使用方只经工厂取**：`port/` 只放类型（契约 + `RepositorySet`）；`impl/` 的实现只有 `RepositoryFactory` 与运行时注册表 `Repositories` 可以 import 值（其余各层与 shell 只许 type-only）。应用启动时 `Repositories.provide(RepositoryFactory.create(runtime))`，各层写 `Repositories.get().vfs.…`，依赖类型从 `port/` 取。repository 以参数只收它封装的那几个 core 服务对象，不持整个 runtime。
- 界面一律用 `ui/` 里的封装组件拼，不再手写 `View` + `Text` 拼通用控件；paper 没有的控件（如底部菜单）在 `ui/` 里自己封装，不各页面各写一份。
- 只被一个组件用到的子组件、辅助函数和它放同一目录 [社区]；样式跟组件文件走，不单独建样式文件 [社区]。
- 只服务单个功能的后台逻辑归那个功能的 `lib/service/<feature>/`；跨功能的复用流程下沉到 `lib/manager/`（经 service 暴露给页面）。

## 7. Lint 现状与门禁顺序

`apps/mobile/eslint.config.mjs` 是 RN 官方 flat 基线（`@react-native/eslint-config/flat`）+ 共享 TS 规则 + WebView 老浏览器守卫。官方基线**没有**开 `no-unused-styles`、`no-color-literals`、`no-single-element-style-arrays`、`no-raw-text` [官方]，要用得自己加。

2026-11-28 实测：error 53（`react-hooks/exhaustive-deps` 28、`no-undef` 17、`no-dupe-keys` 4 等），warning 484（`no-void` 162、`no-explicit-any` 104、`react-native/no-inline-styles` 97、`no-unused-vars` 69、`no-shadow` 31）。`package.json` 的 lint 是 `--max-warnings 321`。

门禁顺序（不要跳步）：
1. 清掉全部 error；`exhaustive-deps` 和 `no-dupe-keys` 逐条看是不是真 bug，`no-undef` 先确认是不是 polyfill 全局变量。
2. warning 只降不升：每轮收口把 `--max-warnings` 调到当前实际数以下。
3. §3 的几条样式规则在存量清到可控后从 warn 升 error。

注意 `eslint-plugin-react-native` 作者声明处于低维护状态 [工具]：`no-unused-styles` 对写在 `useMemo` 里的 `StyleSheet.create` 会整批误报；`no-color-literals` 对 `PlatformColor(...)` 和三元里的字面量分支都会报。升 error 前先在存量上试跑看误报量。

## 8. WebView 层

聊天正文、输入框、代码编辑器走 WebView，是三层产物链 `src/web` → `build-webview.mjs` → `webview-dist`，运行环境按 minSdk 26 / Chromium 58 算。那一层的规则见 `eslint.config.mjs` 里的门 A 注释，本文件的样式规则不适用于 `src/web/`。

## 出处

- React：[Component 与 Error Boundary](https://react.dev/reference/react/Component)、[Rules of Hooks](https://react.dev/reference/rules/rules-of-hooks)、[复用逻辑与自定义 hook](https://react.dev/learn/reusing-logic-with-custom-hooks)、[不要嵌套定义组件](https://react.dev/learn/your-first-component)、[useMemo](https://react.dev/reference/react/useMemo)、[useCallback](https://react.dev/reference/react/useCallback)、[memo](https://react.dev/reference/react/memo)
- React Native：[StyleSheet](https://reactnative.dev/docs/stylesheet)、[Text（allowFontScaling / maxFontSizeMultiplier）](https://reactnative.dev/docs/text)、[View（hitSlop）](https://reactnative.dev/docs/view)、[无障碍](https://reactnative.dev/docs/accessibility)、[FlatList 调优](https://reactnative.dev/docs/optimizing-flatlist-configuration)
- RN 官方 ESLint 基线源码：[shared.js](https://github.com/facebook/react-native/blob/v0.85.0/packages/eslint-config-react-native/shared.js)
- eslint-plugin-react-native：[规则列表](https://github.com/Intellicode/eslint-plugin-react-native)、[no-unused-styles 误报 issue #276](https://github.com/Intellicode/eslint-plugin-react-native/issues/276)
- Reanimated：[useSharedValue](https://docs.swmansion.com/react-native-reanimated/docs/core/useSharedValue)、[Performance](https://docs.swmansion.com/react-native-reanimated/docs/guides/performance)、[Worklets](https://docs.swmansion.com/react-native-reanimated/docs/guides/worklets)；Gesture Handler：[安装](https://docs.swmansion.com/react-native-gesture-handler/docs/fundamentals/installation)
- 目录结构：[Expo：App folder structure best practices](https://expo.dev/blog/expo-app-folder-structure-best-practices)、[Ignite Boilerplate](https://docs.infinite.red/ignite-cli/boilerplate)
- 触控目标：[Android 无障碍 48dp](https://support.google.com/accessibility/android/answer/7101858)
