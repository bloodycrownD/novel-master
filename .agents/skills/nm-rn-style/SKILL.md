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

mobile 的 `lib/`（logic、service、manager、repository、hooks、infra）、`bootstrap/`、`shell/` 里不带 JSX 的 `.ts` 逻辑代码是普通 TypeScript，**nm-code-style 全部适用**：private 方法内联、签名一行、不写链式三元、错误走 `Result`、不变量走 assert、裸导出与 OOP 化。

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

- 样式表统一住 `src/styles/<片区>/<功能>/<Name>.styles.ts`，写法统一为 `import {StyleSheet} from 'react-native-unistyles';` + `export const xxxStyles = StyleSheet.create(theme => ({...}))`；组件文件经 `@/styles/...` 别名引用，组件文件内不再出现 `StyleSheet.create`（2026-12 样式集中迁移起；纯布局不用主题的也用同一写法）[约定]。
- 渲染里不写带字面量值的内联样式对象 [工具]（`react-native/no-inline-styles`，warn 级）。只装变量（来自 props / 动画值）的内联对象允许。
- 颜色、圆角一律取 unistyles 主题的 `theme.*` token（`src/ui/theme`），不写字面量；需要按属性分叉的用 variants，运行时参数用动态函数（见 Avatar / Badge / RequestsTab 样本）[约定]。字号/间距暂无 token，新增代码至少不要引入新的字号取值。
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

结构是**按层分、层在前功能在后**（用户 2026-12-02 定，[约定]）。2026-12 目录归位（提交 b6e010d51、c89aa89fb、40f684dcd）把散落老目录收进 lib/；**二次归位（2026-12-06，chore/mobile-layout）把界面层搬回 src 顶层**：`screens/`、`components/` 出 lib 住 src，`lib/` 收纯逻辑（`lib/logic/<功能>/` 的纯函数 + manager / repository / service / hooks），启动装配独立成 `src/bootstrap/`，SQLite 与 AWS 运行时替身进 `lib/infra/`，Metro 打包替身出 src 进 `apps/mobile/shims/`。要守的边界：**非业务组件（`ui/`）与业务组件（`components/`）不混**；`lib/` 是纯逻辑区——零 `.tsx`、零 react / react-native 运行时值（hooks 层除外），守卫见 `__tests__/lib/placement-rules.test.ts` 与 `__tests__/chat-sessions-static-guard.test.ts`。

