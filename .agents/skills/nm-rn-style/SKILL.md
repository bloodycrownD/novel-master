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

mobile 的 `services/`、`storage/`、`runtime/`、`db/`、`vfs/` 等 `.ts` 逻辑层是普通 TypeScript，**nm-code-style 全部适用**：private 方法内联、签名一行、不写链式三元、错误走 `Result`、不变量走 assert、裸导出与 OOP 化。

`.tsx` 组件与 `use*` hook 是 React 的函数式范式，nm-code-style 里「把散落函数聚成 namespace / 对象」这一条不适用：组件必须是函数，hook 不能在 class 里调用 [官方]。其它各条（签名一行、不写链式三元、不变量走 assert）照常适用。

错误通道在 UI 层的落点：service 返回 `Result`；hook / 事件处理器里**解包**，失败转成界面状态（提示、禁用、空态）。不要在事件处理器或异步回调里 throw——Error Boundary 不捕获这两处 [官方]。渲染期才可能发生的编程错误直接 assert，交给 Error Boundary。

## 2. 组件与 hook

- 组件、hook 都用函数声明，不用 class；唯一例外是 Error Boundary [官方]。
- 不在组件内部再定义组件 [官方]（`react/no-unstable-nested-components`）。
- hook 只在顶层调用，不在循环、条件、嵌套函数、`try/catch` 里调用，且在任何 early return 之前 [官方]（`react-hooks/rules-of-hooks`）。
- 依赖数组必须完整 [官方]（`react-hooks/exhaustive-deps`，RN 基线里是 error）。
- 名字以 `use` 开头的函数必须内部调用了至少一个 hook；不调 hook 的纯函数不叫 `useXxx` [官方]。
- 不做仪式性的 `useMemo` / `useCallback` / `React.memo`。只在三种情况手写：计算确实贵且依赖少变、值要传给 `memo` 子组件、值是其它 hook 的依赖 [官方]。例外：Reanimated / Gesture Handler 的手势对象必须 `useMemo` [官方]。
- 一个 hook 只做一组相关的事；屏幕里成块的有状态逻辑抽成 `use*` hook，放所属功能的 `hooks/` 下（见 §6；老目录代码暂放 `src/hooks/` 或同目录）[社区]。**没有**「屏幕必须薄到什么程度」的量化标准，不为此单独重构。

## 3. 样式

- `StyleSheet.create` 写在组件文件末尾的模块顶层常量里，不放渲染函数内，不放 `useMemo` 里 [官方][社区]。
- 渲染里不写带字面量值的内联样式对象 [工具]（`react-native/no-inline-styles`，warn 级）。只装变量（来自 props / 动画值）的内联对象允许。
- 颜色、字号、圆角、间距走主题 token（目标位置 `src/ui/theme`，迁移前是 `src/theme/`），不写字面量 [约定]。当前 token 只有颜色，字号/间距/圆角补齐前，新增代码至少不要引入新的字号取值。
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

目标结构是**按层分、层在前功能在后**（用户 2026-12-02 定，[约定]；取代 2026-11-28 的「按功能分」）。只有 app 组装层不可复用，其余层都可能被多个页面复用；要守的边界是**非业务组件（`ui/`）与业务组件（`lib/components/`）不混**，而不是让功能之间互相看不见。重构做到哪一层才建它，没动到的代码留在老目录（`components/`、`screens/`、`hooks/`、`services/`、`theme/`、`navigation/`）照常跑，全部做完后老目录清掉。

```text
apps/mobile/src/
├── index.js                    入口，只留一行渲染
├── shell/                      应用组装（唯一不可复用）
│   ├── navigation/             根导航、tab 配置、页面标题配置
│   └── providers/              根级包装：导航容器、PaperProvider、安全区、主题切换、ToastHost
├── ui/                         非业务组件层：只收 props，不碰 service / store / lib 的业务层
│   ├── button/  list-card/  drawer/  sheet/  dialog/  batch/  avatar/  toast/ …   react-native-paper 的封装
│   └── theme                   token（由种子色生成）、nm token → paper 主题、useTheme
├── lib/                        业务层与基础设施，按 <层>/<功能>/ 分
│   ├── screens/<feature>/      页面
│   ├── components/<feature>/   业务组件，所有页面可复用
│   ├── hooks/<feature>/        页面与组件的状态逻辑
│   ├── service/<feature>/      对 core 的出口：一组操作，返回 Result；types.ts 放这里
│   ├── manager/                跨功能的流程编排（非 React）
│   ├── repository/
│   │   ├── port/               仓储契约（纯类型，零运行时导出）
│   │   ├── impl/               实现：封装 core 服务、本地文件、KKV、系统文件选择器
│   │   ├── repository-factory.ts 唯一 import impl 的地方
│   │   └── repositories.ts     运行时注册表：启动时 provide，各层 get
│   └── errors/  icons/  vfs/   基础设施：错误、图标、纯函数、零 React 依赖的模块级桥（app-toast）
└── …                           老目录，重构完一块才清一块
```

依赖方向只有一条，逐层只准向下：`shell → lib/screens → lib/components → lib/hooks → lib/service → lib/manager → lib/repository/port → core / 本地文件 / KKV`。守卫在 `__tests__/chat-sessions-static-guard.test.ts`（T-U1 层方向、ui 纯度）与 `__tests__/lib/placement-rules.test.ts`。

放置规则：

- **同层之间不同功能可以直接互相引用**，不需要先提升；功能名（`appearance`、`chat`、`projects`、`files`、`vfs`）在各层保持一致，它只是子目录名，不是边界。
- **`ui/` 是非业务组件层**：谁都能用，自己不 import `lib/` 的业务层、`shell/`、老目录的界面层。业务组件不许放进 `ui/`，非业务组件不许放进 `lib/components/`。
- **React 相关的东西不进 `lib/manager`、`lib/repository` 和基础设施目录**：组件、hook、context 只在 `lib/screens`、`lib/components`、`lib/hooks`、`ui`、`shell`。`app-toast` 这类零 React 依赖的模块级桥属于基础设施，可以留在 `lib/`。
- **仓储分 port / impl，使用方只经工厂取**：`port/` 只放类型（契约 + `RepositorySet`）；`impl/` 里的实现只有 `RepositoryFactory` 可以 import。应用启动时 `Repositories.provide(RepositoryFactory.create(runtime))`，各层写 `Repositories.get().vfs.…`，依赖类型从 `port/` 取。repository 以参数只收它封装的那几个 core 服务对象，不持整个 runtime。
- **重构过的层不许再 import 老目录的界面层**，需要共用先提出来，否则新旧缠在一起解不开。仍在还的债要在守卫测试里显式登记（`MIGRATION_DEBT_*`），清一项删一项，不许靠放宽断言过关。
- 界面一律用 `ui/` 里的封装组件拼，不再手写 `View` + `Text` 拼通用控件；页面改到哪个就把那个页面的拼装换掉。paper 没有的控件（如底部菜单）在 `ui/` 里自己封装，不各页面各写一份。
- 只被一个组件用到的子组件、辅助函数和它放同一目录 [社区]；`lib/vfs` 这类纯函数目录只放真正跨处共享的代码 [社区]。样式跟组件文件走，不单独建样式文件 [社区]。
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
