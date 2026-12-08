/**
 * Jest: map workspace packages to built dist for unit tests.
 */
const path = require('path');

const repoRoot = path.resolve(__dirname, '../..');

module.exports = {
  preset: '@react-native/jest-preset',
  // @noble/hashes v2 为纯 ESM；须经 babel-jest，否则 Jest 报 Cannot use import statement
  // sanitize-html@2.17 嵌套依赖 htmlparser2@12（ESM-only），其 domhandler/domutils/
  // dom-serializer/domelementtype/entities 全家同为 ESM，须一并纳入 babel transform；
  // 嵌套路径 node_modules/sanitize-html/node_modules/htmlparser2 的每层 node_modules
  // 都要能命中白名单，否则该层仍会被忽略并按 CJS require 报错。
  // fossil-delta@2 纯 ESM（type: module，无 exports map）：迁移体
  // vfs-unified-path-v1 的 legacy-pack-codec（步骤 7/9 打包抽回）依赖它，
  // bootstrap 链路会拉到，在 Jest 里炸 ESM 语法，须纳入 babel transform
  // （vfs-content-pack Step 11 接线时补，统一路径重做后依赖方换成迁移体；
  // 主入口 core-shim 不经此链路，别按 shim 口径排查）。
  // jose@6 纯 ESM（exports 只有 default 条件、无 require 产物）：官方 MCP client
  // 经 core/mcp barrel 以动态 import 引它（privateKeyJwt 签名时才加载），
  // 防御性纳入 transform——不转译则任何触到动态 import 的路径必炸。
  transformIgnorePatterns: [
    // @react-navigation 系列发布 ESM（module 字段）；RichDocumentWebView
    // 自注册 BackHandler 引入 useFocusEffect 后须纳入 babel transform
    'node_modules/(?!((jest-)?react-native|@react-native(-community|-documents)?|@react-navigation|@noble/hashes|@material|sanitize-html|htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities|react-native-blob-util|@op-engineering|fossil-delta|jose)/)',
  ],
  // __tests__/helpers 下是测试辅助函数（如 read-webview-dist），不是测试套件，
  // 别让 Jest 当测试跑而报 "must contain at least one test"。不带 <rootDir>/
  // 前缀的裸片段匹配在任意目录形态（含 git worktree 路径）下都稳定——
  // <rootDir> 前缀展开出的绝对路径在 worktree 路径上会因正则元字符
  // 失配，helper 又会被当成套件跑。
  testPathIgnorePatterns: ['/node_modules/', '__tests__/helpers/'],
  // coverage 可见性（tests/G-6）：仅报告逻辑层目录，不设阈值门槛，
  // `jest --coverage` 出报告即可、不阻塞流水线。
  collectCoverageFrom: [
    'src/services/**',
    'src/storage/**',
    'src/hooks/**',
    'src/runtime/**',
  ],

  // unistyles 官方顺序要求：mocks 先给 stub，配置文件（注册明暗主题）必须在 mocks 之后；
  // 否则 StyleSheet.configure 拿不到 stub。mock 语义：StyleSheet.create 用首个注册主题解析。
  // exp/unistyles 换成 test-utils/unistyles-jest-mock（官方 mocks 的超集）：官方按文档把
  // variants / compoundVariants 整体剥掉、useVariants 原样返回，迁移到 variants 的组件
  // （Badge）在 Jest 下拿不到色面，tone×variant → token 的映射 guard 无法断言；替身在
  // 官方 stub 面之上按库语义就地解析 variants，其余行为与官方一致。
  setupFiles: ['react-native-gesture-handler/jestSetup', '<rootDir>/test-utils/unistyles-jest-mock.ts', '<rootDir>/src/ui/theme/unistyles.ts'],
  moduleNameMapper: {
    '^react-native-reanimated$':
      '<rootDir>/test-utils/react-native-reanimated-mock.tsx',
    // 手势库的真 GestureDetector 渲染时要走 reanimated 的 useEvent（上方桩没有），
    // 换成 test-utils 里的替身：只提供 src 用到的三个导出，Pan 手势的回调可被测试手动触发。
    '^react-native-gesture-handler$':
      '<rootDir>/test-utils/gesture-handler-mock.tsx',
    // paper 的图标库入口是 ESM，Jest 下 require 抛错会退化成「没装图标库」；
    // 换成 test-utils 里渲染图标名的替身。
    '^@react-native-vector-icons/material-design-icons$':
      '<rootDir>/test-utils/vector-icons-mock.tsx',
    '^react-native-keyboard-controller$':
      '<rootDir>/test-utils/react-native-keyboard-controller-mock.tsx',
    // react-native-svg 渲染要走原生视图管理器，Jest 下抛错；换成转发 props 的 View。
    // 测试文件内的局部 jest.mock('react-native-svg', …) 仍会覆盖这里的映射。
    '^react-native-svg$': '<rootDir>/test-utils/react-native-svg-mock.tsx',
    '^react-native-webview$':
      '<rootDir>/test-utils/react-native-webview-mock.tsx',
    '^react-native-enriched-markdown$':
      '<rootDir>/test-utils/enriched-markdown-mock.tsx',
    // react-native-image-crop-picker 的入口是 ESM，Jest 的 CJS 环境解析不了；
    // ProjectsService 被聊天页 hook 引用，凡加载 useChatTabScope / ChatTabScreen
    // 的套件都会经过它，故挂全局 stub。测试文件内的 jest.mock 仍会覆盖这里的映射。
    '^react-native-image-crop-picker$':
      '<rootDir>/test-utils/image-crop-picker-mock.ts',
    // clipboard 的 turbo module（RNCClipboard）在 Jest import 期即 getEnforcing
    // 抛错，与 notifee/op-sqlite 同款全局 stub：未局部 mock 的套件也能加载；
    // 测试文件内的 jest.mock 仍会覆盖这里的映射。
    '^@react-native-clipboard/clipboard$':
      '<rootDir>/test-utils/react-native-clipboard-mock.ts',
    // 原生包在 Jest 环境顶层即抛错（blob-util 的 NativeEventEmitter / op-sqlite 的
    // turbo module），挂全局 stub 保证未被局部 mock 的套件也能加载；
    // 测试文件内的 jest.mock 仍会覆盖这里的映射。
    '^@notifee/react-native$': '<rootDir>/test-utils/notifee-mock.ts',
    '^react-native-blob-util$':
      '<rootDir>/test-utils/react-native-blob-util-mock.ts',
    '^@op-engineering/op-sqlite$': '<rootDir>/test-utils/op-sqlite-mock.ts',
    '^@react-native-documents/picker$':
      '<rootDir>/test-utils/document-picker-mock.ts',
    // RN Jest resolves package "browser"/"default" exports; yaml's browser entry
    // is ESM and breaks. Force the Node CJS build (also needed once core/vfs
    // re-exports character-card which imports stringify-text → yaml).
    '^yaml$': path.join(repoRoot, 'node_modules/yaml/dist/index.js'),
    // Avoid importing `@novel-master/core` barrel in tests: it pulls in the
    // prompt-yaml module which depends on `yaml` ESM browser entry and breaks
    // under the default RN Jest transform settings.
    '^@novel-master/core$': '<rootDir>/test-utils/core-shim.ts',
    '^@novel-master/core/domain/chat/presentation/(.*)$': path.join(
      repoRoot,
      'packages/core/dist/api/model/chat/presentation/$1',
    ),
    '^@novel-master/core/chat$': path.join(
      repoRoot,
      'packages/core/dist/api/chat.js',
    ),
    '^@novel-master/core/i18n/catalog/chat$': path.join(
      repoRoot,
      'packages/core/dist/api/common/i18n/catalog/chat.js',
    ),
    '^@novel-master/core/i18n/catalog/settings$': path.join(
      repoRoot,
      'packages/core/dist/api/common/i18n/catalog/settings.js',
    ),
    '^@novel-master/core/common$': path.join(
      repoRoot,
      'packages/core/dist/api/common/index.js',
    ),
    // tsconfig paths 里 @web/* 指向 src/web/*（WebView 运行时源码），Jest 需同样映射。
    '^@web/(.*)$': '<rootDir>/src/web/$1',
    // smart-sort-rule 公共入口（match/高亮切分/parse 单源）：同其它 core 子路径
    // 直连 dist 真实文件，避开 workspace symlink 的 exports 解析歧义。
    '^@novel-master/core/smart-sort-rule$': path.join(
      repoRoot,
      'packages/core/dist/api/smart-sort-rule.js',
    ),
    '^@novel-master/core/agent$': path.join(
      repoRoot,
      'packages/core/dist/api/agent.js',
    ),
    // 装配工厂子路径（bootstrap 整改后工厂只从 /factory 出）：同其它 core
    // 子路径直连 dist 真实文件。
    '^@novel-master/core/factory$': path.join(
      repoRoot,
      'packages/core/dist/api/factory/index.js',
    ),
    // 取消域 barrel（ABORT_KEY / AbortRegistry / createAbortScope 等）：
    // exports 只声明 import 条件，Jest 的 require 解析不到，同其它 core
    // 子路径直连 dist 真实文件。
    '^@novel-master/core/abort$': path.join(
      repoRoot,
      'packages/core/dist/api/abort.js',
    ),
    '^@novel-master/core/format$': path.join(
      repoRoot,
      'packages/core/dist/api/format.js',
    ),
    '^@novel-master/core/events$': path.join(
      repoRoot,
      'packages/core/dist/api/events.js',
    ),
    '^@novel-master/core/compaction$': path.join(
      repoRoot,
      'packages/core/dist/api/compaction.js',
    ),
    // 偏好键常量公共出口（vfs.versionRetentionLimit，Step 17）：同其它 core
    // 子路径直连 dist 真实文件。
    '^@novel-master/core/preferences$': path.join(
      repoRoot,
      'packages/core/dist/api/preferences.js',
    ),
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@novel-master/core/workplace$': path.join(
      repoRoot,
      'packages/core/dist/api/workplace.js',
    ),
    '^@novel-master/core/feature-flags$': path.join(
      repoRoot,
      'packages/core/dist/api/feature-flags.js',
    ),
    '^@novel-master/core/vfs$': path.join(
      repoRoot,
      'packages/core/dist/api/vfs.js',
    ),
    '^@novel-master/core/nmtp$': path.join(
      repoRoot,
      'packages/core/dist/api/driver/nmtp.js',
    ),
    '^@novel-master/core/sksp$': path.join(
      repoRoot,
      'packages/core/dist/api/sksp.js',
    ),
    '^@novel-master/core/kkv$': path.join(
      repoRoot,
      'packages/core/dist/api/kkv.js',
    ),
    // 技能单源（front matter 重写等）：渲染链（skill-ui 再导出）真正加载
    // 该子路径；直连 dist 真实文件（yaml 依赖已由上方 ^yaml$ 强制 CJS）。
    '^@novel-master/core/skills$': path.join(
      repoRoot,
      'packages/core/dist/api/skills.js',
    ),
    '^@novel-master/core/message-checkpoint$': path.join(
      repoRoot,
      'packages/core/dist/api/message-checkpoint.js',
    ),
    '^@novel-master/core/session-kkv$': path.join(
      repoRoot,
      'packages/core/dist/api/session-kkv.js',
    ),
    '^@novel-master/core/session-run-state$': path.join(
      repoRoot,
      'packages/core/dist/api/session-run-state.js',
    ),
    '^@novel-master/core/tdbc$': path.join(
      repoRoot,
      'packages/core/dist/api/driver/tdbc.js',
    ),
    // token 计数 / LLM 协议层直映子出口（p22 public-surface-ownership）：
    // 同 nmtp/tdbc 口径直连 dist 真实文件。
    '^@novel-master/core/tokenizer$': path.join(
      repoRoot,
      'packages/core/dist/api/tokenizer.js',
    ),
    '^@novel-master/core/llm-protocol$': path.join(
      repoRoot,
      'packages/core/dist/api/llm-protocol.js',
    ),
    // 日志端口：同其它 core 子路径直连 dist 真实文件（RN preset 的
    // customExportConditions 不含 import，未映射的子路径在 jest-resolve 就抛）。
    '^@novel-master/core/log$': path.join(
      repoRoot,
      'packages/core/dist/api/common/log.js',
    ),
    '^@novel-master/sksp-android$': path.join(
      repoRoot,
      'packages/sksp-android/dist/index.js',
    ),
    // llm-sse-native：dist gitignore，Jest 须经真实构建产物解析（./native 子路径
    // 同步映射，漏写会让消费方测试套件解析失败——同 tdbc-driver 系列坑）。
    '^@novel-master/llm-sse-native/native$': path.join(
      repoRoot,
      'packages/llm-sse-native/dist/native.js',
    ),
    '^@novel-master/llm-sse-native$': path.join(
      repoRoot,
      'packages/llm-sse-native/dist/index.js',
    ),
    '^@novel-master/tdbc-driver-op-sqlite/native$': path.join(
      repoRoot,
      'packages/tdbc-driver-op-sqlite/dist/native.js',
    ),
    '^@novel-master/tdbc-driver-op-sqlite$': path.join(
      repoRoot,
      'packages/tdbc-driver-op-sqlite/dist/index.js',
    ),
    '^@novel-master/tokenizer-driver-rn/native$': path.join(
      repoRoot,
      'packages/tokenizer-driver-rn/dist/native.js',
    ),
    '^@novel-master/tokenizer-driver-rn/android-native-bridge$': path.join(
      repoRoot,
      'packages/tokenizer-driver-rn/dist/android-native-bridge.js',
    ),
    // 编码表单例子（js-tiktoken，无 RN 运行时依赖）：app 侧纯逻辑服务直接复用它，
    // 免得为了拿编码表把主入口的 react-native / 原生 bridge 一起拖进来。
    '^@novel-master/tokenizer-driver-rn/encoding$': path.join(
      repoRoot,
      'packages/tokenizer-driver-rn/dist/encoding.js',
    ),
    '^@novel-master/tokenizer-driver-rn$': path.join(
      repoRoot,
      'packages/tokenizer-driver-rn/dist/index.js',
    ),
    // stored-config-validity 留守 core（config-forms 迁两端后的新子路径）：
    // 直连 dist 真实文件，同其它 core 子路径口径。
    '^@novel-master/core/stored-config-validity$': path.join(
      repoRoot,
      'packages/core/dist/api/model/agent/stored-config-validity/index.js',
    ),
    '^@novel-master/core/session-fs$': path.join(
      repoRoot,
      'packages/core/dist/api/session-fs.js',
    ),
    '^@novel-master/core/prompt$': path.join(
      repoRoot,
      'packages/core/dist/api/prompt.js',
    ),
    '^@novel-master/core/provider$': path.join(
      repoRoot,
      'packages/core/dist/api/provider.js',
    ),
    // MCP 子入口（spec Step 13/14）：完整 barrel 直连 dist 真实文件（exports 只声明
    // import 条件，Jest 的 require 解析不到，漏写会在 jest-resolve 就抛）。此前曾映射到
    // slug 定义文件本身（当时 barrel 链炸 pkce-challenge ESM，只放行 McpToolSlug 绕过），
    // 但 mcp-config.store 等生产代码消费宽 barrel 的其余导出（McpConfigStoreFactory 等），
    // 窄映射让它们在 Jest 下全部 undefined——炸点已由 ^pkce-challenge$ 钉死映射修复
    // （见下），barrel 恢复完整放行。
    '^@novel-master/core/mcp$': path.join(
      repoRoot,
      'packages/core/dist/api/mcp.js',
    ),
    // pkce-challenge 的 exports 顶层只有 workerd/browser/node/default 四个条件、没有
    // require，RN preset 的 customExportConditions（['require','react-native']）命中
    // 不到 node，落 default 的 ESM browser 产物、jest CJS 环境炸 Unexpected token
    // 'export'——官方 client 的 OAuth chunk 静态 require 它，加载期即触发。钉死到
    // node CJS 产物（导出面 generateChallenge/default/verifyChallenge 与 ESM 一致）。
    '^pkce-challenge$': path.join(
      repoRoot,
      'node_modules/pkce-challenge/dist/index.node.cjs',
    ),
    '^@novel-master/cloud-sync-driver-s3$': path.join(
      repoRoot,
      'packages/cloud-sync-driver-s3/dist/index.js',
    ),
    // core i18n 子入口（key 契约 / parseCoreCatalog / translator 工厂）：
    // 直连 dist 真实文件，同其它 core 子路径口径；catalog YAML 不进 jest
    // （mobile 运行时经 android assets 读取，见 spec G4.4）。
    '^@novel-master/core/i18n$': path.join(
      repoRoot,
      'packages/core/dist/api/common/i18n.js',
    ),
    // 错误通道三期新增的 public/errors 子入口（AppError / Result / Outcome）：
    // 同其它 core 子路径直连 dist 真实文件，exports 只声明 import 条件，
    // Jest 的 require 解析不到，漏写会让 format-error 等套件解析失败。
    '^@novel-master/core/errors$': path.join(
      repoRoot,
      'packages/core/dist/api/common/errors.js',
    ),
  },
};