```text
apps/mobile/src/
├── App.tsx                     根组件：加载/失败屏（含手动 retry）、ThemeProvider → PaperProvider、导航；runtime 装配不在这里
├── polyfills.ts                全局 polyfill（应用根 index.js 最先 import）
├── bootstrap/                  启动装配（唯一不可复用的组装层，runtime 只进这里）：
│                               app-entry.ts（startMobileApp 装配入口：建 runtime →
│                               登记表 install → 管理器 register → 自管上一份 runtime →
│                               装载 scope）、create-mobile-runtime.ts（runtime 工厂）；
│                               React provider / context 不住这里（随
│                               novel-master-context 留 components/app）
├── shell/                      应用组装（唯一不可复用）
│   ├── navigation/             根导航组装三件：RootNavigator、MainTabBar、StackScreenLayout
│   └── providers/              根级包装：ThemeProvider、PaperThemeBridge、ToastHost
├── screens/<feature>/          页面（业务组合顶，不被任何层引用）
├── components/<feature>/       业务组件（只放组件 tsx；样式住 src/styles/components/）；
│                               app/（novel-master-context）、context/（ChatTabNavContext、
│                               HeaderContext 两个带界面的 context）、chrome/（AppHeader）
│   └── hook 一律 lib/hooks/<功能>/，没有「组件专用」例外；原生与内嵌网页之间的
│       数据格式、回调登记处这类界面层契约也住 lib/hooks/<功能>/（消费方在 service
│       层的桥契约随消费方住 lib/service/chat）；纯数据加工住 lib/logic/<功能>/；
│       样式文件统一住 src/styles/components/<同相对路径>/（2026-12 样式集中迁移，
│       components/ 下零 .ts，守卫见 chat-sessions-static-guard）
├── ui/                         非业务组件层：只收 props / children，不 import 业务层的
│   │                           运行时值与 shell
│   ├── button/  dialog/  sheet/  …   通用控件封装（含 paper 封装），按控件类别分目录
│   ├── theme/                  token（由种子色生成）、nm token → paper 主题、useTheme
│   └── editor-shell/  …   纯净层目录；webview-host/ 只剩 WebView 宿主组件与随其
│                           同住的桥契约（CodeEditorBridge / RichDocumentBridge），
│                           dialog/ 与 preference-row/ 各留消费方为 ui 组件的 hook
├── lib/                        纯逻辑区（零 .tsx、零 react/react-native 运行时值；
│   │                           hooks 层豁免——它就是 React 层）
│   ├── logic/<feature>/        纯函数（给数据出数据，不做 IO、不调服务）：
│   │                           chat（composer / transcript / message 纯函数 15 件）、
│   │                           agents、mcp、provider、search、preference、icon-tile、
│   │                           main-tab-bar、rich-content、webview-host（信封桥工厂、
│   │                           包 id、主题映射、锚定菜单布局、滚动数学等 WebView 宿主
│   │                           纯函数）、skills、usage-stats、vfs；
│   │                           对桥接类型的 type 引用是登记债（placement-rules 的
│   │                           MIGRATION_DEBT_OLD_UI），随桥类型下沉清掉
│   ├── hooks/<feature>/        页面与组件的状态逻辑；common/（跨功能 hook、路由参数
│   │                           契约、顶栏标题表 header-config）
│   ├── service/                唯一出口是静态登记表 registry.ts：页面与 hooks 经
│   │                           Container.get('<行名>') 现取（不缓存进 useMemo /
│   │                           useRef / 模块变量），不 import 单个域服务文件；
│   │                           <feature>/ = port/（显式接口）+ impl/
│   │                           （createXxxService(deps) 工厂）；类型根枢纽
│   │                           service-set.port.ts
│   ├── manager/                跨功能流程编排（非 React）；runtime.port.ts 等契约类型
│   ├── repository/             按功能分包：<功能>/ 各含 port/（契约）与 impl/
│   │                           （实现）；仓储行进 service 登记表，使用方经
│   │                           Container.get('<行名>') 取
│   ├── infra/                  平台基础设施：db/（SQLite 连接、库文件路径、常量）、
│   │                           aws/（AWS SDK 的 RN 运行时替身，js 保持 js）
│   ├── common/  errors/  icons/  跨功能纯函数与常量、错误格式化、图标清单
│   └── app-toast.ts            零 React 依赖的模块级 toast 桥
├── i18n/                       各域文案入口，catalog 由 core 构建期生成（YAML 唯一真源）
├── types/                      全局 .d.ts
└── web/                        WebView 前端源（见 §8）
apps/mobile/shims/              Metro 打包替身（src 外）：node-fs.js、aws-xml-parser.js，
                                由 metro.config.js 按路径引用
```

**非组件 .ts 的归位**（负责人 2026-12-04 口径，取代旧「纯函数分拣标准」）：

- `components/` 只放组件（tsx），零 `.ts`；hook 一律 `lib/hooks/<功能>/`，**没有**「只给某个组件用的 hook 就留在组件旁」这种例外。样式文件统一住 `src/styles/components/<同相对路径>/<Name>.styles.ts`（2026-12 样式集中迁移收口，旧的「临时留旁」豁免已清空）。
- 原生与内嵌网页之间的数据格式、回调登记处这类界面层契约也住 `lib/hooks/<功能>/`（`ChatConversationBridge`、`ComposerInputBridge`、`prompt-turn-callback`、`enrich-transcript-rows`）；唯一例外是 lib 消费方在 service 层的桥契约随消费方住 `lib/service/chat/`（`ChatTranscriptBridge`、`ChatTranscriptWebViewHandle`——T-U1 硬禁 service→hooks，以现有守卫为准，不为落位放宽守卫）。
- 纯数据加工（给数据出数据，不做 IO、不调服务）住 `lib/logic/<功能>/`。
- ui/ 下的非组件 .ts 同口径归位（2026-12-06 ui/ 收口）：hook 与纯函数能搬的 21 件已
  搬进 lib/hooks/preference 与 lib/logic/<功能>；留守的是消费方为 ui 组件的 hook
  （dialog 键盘两条、preference-row/usePreferenceCommit——ui 纯度守卫禁 ui 值引
  lib/hooks）与随 ui WebView 宿主组件同住的桥契约（CodeEditorBridge /
  RichDocumentBridge，桥契约随消费方住），留守清单由 chat-sessions-static-guard
  的专门测试锁定。

依赖方向只有一条，逐层只准向下：`shell → screens → components → hooks → service → manager → repository/port`，末端接 core / 本地文件 / KKV；`components/` 不许反向 import `screens/`，`lib/`（含 hooks）不许 import `components/`、`screens/` 的运行时值。守卫在 `__tests__/chat-sessions-static-guard.test.ts`（T-U0 ui 纯度、T-U1 层方向、T-U2 仓储 port/impl、二次归位落位清单）与 `__tests__/lib/placement-rules.test.ts`（老目录禁区、toast 真源、lib 零 tsx / 零 React）。

新文件放哪，按顺序问三个问题：

1. **是不是业务？** 非业务组件进 `ui/`，业务的进 `components/`，不是组件的进 `lib/`（纯函数进 `lib/logic/<功能>/`）。
2. **是哪一层？** 页面 `screens`、业务组件 `components`、状态逻辑 `hooks`、core 出口 `service`、跨功能编排 `manager`、持久化出口 `repository`、启动装配 `bootstrap`、平台基建 `lib/infra`。
3. **是哪个功能？** 功能名（`appearance`、`chat`、`projects`、`vfs`…）在各层保持一致，它只是子目录名，不是边界。

放置规则：

- **同层之间不同功能可以直接互相引用**，不需要先提升。
- **`ui/` 是非业务组件层**：谁都能用，自己不 import `shell/`，对 `components/`、`screens/`、`lib/` 业务层不产生运行时值依赖（type-only 豁免；`lib/manager`、`lib/repository` 连类型导入都不许，守卫钉着）。业务组件不许放进 `ui/`，非业务组件不许放进 `components/`。
- **通用件的落点**：跨功能复用的非业务组件进 `ui/<类别>`；跨功能的纯函数、常量进 `lib/common/`；零 React 依赖的模块级桥（`app-toast`）留 `lib/` 顶层。只被一个功能用的不提前下沉，归那个功能的目录；`lib/errors`、`lib/icons` 按类别归位，不作杂物筐。
- **契约类型的落点**：仓储契约在 `lib/repository/<功能>/port/`；运行时跨功能契约在 `lib/manager/*.port.ts`；页面与 hooks 消费的服务类型从 `lib/service/service-set.port.ts` 取，域内类型住各域 `service/<feature>/port/`；跨功能 hook、路由参数契约与顶栏标题表（`header-config`）在 `lib/hooks/common/`。使用方依赖类型一律从契约文件取。
- **React 相关的东西不进 `lib/`（hooks 层除外）**：组件、hook、context 只在 `screens`、`components`、`lib/hooks`、`ui`、`shell`。`lib/logic`、`lib/manager`、`lib/repository`、`lib/common`、`lib/errors`、`lib/icons`、`lib/infra` 连 react-native 平台 API 也不许新增（存量 Platform / AppState / Linking 引用登记在 placement-rules 的 ALLOWED_RN_API_FILES，只减不增）。
- **仓储分 port / impl，使用方只经登记表取**：仓储按功能分包，`<功能>/port/` 只放类型（契约）；`<功能>/impl/` 的实现只有 service 登记表行体可以 import 值（其余各层与 shell 只许 type-only）。仓储行进 service 登记表（`sessionRepository` / `vfsRepository` / `uiPref` 等），各层写 `Container.get('vfsRepository').…` 现取，依赖类型从 `port/` 取。仓储工厂收具名 deps 对象，只收它封装的那几个 core 服务对象，不持整个 runtime。
- 界面一律用 `ui/` 里的封装组件拼，不再手写 `View` + `Text` 拼通用控件；paper 没有的控件（如底部菜单）在 `ui/` 里自己封装，不各页面各写一份。
- 只被一个组件用到的子组件、辅助函数和它放同一目录 [社区]；样式统一进 `src/styles/` 专区（§3），不再跟组件文件放（2026-12 样式集中迁移起）[约定]。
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
