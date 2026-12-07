/**
 * T-U0：目录迁移静态守卫（phase-mobile-move 系列 + 2026-11 目录倒置收口）。
 *
 * 历次迁移：对话页功能迁入 features/chat/、文件浏览器相关七文件暂放
 * features/files/、顶栏迁入 shell/navigation/、mobile-scope / useMobileScope /
 * useVfsBackNavigation 落位 lib/、三个 vfs IO service 三合一为
 * lib/repository/impl/vfs-io.repository.ts；mobile-03 Step 6 起十件套迁入 ui/
 * 与 lib/。2026-11 目录倒置后 features/ 整体退役，落位为
 * lib/{screens,components,hooks,service}/<功能>/、lib/{manager,repository}/、
 * ui/、shell/。
 * 守卫按读源码字符串匹配的手法（同 chat-tab-provider-static-guard.test.ts）：
 * 老位置文件必须不存在、全仓（src / __tests__ / e2e，含 jest.mock、require
 * 字符串与静态守卫里的源码路径）不得再出现旧路径；lib/ 各层按
 * screens → components → hooks → service → manager → repository 单向依赖
 * 逐层收口；ui/ 是纯组件层不依赖业务层。
 * 2026-12 目录归位（本次）：runtime/、navigation/、theme/、storage/、utils/、
 * config-forms/、debug/、webview-host/ 八个散落老目录整体退役——runtime 装配簇
 * （novel-master-context + create-mobile-runtime + sksp/llm-fetch/mcp/reboot-waiter）
 * 落 lib/components/app/，runtime 契约类型落 shell/runtime/types.ts，根导航组装
 * 落 shell/navigation/，HeaderContext / 路由参数契约落 lib/hooks/common/，
 * ChatTabNavContext 落 lib/hooks/chat/，navigation-container-ref 落 lib/manager/，
 * storage 三件落 lib/manager 与 lib/service/<功能>，utils 四件落 lib/icons、
 * lib/service/chat 与 lib/common，config-forms 四件纯逻辑落 lib/logic/agents
 * （原 lib/hooks/agents 转发桶已删，消费方直引），run-timing / callback-slot / model-key /
 * format-relative-time / webview-asset-uri 落 lib/common，webview-host 其余九件
 * 落 ui/webview-host/；theme/ 两个 re-export 壳删除，消费方直引
 * ui/theme 与 shell/providers 真源。
 * 2026-12 组件分拣（本次）：老 components/ 与 hooks/ 整目录退役，按纯净度分拣——
 * 纯净组件并入 ui/<类别>（card/segmented-control/rich-content/editor-shell/
 * help-section/charts/form 与 dialog/sheet/webview-host 的既有类别），业务组件
 * 落 lib/components/<功能>（agents/prompt/skills/updates/cloud-sync/usage-stats/
 * vfs），runtime 契约类型从 shell/runtime 下沉 lib/manager/runtime.port.ts（连同
 * mcp-runtime.port，消费方最低到 manager 层）；useRuntime 随 novel-master-context
 * 落 lib/components/app；VFS 四件清空 lib/vfs（row-mapper 落 lib/common——manager
 * 值引 + ui 类型引，common 是唯一全合规层；其余三件落 lib/manager）；
 * ui/vfs-file-manager 只留纯展示件，VfsFileManager / DirectoryRuleSheet /
 * VfsMoveDirPicker 进 lib/components/vfs；workplace-block.service 落
 * lib/service/vfs；entity-icon / format-relative-time 死码删除。
 * 2026-12 段三收尾（本次）：老 screens/（41 文件）按功能并进 lib/screens/<功能>/
 * （chat/providers/models/agents/skills/mcp/search/smart-sort/files/storage/
 * cloud-sync/about/profile/usage-stats），token-usage 的 format/styles 落
 * lib/components/usage-stats（PieChart / MetricDetailSheet 的旧 screens 债随迁清掉）；
 * 老 services/（27 文件）按功能并进 lib/service/<功能>（chat 21 件、agents 的
 * agent-run、mcp 的 request-adapter、projects 的 composer-status、providers 的
 * llm-native-fetch-shim、storage 的 log-sink），yield-quantum 是功能无关的让步
 * 原语，落 lib/common；AppHeader 与它的页面标题表 header-config 进
 * lib/components/chrome（它引 HeaderContext 是业务组件；shell/navigation 只剩
 * 三件组装），ToastHost 留 shell/providers（根级包装真源）但 useToast 转发导出
 * 删除，消费方直引 ui/toast/toast-context。
 * 2026-12 二次归位（本次，chore/mobile-layout）：界面层从 lib/ 搬回 src 顶层——
 * lib/screens → src/screens、lib/components → src/components（含 app/ 的
 * novel-master-context + useRuntime 与 hooks 里两个带界面的 context 并成的
 * components/context）；纯函数组件旁件按纯净度分拣进 lib/logic/<功能>（components
 * 23 件 + manager 3 件），启动装配五件出 components/app 进 src/bootstrap，
 * src/db 三件进 lib/infra/db，src/shims 五件分家（node-fs / aws-xml-parser 出
 * src 进 apps/mobile/shims 供 metro 别名，其余三件进 lib/infra/aws）。lib/ 从此
 * 不再有 .tsx；此前为「防老目录复辟」设的死路径标记（src/components、src/screens）
 * 随结构翻转退役，反向禁区改为 lib/components、lib/screens、src/db、src/shims。
 * 2026-12 components 收口（本次）：components/ 只放组件（tsx）与临时留旁的样式文件
 * ——11 个非样式 .ts 全部归位：hook 四件进 lib/hooks/<功能>（useAgentEditorFormState、
 * useChatComposerController、useRuntime、enrich-transcript-rows——后者因值引
 * lib/service 的 LRU 工厂进不了 logic 的纯函数区，落 hooks/chat）；原生与内嵌网页
 * 数据格式、回调登记处、顶栏标题表住 lib/hooks/<功能>（ChatConversationBridge、
 * ComposerInputBridge、prompt-turn-callback、header-config——ui/ 纯度守卫禁引
 * lib/hooks 运行时值，故不进 ui/）；ChatTranscriptBridge 与 ChatTranscriptWebViewHandle
 * 落 lib/service/chat（service 层的 session-stream-webview-adapter 是唯一 lib 消费方，
 * T-U1 硬禁 service→hooks，桥的滚动快照真源本就在 service/chat）；vfs-batch-bridge
 * 并进它适配的 VfsFileManager.tsx（两个独立页共用，screens 互引被禁、lib 引不了
 * components 类型）。迁移债随迁清账：MIGRATION_DEBT_LOGIC_COMPONENTS（桥类型 type 引
 * 下沉后全部合规）、MIGRATION_DEBT_SERVICE_COMPONENTS（handle 与消费方同层）删除；
 * MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT 三条出清、新增 useRuntime 读
 * novel-master-context 一条。
 * 2026-12 ui/ 收口（本次）：ui/ 与 screens/ 下的非组件 .ts 按负责人口径归位——
 * hook 进 lib/hooks/<功能>（usePreferenceSource → lib/hooks/preference），纯数据
 * 加工进 lib/logic/<功能>（preference / icon-tile / main-tab-bar / search /
 * rich-content / vfs 的 dir-rule-form），webview 宿主纯函数家族进
 * lib/logic/webview-host（信封桥工厂、主题映射、主题注入、四域包 id、锚定菜单
 * 布局、滚动数学、rich-document 文案装配）。留守 5 件：ui/dialog 两个键盘 hook 与
 * ui/preference-row/usePreferenceCommit 的消费方是 ui 组件（下方 ui 纯度守卫禁 ui
 * 值引 lib/hooks，搬走即反向违规）；ui/webview-host 的 CodeEditorBridge /
 * RichDocumentBridge 与消费它们的 ui WebView 宿主组件同住（口径默认家
 * lib/hooks/<功能> 被同一守卫拦下，桥契约随消费方住——同 lib/service/chat 桥的
 * 例外条款）。ui/ 因此尚有非组件 .ts，本次不加「ui/ 除样式与 theme 外只许组件」
 * 断言，留守清单由专门测试锁定。
 */
import {existsSync, readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const REPO_ROOT = join(__dirname, '..');
const SRC = join(REPO_ROOT, 'src');
const SCAN_DIRS = ['src', '__tests__', 'e2e'];
const SCAN_SKIP = new Set(['node_modules', 'webview-dist', 'android', 'ios', 'build', '.gradle']);
/** 守卫自身的 token 表与注释里含老路径字面量，扫描时排除自己。 */
const SELF_PATH = '__tests__/chat-sessions-static-guard.test.ts';

/** 历次迁移腾出的老路径片段（相对 src，带边界防止命中新路径的子串）。 */
const DEAD_PATH_TOKENS = [
    'screens/tabs/chat-tab/',
    'screens/tabs/ChatTabScreen',
    'features/projects/components/',
    'features/projects/hooks/',
    // 旧 token「components/vfs/VfsFileManager」已删：新家 lib/components/vfs/VfsFileManager
    // 含同段子串会误命中，老位置由下方 '@/components/'、'src/components/' 两个整目录
    // token 覆盖；其余 components/vfs/* 纯函数搬去了 lib/common、lib/manager，不撞。
    'components/vfs/vfs-row-mapper',
    'components/vfs/vfs-direct-children-order',
    'components/vfs/vfs-move-path',
    'components/vfs/vfs-file-manager/',
    '@/hooks/useVfsBackNavigation',
    'src/hooks/useVfsBackNavigation',
    '@/hooks/useMobileScope',
    'src/hooks/useMobileScope',
    'chat-tab/chat-link-nav',
    // 旧 token「components/chrome/AppHeader」已删：新家 lib/components/chrome/AppHeader
    // 含同段子串会误命中（同 components/vfs/VfsFileManager 的处理），老位置由下方
    // 「@/components/」「src/components/」两个整目录 token 覆盖。
    '@/navigation/header-config',
    'src/navigation/header-config',
    'runtime/mobile-scope',
    'services/vfs-zip.service',
    'services/vfs-single-file.service',
    'services/vfs-character-card.service',
    // Step 13（phase-mobile-file-browser）：features/files 暂放位与老 service 全部退役。
    'features/files/VfsFileManager',
    'features/files/vfs-row-mapper',
    'features/files/vfs-direct-children-order',
    'features/files/vfs-move-path',
    'features/files/vfs-file-manager/',
    'services/vfs-operations.service',
    'services/workplace-operations.service',
    'services/user-vfs-turn-execute.service',
    'services/workplace-rule-delta-draft.service',
    // mobile-03 Step 6（phase-mobile-move）：迁入 ui/ 与 lib/ 的组件、IO 编排层、
    // 控制器 hook 的老位置退役。useDismissOverlaysOnBlur / useBatchSelection 的
    // 新家含「hooks/」子串，token 带边界防误伤。
    'components/sheet/BottomSheetMenu',
    'components/sheet/DirectoryRuleSheet',
    'components/ui/ModalShell',
    'components/ui/PickerListModal',
    'components/ui/AppModal',
    'services/rn-file-io.repository',
    'services/document-io.repository',
    'services/app-toast',
    '@/hooks/useDismissOverlaysOnBlur',
    'src/hooks/useDismissOverlaysOnBlur',
    '@/hooks/useBatchSelection',
    'src/hooks/useBatchSelection',
    'lib/hooks/useVfsFileManager',
    // Step 6 迁移债补完：document-pick 三件套（选文件封装 + 两个 MIME 表）并入
    // lib/repository/impl 的 document-io，老 services 位置退役。
    'services/document-pick',
    'services/vfs-single-file-document-pick',
    'services/character-card-document-pick',
    // 2026-11 目录倒置（phase-mobile-invert）：features/ 整体退役，lib/ 各功能
    // 落位 <层>/<功能>/，toast 迁入 ui/toast。
    '@/features/',
    'src/features/',
    'lib/vfs-file-manager',
    'lib/app-images/',
    'components/chrome/ToastHost',
    'lib/io/',
    // mobile-refactor-settings-service §1：手机本地偏好并入 lib/repository，更新检查
    // 编排并入 lib/service/updates，storage 的 app-ui / update-prefs 与 update-check/ 退役。
    'services/update-check-flow',
    'storage/app-ui',
    'storage/update-prefs',
    '@/update-check/',
    'src/update-check/',
    // mobile-refactor-settings-service §2：各设置域并入 lib/service/<域>、MCP 切片进 runtime/ 后退役的老位置。
    'services/search-config.store',
    'services/agent-create',
    'services/agent-picker',
    'services/agent-display-label',
    'services/agent-yaml.service',
    'services/model-display-label',
    'services/yaml-shared',
    'services/yaml-document-pick',
    'services/mcp-oauth.service',
    'services/mcp-config.store',
    'services/cloud-sync-',
    'services/map-cloud-sync-sdk-error',
    'services/snapshot-file-hash',
    'services/db-backup.service',
    'services/db-maintenance.service',
    'services/db-maintenance-busy',
    'services/log-export',
    // vfs-unified-path-rework Step 15（phase-surface-mobile）：scope 维度整体退役。
    // 五域工厂调用面（runtime.sessionVfs(...) 等）、scope 枚举与 physicalVfs 拼接树
    // 不再存在，全库只有一棵单树服务（runtime.vfs()）。
    'scopeKind',
    'VfsScope',
    'PhysicalVfsService',
    'VfsServiceFactory',
    'runtime.sessionVfs(',
    'runtime.projectVfs(',
    'runtime.globalVfs(',
    'runtime.physicalVfs(',
    'runtime.globalMetaVfs',
    'runtime.projectMetaVfs',
    // general 哨兵合成行与删除选项 ruleScope 随同批退役（变更点 38/40）。
    'GENERAL_ROW',
    'ruleScope',
    // 2026-12 目录归位：八个散落老目录整体退役，新家见文件头注释。
    '@/runtime/',
    'src/runtime/',
    '@/navigation/',
    'src/navigation/',
    '@/theme/',
    'src/theme/',
    '@/storage/',
    'src/storage/',
    '@/utils/',
    'src/utils/',
    '@/config-forms/',
    'src/config-forms/',
    '@/debug/',
    'src/debug/',
    '@/webview-host/',
    'src/webview-host/',
    // 2026-12 组件分拣：老 components/、hooks/ 与 lib/vfs/、shell/runtime/ 整目录退役，
    // 新家见文件头注释。（原 '@/components/'、'src/components/' 死标记随 2026-12
    // 二次归位退役：components/ 现在是业务组件的合法新家。老 hooks/ 顶层的死标记保留
    // ——hooks 真源在 lib/hooks。）
    '@/hooks/',
    'src/hooks/',
    '@/lib/vfs/',
    'lib/vfs/',
    '@/shell/runtime',
    'src/shell/runtime',
    'shell/runtime/types',
    '@/lib/service/mcp/mcp-runtime.port',
    'lib/service/agents/ui-labels',
    // 2026-12 二次归位：src/components、src/screens 成为界面层新家，整目录死标记
    // 退役（下方 DEAD_PATH_TOKENS 同步）；反向禁区改为 lib/components、lib/screens、
    // src/db、src/shims，及 hooks 里两个搬去 components/context 的 context 旧位置。
    '@/lib/components/',
    'src/lib/components',
    '@/lib/screens/',
    'src/lib/screens',
    'src/db/',
    'src/shims/',
    '@/db/',
    '@/shims/',
    'lib/manager/vfs-inclusion-cycle',
    'lib/manager/vfs-direct-children-order',
    'lib/manager/vfs-import-copy',
    'lib/hooks/chat/ChatTabNavContext',
    'lib/hooks/common/HeaderContext',
    '@/services/workplace-block.service',
    'services/workplace-block.service',
    // 2026-12 段三收尾：老 screens/、services/ 整目录退役；AppHeader / header-config
    // 离开 shell/navigation（新家 components/chrome）。ToastHost 本体仍在
    // shell/providers（根级包装真源，App.tsx 与 toast 套件合法引用），退役的只是
    // 它的 useToast 转发出口，所以这里不设 ToastHost 的死 token。
    '@/screens/stack/',
    'screens/stack/',
    'screens/tabs/',
    '@/services/',
    'src/services/',
    '@/shell/navigation/AppHeader',
    'shell/navigation/AppHeader',
    '@/shell/navigation/header-config',
    'shell/navigation/header-config',
    // 2026-12 components 收口：components 下 11 个非样式 .ts 归位（hook 四件与
    // 桥/回调/标题表进 lib/hooks/<功能>；ChatTranscriptBridge / Handle 落
    // lib/service/chat；vfs-batch-bridge 并进 VfsFileManager.tsx），老位置退役。
    '@/components/agents/agent-editor/useAgentEditorFormState',
    'src/components/agents/agent-editor/useAgentEditorFormState',
    '@/components/app/useRuntime',
    'src/components/app/useRuntime',
    '@/components/chat/useChatComposerController',
    'src/components/chat/useChatComposerController',
    '@/components/chat/ChatConversationBridge',
    'src/components/chat/ChatConversationBridge',
    '@/components/chat/ChatTranscriptBridge',
    'src/components/chat/ChatTranscriptBridge',
    '@/components/chat/ComposerInputBridge',
    'src/components/chat/ComposerInputBridge',
    '@/components/chat/ChatTranscriptWebViewHandle',
    'src/components/chat/ChatTranscriptWebViewHandle',
    '@/components/chat/enrich-transcript-rows',
    'src/components/chat/enrich-transcript-rows',
    '@/components/prompt/prompt-turn-callback',
    'src/components/prompt/prompt-turn-callback',
    '@/components/chrome/header-config',
    'src/components/chrome/header-config',
    '@/components/batch/vfs-batch-bridge',
    'src/components/batch/vfs-batch-bridge',
    // 2026-12 ui/ 收口：ui/ 与 screens/ 下 21 个非组件 .ts 归位 lib/（hook 进
    // lib/hooks/preference，纯函数进 lib/logic/{preference,icon-tile,main-tab-bar,
    // search,rich-content,vfs,webview-host}），老位置退役。
    '@/ui/preference-row/usePreferenceSource',
    'src/ui/preference-row/usePreferenceSource',
    '@/ui/preference-row/preference-value',
    'src/ui/preference-row/preference-value',
    '@/ui/icon-tile/name-tint',
    'src/ui/icon-tile/name-tint',
    '@/ui/main-tab-bar-metrics',
    'src/ui/main-tab-bar-metrics',
    '@/ui/vfs-file-manager/dir-rule-form',
    'src/ui/vfs-file-manager/dir-rule-form',
    'screens/search/search-engine-meta',
    '@/ui/rich-content/decode-literal-html-entities',
    'src/ui/rich-content/decode-literal-html-entities',
    '@/ui/rich-content/highlight-code',
    'src/ui/rich-content/highlight-code',
    '@/ui/rich-content/prepare-transcript-rich-html',
    'src/ui/rich-content/prepare-transcript-rich-html',
    '@/ui/rich-content/rich-content-limits',
    'src/ui/rich-content/rich-content-limits',
    '@/ui/rich-content/sanitize-rich-html',
    'src/ui/rich-content/sanitize-rich-html',
    '@/ui/webview-host/typed-message-bridge',
    'src/ui/webview-host/typed-message-bridge',
    '@/ui/webview-host/host-theme-from-tokens',
    'src/ui/webview-host/host-theme-from-tokens',
    '@/ui/webview-host/webview-theme-inject',
    'src/ui/webview-host/webview-theme-inject',
    '@/ui/webview-host/chat-transcript/uri',
    'src/ui/webview-host/chat-transcript/uri',
    '@/ui/webview-host/chat-transcript/anchored-menu-layout',
    'src/ui/webview-host/chat-transcript/anchored-menu-layout',
    '@/ui/webview-host/chat-transcript/scroll',
    'src/ui/webview-host/chat-transcript/scroll',
    '@/ui/webview-host/code-editor/uri',
    'src/ui/webview-host/code-editor/uri',
    '@/ui/webview-host/composer-input/uri',
    'src/ui/webview-host/composer-input/uri',
    '@/ui/webview-host/rich-document/uri',
    'src/ui/webview-host/rich-document/uri',
    '@/ui/webview-host/rich-document/rich-document-labels',
    'src/ui/webview-host/rich-document/rich-document-labels',
] as const;

/** 历次迁移后必须不存在的老位置。 */
const GONE_PATHS = [
    'src/screens/tabs/ChatTabScreen.tsx',
    'src/screens/tabs/chat-tab',
    // （'src/components/chrome/AppHeader.tsx' 死标记随二次归位退役：AppHeader 恰好
    // 搬回这个倒置前的位置，现由 components/chrome 清单断言锁形。）
    'src/navigation/header-config.ts',
    // Step 13：文件浏览器 7 个老 service（前四个本步删除，后三个 Step 0 已三合一）
    // 与并入 dir-rule-form 的 fill-policy-mobile 一并退役。
    'src/services/vfs-operations.service.ts',
    'src/services/workplace-operations.service.ts',
    'src/services/user-vfs-turn-execute.service.ts',
    'src/services/workplace-rule-delta-draft.service.ts',
    'src/services/vfs-zip.service.ts',
    'src/services/vfs-single-file.service.ts',
    'src/services/vfs-character-card.service.ts',
    'src/services/fill-policy-mobile.ts',
    // mobile-03 Step 6（phase-mobile-move）：迁入 ui/、lib/ 的十件套老位置。
    'src/components/sheet/BottomSheetMenu.tsx',
    'src/components/sheet/DirectoryRuleSheet.tsx',
    'src/components/ui/ModalShell.tsx',
    'src/components/ui/PickerListModal.tsx',
    'src/components/ui/AppModal.tsx',
    'src/services/rn-file-io.repository.ts',
    'src/services/document-io.repository.ts',
    'src/services/app-toast.ts',
    'src/hooks/useDismissOverlaysOnBlur.ts',
    'src/hooks/useBatchSelection.ts',
    'src/lib/hooks/useVfsFileManager.ts',
    // Step 6 迁移债补完：document-pick 三件套并入 document-io。
    'src/services/document-pick.ts',
    'src/services/vfs-single-file-document-pick.ts',
    'src/services/character-card-document-pick.ts',
    // 2026-11 目录倒置（phase-mobile-invert）：features/ 与 lib/ 老落位退役。
    'src/features',
    'src/lib/io',
    'src/lib/toast',
    'src/lib/vfs-file-manager',
    'src/lib/app-images',
    'src/lib/chat-link-nav.ts',
    'src/lib/hooks/use-batch-selection.ts',
    'src/lib/hooks/useVfsBackNavigation.ts',
    'src/lib/hooks/useMobileScope.ts',
    'src/lib/hooks/useDismissOverlaysOnBlur.ts',
    'src/components/chrome/ToastHost.tsx',
    'src/lib/repository/appearance-pref.repository.ts',
    'src/lib/repository/project.repository.ts',
    'src/lib/repository/session.repository.ts',
    'src/lib/repository/vfs-io.repository.ts',
    'src/lib/repository/vfs.repository.ts',
    // mobile-refactor-settings-service §1：并入 ui-pref 仓储与 updates 服务后退役的老位置。
    'src/services/update-check-flow.ts',
    'src/storage/app-ui-keys.ts',
    'src/storage/app-ui-prefs.ts',
    'src/storage/app-ui-pref-io.ts',
    'src/storage/update-prefs.ts',
    'src/storage/app-version-guard.ts',
    'src/update-check',
    // 收尾：agentActivity 与通知单例下沉到 lib/manager，不再住在 runtime/ 与旧 services/。
    'src/runtime/agent-activity.ts',
    'src/services/agent-finished-notification.ts',
    // mobile-refactor-settings-service §2：并入 lib/service/<域> 后退役的老位置。
    'src/services/search-config.store.ts',
    'src/services/agent-create.ts',
    'src/services/agent-picker.ts',
    'src/services/agent-display-label.ts',
    'src/services/agent-yaml.service.ts',
    'src/services/model-display-label.ts',
    'src/services/yaml-shared.ts',
    'src/services/yaml-document-pick.ts',
    'src/services/mcp-oauth.service.ts',
    'src/services/mcp-config.store.ts',
    'src/services/cloud-sync.service.ts',
    'src/services/cloud-sync-config.store.ts',
    'src/services/cloud-sync-progress-ui.ts',
    'src/services/cloud-sync-progress-log.ts',
    'src/services/map-cloud-sync-sdk-error.ts',
    'src/services/snapshot-file-hash.ts',
    'src/services/db-backup.service.ts',
    'src/services/db-maintenance.service.ts',
    'src/services/db-maintenance-busy.ts',
    'src/services/log-export.ts',
    // 2026-12 目录归位：八个散落老目录整体退役。
    'src/runtime',
    'src/navigation',
    'src/theme',
    'src/storage',
    'src/utils',
    'src/config-forms',
    'src/debug',
    'src/webview-host',
    // 2026-12 组件分拣：老 components/、hooks/ 与 lib/vfs/、shell/runtime/ 退役。
    // （'src/components' 死标记随二次归位退役：components/ 是业务组件新家。）
    'src/hooks',
    'src/lib/vfs',
    'src/vfs',
    'src/shell/runtime',
    'src/services',
    // 2026-12 二次归位：lib/components、lib/screens、src/db、src/shims 整目录退役
    // （新家 components/、screens/、lib/infra/db、lib/infra/aws 与 apps/mobile/shims），
    // 两个带界面的 context 离开 lib/hooks（新家 components/context）。
    'src/lib/components',
    'src/lib/screens',
    'src/db',
    'src/shims',
    'src/lib/hooks/chat/ChatTabNavContext.tsx',
    'src/lib/hooks/common/HeaderContext.tsx',
    // 2026-12 components 收口：11 个非样式 .ts 的老位置必须不再出现。
    'src/components/agents/agent-editor/useAgentEditorFormState.ts',
    'src/components/app/useRuntime.ts',
    'src/components/chat/useChatComposerController.ts',
    'src/components/chat/ChatConversationBridge.ts',
    'src/components/chat/ChatTranscriptBridge.ts',
    'src/components/chat/ComposerInputBridge.ts',
    'src/components/chat/ChatTranscriptWebViewHandle.ts',
    'src/components/chat/enrich-transcript-rows.ts',
    'src/components/prompt/prompt-turn-callback.ts',
    'src/components/chrome/header-config.ts',
    'src/components/batch/vfs-batch-bridge.ts',
    // 2026-12 ui/ 收口：21 个非组件 .ts 归位 lib/，老位置必须不再出现。
    'src/ui/preference-row/usePreferenceSource.ts',
    'src/ui/preference-row/preference-value.ts',
    'src/ui/icon-tile/name-tint.ts',
    'src/ui/main-tab-bar-metrics.ts',
    'src/ui/vfs-file-manager/dir-rule-form.ts',
    'src/screens/search/search-engine-meta.ts',
    'src/ui/rich-content/decode-literal-html-entities.ts',
    'src/ui/rich-content/highlight-code.ts',
    'src/ui/rich-content/prepare-transcript-rich-html.ts',
    'src/ui/rich-content/rich-content-limits.ts',
    'src/ui/rich-content/sanitize-rich-html.ts',
    'src/ui/webview-host/typed-message-bridge.ts',
    'src/ui/webview-host/host-theme-from-tokens.ts',
    'src/ui/webview-host/webview-theme-inject.ts',
    'src/ui/webview-host/chat-transcript/uri.ts',
    'src/ui/webview-host/chat-transcript/anchored-menu-layout.ts',
    'src/ui/webview-host/chat-transcript/scroll.ts',
    'src/ui/webview-host/code-editor/uri.ts',
    'src/ui/webview-host/composer-input/uri.ts',
    'src/ui/webview-host/rich-document/uri.ts',
    'src/ui/webview-host/rich-document/rich-document-labels.ts',
] as const;

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SCAN_SKIP.has(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            collectFiles(full, acc);
        } else if (/\.(ts|tsx)$/.test(name)) {
            acc.push(full);
        }
    }
    return acc;
}

/** 绝对路径 → 相对仓库根的 POSIX 路径（win32 下 relative 产出反斜杠）。 */
function toRepoRel(full: string): string {
    return relative(REPO_ROOT, full).split('\\').join('/');
}

/** 源码文件路径集合（相对仓库根，POSIX 分隔符）。 */
function repoSources(): string[] {
    return SCAN_DIRS.flatMap(dir => collectFiles(join(REPO_ROOT, dir))).map(toRepoRel);
}

/** 一条 import 语句是否纯类型导入（import type … / import {type A, type B} …）。 */
function isTypeOnlyImport(statement: string): boolean {
    if (/^\s*import\s+type\b/.test(statement)) return true;
    const braces = statement.match(/\{([^}]*)\}/);
    if (braces == null) return false;
    const specs = braces[1].split(',').map(spec => spec.trim()).filter(Boolean);
    return specs.length > 0 && specs.every(spec => /^type\s/.test(spec));
}

// 迁移债（2026-12 ui/ 收口裁定不迁移，豁免保留）：键盘避让两条
// （useAndroidModalKeyboardAvoid / useAdaptiveKeyboardSheetStyle）留在 ui/dialog——
// 唯一消费方 ui/dialog/ModalShell.tsx 是 ui 组件，搬去 lib/hooks 会让 ui 反向值引
// lib/hooks，被下方 ui 纯度守卫拦下。
const MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS = new Set(['ui/dialog/ModalShell.tsx']);
// 迁移债（清掉一项删一项）：hooks 层读组件层 context / 组件层 hook 与逻辑模块。
// useChatTabController 读 ChatTabProvider 的 context；useMobileScope / useAutoUpdateCheck
// 读 components/app 的 novel-master-context；useRuntime（2026-12 components 收口自
// components/app 迁入 lib/hooks/app）同样读 novel-master-context；useVfsBackNavigation
// 读 components/context 的 HeaderContext。（useChatTabScope / useChatTabScrollCache /
// useVfsFileManager 三条债已随 2026-12 components 收口清掉：prompt-turn-callback、
// ChatTranscriptBridge、useRuntime 都搬进了 lib/。）
// 收口后从这里删掉。
const MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT = new Set(['src/lib/hooks/chat/useChatTabController.ts', 'src/lib/hooks/common/useMobileScope.ts', 'src/lib/hooks/vfs/useVfsBackNavigation.ts', 'src/lib/hooks/updates/useAutoUpdateCheck.ts', 'src/lib/hooks/app/useRuntime.ts']);
// 迁移债（已清账，2026-12 components 收口随桥类型/回调槽/hook 下沉删除）：
// logic 层对界面层桥接类型的 type 引用（message-blocks 等五件类型引
// ChatTranscriptBridge、send-button 类型引 ChatConversationBridge）——桥文件搬进
// lib/service|hooks 后 type 引用全部合规，登记随之退役。
// 迁移债（已清账）：service 层对组件层的跨层引用（session-stream-webview-adapter
// 类型引 ChatTranscriptWebViewHandle）——handle 与消费方同层后合规，登记随之退役。
// 迁移债（清掉一项删一项）：manager 层对 service 层的既有跨层引用（2026-12 段三
// 把老 services/ 并进 lib/service 后显形，纯搬迁不改逻辑，债随运行时契约收口清掉）：
// runtime.port 纯类型引 SessionStreamUnitManager（运行时契约把单元管理器暴露给
// 各层）；session-lifecycle.manager 值引 SessionViewCache、user-vfs-turn.manager
// 值引 ProjectComposerStatusService（会话删除 / composer 状态条刷新的既有依赖）。
const MIGRATION_DEBT_MANAGER_SERVICE = new Set(['src/lib/manager/runtime.port.ts', 'src/lib/manager/session-lifecycle.manager.ts', 'src/lib/manager/user-vfs-turn.manager.ts']);
/** import 语句里出现 repository/impl 的路径（别名与相对路径两种形态）。 */
const IMPL_IMPORT_PATH = /(?:@\/lib\/repository\/impl\/|(?:\.\.\/)+repository\/impl\/)/;

// 迁移债登记（清掉一处删一行）：归位文件直引 repository/impl 的非 type import
// （文件 → 处数），详见 lib/repository/README.md「守卫」一节。webview-asset-uri
// 经 RnFileIo.toFileUri 拼 iOS 的 file:// URI；log-sink.mobile 直引
// document-io.repository 读「上次日志尾巴」（段三随 services/ 退役搬进
// lib/service/storage，债从老目录登记迁来）；db-file-path 直引 rn-file-io.repository
// （二次归位把 src/db 三件并进 lib/infra/db，债从 MIGRATION_DEBT_OLD_DIR_IMPL
// 迁来，老目录登记随 db/ 退役删除）。
const MIGRATION_DEBT_MOVED_IMPL: Record<string, number> = {
    'src/lib/common/webview-asset-uri.ts': 1,
    'src/lib/service/storage/log-sink.mobile.ts': 1,
    'src/lib/infra/db/db-file-path.ts': 1,
};

describe('T-U0: 目录迁移静态守卫', () => {
    it.each(GONE_PATHS)('%s 不存在', rel => {
        expect(existsSync(join(REPO_ROOT, rel))).toBe(false);
    });

    it('src/shell/navigation/ 只有根导航组装三件（MainTabBar、RootNavigator、StackScreenLayout）；AppHeader 独守 components/chrome（header-config 已进 lib/hooks/common）', () => {
        expect(readdirSync(join(SRC, 'shell/navigation')).sort()).toEqual(['MainTabBar.tsx', 'RootNavigator.tsx', 'StackScreenLayout.tsx']);
        expect(readdirSync(join(SRC, 'components/chrome')).sort()).toEqual(['AppHeader.tsx']);
    });

    it('全仓 import / mock / 源码路径字符串不含旧路径', () => {
        const offenders: string[] = [];
        for (const rel of repoSources()) {
            if (rel === SELF_PATH) continue;
            const content = readFileSync(join(REPO_ROOT, rel), 'utf8');
            for (const token of DEAD_PATH_TOKENS) {
                if (content.includes(token)) {
                    offenders.push(`${rel} :: ${token}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（扫描范围覆盖了迁移文件）', () => {
        const sources = repoSources();
        expect(sources).toContain('src/screens/chat/ChatTabScreen.tsx');
        expect(sources).toContain('src/lib/repository/impl/vfs.repository.ts');
        expect(sources).toContain('src/components/vfs/VfsFileManager.tsx');
        expect(sources).toContain('src/components/chrome/AppHeader.tsx');
        expect(sources).toContain('src/components/app/novel-master-context.tsx');
        expect(sources).toContain('src/bootstrap/create-mobile-runtime.ts');
        expect(sources).toContain('src/lib/logic/chat/message-blocks.ts');
        expect(sources).toContain('src/lib/infra/db/connection.ts');
        expect(sources).toContain('src/lib/manager/runtime.port.ts');
        expect(sources).toContain('src/lib/common/webview-asset-uri.ts');
        // 2026-12 components 收口的新家。
        expect(sources).toContain('src/lib/hooks/agents/useAgentEditorFormState.ts');
        expect(sources).toContain('src/lib/hooks/app/useRuntime.ts');
        expect(sources).toContain('src/lib/hooks/chat/useChatComposerController.ts');
        expect(sources).toContain('src/lib/hooks/chat/ChatConversationBridge.ts');
        expect(sources).toContain('src/lib/hooks/chat/ComposerInputBridge.ts');
        expect(sources).toContain('src/lib/hooks/chat/enrich-transcript-rows.ts');
        expect(sources).toContain('src/lib/hooks/prompt/prompt-turn-callback.ts');
        expect(sources).toContain('src/lib/hooks/common/header-config.ts');
        expect(sources).toContain('src/lib/service/chat/ChatTranscriptBridge.ts');
        expect(sources).toContain('src/lib/service/chat/ChatTranscriptWebViewHandle.ts');
        // 2026-12 ui/ 收口的新家。
        expect(sources).toContain('src/lib/hooks/preference/usePreferenceSource.ts');
        expect(sources).toContain('src/lib/logic/search/search-engine-meta.ts');
        expect(sources).toContain('src/lib/logic/webview-host/typed-message-bridge.ts');
        expect(sources).toContain('src/lib/logic/rich-content/prepare-transcript-rich-html.ts');
        expect(sources).toContain('src/lib/logic/webview-host/chat-transcript/anchored-menu-layout.ts');
        expect(sources.some(p => p.startsWith('__tests__/'))).toBe(true);
    });

    // 2026-12 段三收尾：老 screens/ 与 services/ 按功能并进 lib/ 后的新家清单锁定。
    // （2026-12 二次归位：screens/ 出 lib 进 src 顶层，路径同步。）
    it('段三落位：screens 功能目录与 lib/service 新增文件清单', () => {
        expect(readdirSync(join(SRC, 'screens')).sort()).toEqual(['about', 'agents', 'appearance', 'chat', 'cloud-sync', 'files', 'mcp', 'models', 'profile', 'providers', 'search', 'skills', 'smart-sort', 'storage', 'usage-stats']);
        expect(readdirSync(join(SRC, 'screens/chat')).sort()).toEqual(['ChatConfigScreen.tsx', 'ChatTabScreen.tsx', 'PromptEditorScreen.tsx', 'PromptTurnDetailScreen.tsx', 'RealPromptScreen.tsx', 'SessionDetailScreen.tsx', 'SubagentSessionScreen.tsx']);
        expect(readdirSync(join(SRC, 'screens/providers')).sort()).toEqual(['ProviderBodyParamsScreen.tsx', 'ProviderCreateScreen.tsx', 'ProviderDetailScreen.tsx', 'ProviderFetchModelsScreen.tsx', 'ProviderHeadersScreen.tsx', 'ProvidersScreen.tsx']);
        expect(readdirSync(join(SRC, 'screens/usage-stats')).sort()).toEqual(['DetailTab.tsx', 'RequestsTab.tsx', 'StatsFilterBar.tsx', 'SummaryTab.tsx', 'TokenUsageStatsScreen.tsx']);
        const serviceChat = readdirSync(join(SRC, 'lib/service/chat')).sort();
        for (const file of ['chat-agent-meta.ts', 'chat-prompt-tokens.service.ts', 'manual-compaction.service.ts', 'message-rollback.service.ts', 'prompt-preview.service.ts', 'scope-key-cache.ts', 'session-stream-unit-manager.service.ts', 'session-stream-unit.ts', 'session-stream-webview-adapter.ts', 'snapshot-complete-signal.ts', 'stream-wire-queue.ts', 'ChatTranscriptBridge.ts', 'ChatTranscriptWebViewHandle.ts']) {
            expect(serviceChat).toContain(file);
        }
        expect(readdirSync(join(SRC, 'components/usage-stats')).sort()).toEqual(['MetricDetailSheet.tsx', 'PieChart.tsx']);
        expect(readdirSync(join(SRC, 'lib/common')).sort()).toContain('yield-quantum.ts');
    });

    // 2026-12 组件分拣：新目录清单锁定（多文件 / 少文件都红），防止分拣结果被
    // 悄悄搬走或新文件落错层。（2026-12 二次归位：components/ 出 lib 进 src 顶层，
    // 纯函数旁件挪 lib/logic，本清单同步。）
    it('components 分拣落位：新功能目录清单与预期完全相等', () => {
        expect(readdirSync(join(SRC, 'components/agents')).sort()).toEqual(['AgentEditorForm.tsx', 'AgentList.tsx', 'AgentPickerModal.tsx', 'ExpandablePromptInput.tsx', 'PromptMacroTextInput.tsx', 'ToolPolicyPicker.tsx', 'agent-editor']);
        // 2026-12 components 收口：useAgentEditorFormState 迁 lib/hooks/agents。
        expect(readdirSync(join(SRC, 'components/agents/agent-editor')).sort()).toEqual(['AgentEditorBasicSection.tsx', 'AgentEditorInvalidCard.tsx', 'AgentEditorModelSection.tsx', 'AgentEditorToolsSection.tsx', 'DynamicBlocksCard.tsx', 'PersistBlocksCard.tsx', 'PromptBlockActions.tsx', 'PromptLayoutSection.tsx', 'PromptSectionHead.tsx']);
        // 2026-12 components 收口：prompt-turn-callback 迁 lib/hooks/prompt。
        expect(readdirSync(join(SRC, 'components/prompt')).sort()).toEqual(['PromptToolGroupCard.tsx', 'PromptTurnCard.tsx', 'PromptTurnLeafCard.tsx', 'PromptWorkplaceCard.tsx']);
        // 2026-12 components 收口：vfs-batch-bridge 并进 VfsFileManager，batch 只剩框架组件。
        expect(readdirSync(join(SRC, 'components/batch')).sort()).toEqual(['BatchMode.tsx']);
        expect(readdirSync(join(SRC, 'components/skills')).sort()).toEqual(['SkillPicker.tsx']);
        expect(readdirSync(join(SRC, 'components/updates')).sort()).toEqual(['UpdateCheckHost.tsx', 'UpdateCheckResultModal.tsx']);
        expect(readdirSync(join(SRC, 'components/cloud-sync')).sort()).toEqual(['CloudSyncProgressPanel.tsx']);
        expect(readdirSync(join(SRC, 'components/usage-stats')).sort()).toEqual(['MetricDetailSheet.tsx', 'PieChart.tsx']);
        // VfsMoveDirPicker 已退役：批量移动的目标目录选择改走独立页 VfsMoveTarget（VfsFileManager 选择模式）。
        expect(readdirSync(join(SRC, 'components/vfs')).sort()).toEqual(['DirectoryRuleSheet.tsx', 'FileMarkdownPreview.tsx', 'FileReferencePicker.tsx', 'VfsFileManager.tsx']);
        expect(readdirSync(join(SRC, 'ui/vfs-file-manager')).sort()).toEqual(['AnnotatePickModal.tsx', 'TemplateSyncButton.tsx', 'VfsCrumbs.tsx', 'VfsIcons.tsx', 'VfsPathCard.tsx', 'VfsRow.tsx', 'VfsTransferBanner.tsx']);
        expect(readdirSync(join(SRC, 'ui/editor-shell')).sort()).toEqual(['AndroidKeyboardClipBody.tsx', 'EditorScreenShell.tsx']);
        expect(readdirSync(join(SRC, 'ui/rich-content')).sort()).toEqual(['RichContentBody.tsx']);
        expect(readdirSync(join(SRC, 'ui/card')).sort()).toEqual(['CollapsibleCard.tsx']);
        expect(readdirSync(join(SRC, 'ui/charts')).sort()).toEqual(['StackedBars.tsx']);
        expect(readdirSync(join(SRC, 'ui/help-section')).sort()).toEqual(['HelpSection.tsx']);
        expect(readdirSync(join(SRC, 'ui/segmented-control')).sort()).toEqual(['SegmentedControl.tsx']);
        expect(readdirSync(join(SRC, 'ui/form')).sort()).toEqual(['FormOverlayHost.tsx', 'FormSectionCard.tsx', 'FormTextInput.tsx', 'ScreenFormLayout.tsx']);
    });

    // 2026-12 ui/ 收口：非组件 .ts 归位后的新家清单锁定（多件少件都红）。
    it('ui/ 收口落位：lib/hooks/preference 与 lib/logic 新功能目录清单', () => {
        expect(readdirSync(join(SRC, 'lib/hooks/preference')).sort()).toEqual(['usePreferenceSource.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/search')).sort()).toEqual(['search-engine-meta.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/preference')).sort()).toEqual(['preference-value.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/icon-tile')).sort()).toEqual(['name-tint.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/main-tab-bar')).sort()).toEqual(['main-tab-bar-metrics.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/rich-content')).sort()).toEqual(['decode-literal-html-entities.ts', 'highlight-code.ts', 'prepare-transcript-rich-html.ts', 'rich-content-limits.ts', 'sanitize-rich-html.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host')).sort()).toEqual(['chat-transcript', 'code-editor', 'composer-input', 'host-theme-from-tokens.ts', 'rich-document', 'typed-message-bridge.ts', 'webview-theme-inject.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/chat-transcript')).sort()).toEqual(['anchored-menu-layout.ts', 'scroll.ts', 'uri.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/code-editor')).sort()).toEqual(['uri.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/composer-input')).sort()).toEqual(['uri.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/rich-document')).sort()).toEqual(['rich-document-labels.ts', 'uri.ts']);
    });

    // ui/ 纯度守卫拦下口径默认去处（lib/hooks）后留守的非组件件：键盘 hook 三件的
    // 消费方是 ui 组件，两个 WebView 桥与宿主组件同住（桥契约随消费方住）。清单锁定
    // ——加一件、搬走一件或塞进新文件都红。
    it('ui/ 留守的非组件 .ts 清单（键盘 hook 与 webview 桥契约）', () => {
        expect(readdirSync(join(SRC, 'ui/preference-row')).sort()).toEqual(expect.arrayContaining(['usePreferenceCommit.ts']));
        expect(readdirSync(join(SRC, 'ui/webview-host')).sort()).toEqual(['code-editor', 'rich-document']);
        expect(readdirSync(join(SRC, 'ui/webview-host/code-editor')).sort()).toEqual(['CodeEditorBridge.ts', 'CodeEditorWebView.tsx']);
        expect(readdirSync(join(SRC, 'ui/webview-host/rich-document')).sort()).toEqual(['RichDocumentBridge.ts', 'RichDocumentWebView.tsx']);
    });

    // 2026-12 二次归位（chore/mobile-layout）：界面层出 lib、纯函数进 lib/logic、
    // 装配进 src/bootstrap、db 与运行时 shim 进 lib/infra、打包替身出 src 的新家清单。
    it('二次归位落位：components/context、bootstrap、lib/logic、lib/infra、shims 清单', () => {
        // 2026-12 components 收口：useRuntime 迁 lib/hooks/app，app/ 只剩 context。
        expect(readdirSync(join(SRC, 'components/app')).sort()).toEqual(['novel-master-context.tsx']);
        expect(readdirSync(join(SRC, 'components/context')).sort()).toEqual(['ChatTabNavContext.tsx', 'HeaderContext.tsx']);
        expect(readdirSync(join(SRC, 'bootstrap')).sort()).toEqual(['create-mobile-runtime.ts', 'mcp-slice.ts', 'mobile-sksp.ts', 'reboot-waiter.ts', 'setup-llm-fetch.ts']);
        // 2026-12 ui/ 收口：lib/logic 新增 search / preference / icon-tile / main-tab-bar / rich-content / webview-host 六个功能目录。
        expect(readdirSync(join(SRC, 'lib/logic')).sort()).toEqual(['agents', 'chat', 'icon-tile', 'main-tab-bar', 'mcp', 'preference', 'provider', 'rich-content', 'search', 'skills', 'usage-stats', 'vfs', 'webview-host']);
        expect(readdirSync(join(SRC, 'lib/logic/agents')).sort()).toEqual(['agent-editor-state.ts', 'agent-mode-tab.ts', 'agent-tool-catalog.ts', 'allocate-agent-display-name.ts', 'prompt-collapse.ts', 'prompt-macro-input.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/chat')).sort()).toEqual(['chat-conversation-update-plan.ts', 'chat-transcript-selection-menu.ts', 'composer-at-path.ts', 'composer-highlight.ts', 'composer-send-scan.ts', 'composer-send-state.ts', 'composer-token-insert.ts', 'message-blocks.ts', 'message-edit.ts', 'prepare-stream-tail-html.ts', 'send-button.ts', 'snapshot-chunk-bounds.ts', 'token-ranges.ts', 'transcript-labels.ts', 'transcript-stream-projection.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/mcp')).sort()).toEqual(['mcp-status-label.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/provider')).sort()).toEqual(['ui-labels.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/skills')).sort()).toEqual(['skill-name-suggest.ts', 'skill-ui.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/usage-stats')).sort()).toEqual(['format.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/vfs')).sort()).toEqual(['build-front-matter-document-html.ts', 'dir-rule-form.ts', 'file-annotate-gate.ts', 'vfs-direct-children-order.ts', 'vfs-import-copy.ts', 'vfs-inclusion-cycle.ts']);
        expect(readdirSync(join(SRC, 'lib/infra/db')).sort()).toEqual(['connection.ts', 'constants.ts', 'db-file-path.ts']);
        expect(readdirSync(join(SRC, 'lib/infra/aws')).sort()).toEqual(['aws-rn-fetch-handler.ts', 'aws-rn-s3-client.ts', 'aws-rn-stream-collector.ts']);
        expect(readdirSync(join(REPO_ROOT, 'shims')).sort()).toEqual(['aws-xml-parser.js', 'node-fs.js']);
    });

    it('components 分拣落位：runtime 契约、useRuntime、VFS 四件与键盘 hooks 的新家', () => {
        const manager = readdirSync(join(SRC, 'lib/manager')).sort();
        for (const file of ['mcp-runtime.port.ts', 'runtime.port.ts']) {
            expect(manager).toContain(file);
        }
        // 2026-12 components 收口：useRuntime 的新家 lib/hooks/app（components/app 只剩 context）。
        expect(readdirSync(join(SRC, 'lib/hooks/app')).sort()).toEqual(['useRuntime.ts']);
        expect(readdirSync(join(SRC, 'lib/hooks/agents')).sort()).toEqual(['useAgentEditorFormState.ts']);
        expect(readdirSync(join(SRC, 'lib/common')).sort()).toEqual(expect.arrayContaining(['atomic-range-delete.ts', 'html.ts', 'vfs-row-mapper.ts']));
        expect(readdirSync(join(SRC, 'lib/common')).sort()).not.toContain('format-relative-time.ts');
        expect(readdirSync(join(SRC, 'lib/icons')).sort()).not.toContain('entity-icon.ts');
        expect(readdirSync(join(SRC, 'lib/service/vfs')).sort()).toEqual(['workplace-block.service.ts']);
        expect(readdirSync(join(SRC, 'lib/hooks/files')).sort()).toEqual(['file-editor-saved-callback.ts']);
        // 2026-12 components 收口：prompt-turn-callback 与既有回调槽同住。
        expect(readdirSync(join(SRC, 'lib/hooks/prompt')).sort()).toEqual(['prompt-editor-callback.ts', 'prompt-turn-callback.ts']);
        expect(readdirSync(join(SRC, 'lib/hooks/updates')).sort()).toEqual(['useAutoUpdateCheck.ts']);
        // 2026-12 components 收口：composer 控制器、会话桥、输入桥、转录富化进 chat；
        // header-config 与路由参数契约同住 common。
        expect(readdirSync(join(SRC, 'lib/hooks/chat')).sort()).toEqual(expect.arrayContaining(['useAgentStreamMetrics.ts', 'useAndroidChatBackHandler.ts', 'useChatComposerController.ts', 'ChatConversationBridge.ts', 'ComposerInputBridge.ts', 'enrich-transcript-rows.ts']));
        expect(readdirSync(join(SRC, 'lib/hooks/common')).sort()).toEqual(expect.arrayContaining(['useBatchDeleteConfirm.ts', 'useFocusListReload.ts', 'useUnsavedGuard.ts', 'header-config.ts']));
        expect(readdirSync(join(SRC, 'ui/dialog')).sort()).toEqual(expect.arrayContaining(['TextPromptModal.tsx', 'useAdaptiveKeyboardSheetStyle.ts', 'useAndroidModalKeyboardAvoid.ts']));
        expect(readdirSync(join(SRC, 'ui/sheet')).sort()).toEqual(expect.arrayContaining(['MonthRangePickerSheet.tsx']));
    });

    // 2026-12 样式集中迁移（exp/unistyles）收口：界面层四片区（components / ui /
    // screens / shell）的组件文件零 StyleSheet.create，样式统一住 src/styles/ 专区；
    // components / screens / shell 只放组件与页面（tsx），零 .ts。ui/theme/**
    // （ThemeContext / tokens / scheme / paper-theme / unistyles）是主题真源，
    // 原样留驻原位、豁免样式断言；ui/ 的键盘避让与 usePreferenceCommit 等 hook、
    // webview-host 的 CodeEditorBridge / RichDocumentBridge 桥契约是 hook / 数据
    // 契约不是样式，留原位合法——ui/ 因此不做零 .ts 断言，样式口径只拦
    // StyleSheet.create。
    it('components / screens / shell 下零 .ts、零 StyleSheet.create（样式已全部迁 src/styles/）', () => {
        for (const area of ['components', 'screens', 'shell']) {
            const files = collectFiles(join(SRC, area));
            expect(files.map(toRepoRel).filter(rel => /\.ts$/.test(rel))).toEqual([]);
            expect(files.filter(full => readFileSync(full, 'utf8').includes('StyleSheet.create')).map(toRepoRel)).toEqual([]);
        }
    });

    it('ui/ 下零 StyleSheet.create（theme/** 主题真源豁免）', () => {
        const offenders = collectFiles(join(SRC, 'ui'))
            .filter(full => toRepoRel(full).startsWith('src/ui/theme/') === false)
            .filter(full => readFileSync(full, 'utf8').includes('StyleSheet.create'))
            .map(toRepoRel);
        expect(offenders).toEqual([]);
    });

    // 2026-12 样式集中迁移收口：src/styles/ 是样式专区——只允许 .styles.ts
    // （全目录扫描，天然覆盖 components / ui / screens / shell 全部片区）。
    it('src/styles/ 下只允许 .styles.ts 文件', () => {
        const offenders = collectFiles(join(SRC, 'styles')).map(toRepoRel).filter(rel => !/\.styles\.ts$/.test(rel));
        expect(offenders).toEqual([]);
    });
});

describe('T-U0: src/ui/ 纯组件层', () => {
    it("ui/ 下文件不 import navigation/、services/、shell/（ToastHost 的 useToast 转发出口已退役，消费方直引 ui/toast）", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(?:navigation|services|shell)\//.test(content) || /from '(\.\.\/)+(navigation|services|shell)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // mobile-03 Step 6（phase-mobile-move）扩展：ui/ 是纯组件层，manager 与
    // repository 是业务装配，依赖方向 ui ← lib，不许反向（含类型导入）。
    it("ui/ 下文件不 import lib/manager、lib/repository", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/lib\/(manager|repository)\//.test(content) || /from '(\.\.\/)+lib\/(manager|repository)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // 2026-11 目录倒置收口：ui/ 不依赖业务层的运行时值；纯类型导入豁免——
    // vfs 纯组件消费 hooks/service 的控制器与行类型是登记过的用法。
    // （2026-12 二次归位：screens/components 出 lib 进 src 顶层，业务层路径
    // 同步扩到新家。）
    it("ui/ 下文件不 import lib/ 业务层的运行时值（type-only 导入豁免）", () => {
        const BIZ_PATH = /(?:@\/(?:components|screens)\/|(?:\.\.\/)+(?:components|screens)\/|(?:@\/|(?:\.\.\/)+)lib\/(?:hooks|service|manager|repository)\/)/;
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const statements = readFileSync(full, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            const hasValueImport = statements.some(stmt => BIZ_PATH.test(stmt) && !isTypeOnlyImport(stmt));
            if (hasValueImport) offenders.push(toRepoRel(full));
        }
        expect(offenders).toEqual([]);
    });

    // 老 hooks/（src/hooks/）是未迁移目录，ui/ 不许新增依赖。
    it('ui/ 下文件不 import 老 hooks/（迁移债见 MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS）', () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const rel = toRepoRel(full).replace(/^src\//, '');
            if (MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS.has(rel)) continue;
            const content = readFileSync(full, 'utf8');
            if (/@\/hooks\//.test(content) || /from '(\.\.\/)+hooks\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // theme/ 已于 2026-12 目录归位退役（真源在 ui/theme 与 shell/providers），禁止复辟；
    // ui/ 的主题取用统一走 @/ui/theme/ThemeContext。
    it("ui/ 下文件不 import 退役的 theme/", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/theme\//.test(content) || /from '(\.\.\/)+theme\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });
});

describe('T-U0: ui/vfs-file-manager 纯组件层', () => {
    it("ui/vfs-file-manager/ 下文件不 import shell/、navigation/、runtime/、services/、useRuntime", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui/vfs-file-manager'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(?:shell|navigation|runtime|services)\//.test(content) || /useRuntime/.test(content) || /from '(\.\.\/)+(shell|navigation|runtime|services)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });
});

// T-U1（2026-11 目录倒置，2026-12 二次归位修订）：依赖方向只有一条——
// shell → screens → components → hooks → service → manager → repository → core，
// 逐层只准向下引用；screens 是组合顶，不被任何层引用；logic 是组件旁纯函数层，
// 只被 components / hooks / manager 向下引用，自己不碰任何界面与服务层（桥接
// 类型的 type 引用是登记债）。screens 与 components 现住 src 顶层，hooks 及以下
// 留 lib/。反向 import 即断。
describe('T-U1: 层方向守卫（screens→components→hooks→service→manager→repository，logic 为纯函数层）', () => {
    /** 匹配「import … from <layer>」的别名与相对路径两种形式；lib 层带 lib/ 前缀，顶层界面层不带。 */
    function importing(layer: string, top = false): RegExp {
        const alias = top ? `@/${layer}/` : `@/lib/${layer}/`;
        return new RegExp(`from\\s+['"](?:${alias.replaceAll('/', '/')}|(?:\\.\\./)+${layer}/)`);
    }

    /** 收集某个层目录下的全部源文件（base 相对 SRC）。 */
    function layerOffenders(layerDirs: readonly string[], forbidden: RegExp): string[] {
        const offenders: string[] = [];
        for (const dir of layerDirs) {
            const base = dir === 'screens' || dir === 'components' ? join(SRC, dir) : join(SRC, 'lib', dir);
            for (const full of collectFiles(base)) {
                if (forbidden.test(readFileSync(full, 'utf8'))) offenders.push(toRepoRel(full));
            }
        }
        return offenders;
    }

    it('screens 不被任何层引用（shell 根导航组装是唯一合法消费方）', () => {
        expect(layerOffenders(['components', 'hooks', 'service', 'manager', 'repository', 'logic'], importing('screens', true))).toEqual([]);
    });

    it('components 不 import screens', () => {
        expect(layerOffenders(['components'], importing('screens', true))).toEqual([]);
    });

    // T-U2：仓储分 port / impl。port 只有类型（零运行时导出、零值 import）；manager 对 impl
    // 只许 import type（依赖声明落在 port 上）。无状态函数包（VfsRepository）直接引值是迁移债。
    it('lib/repository/port 只有类型导出，且不产生任何值 import', () => {
        for (const full of collectFiles(join(SRC, 'lib/repository/port'))) {
            const content = readFileSync(full, 'utf8');
            expect(content).not.toMatch(/export\s+(?:const|let|function|class|enum|async)\b/);
            expect(content).not.toMatch(/^import\s+(?!type\b)/m);
        }
    });

    // 使用仓储只经两处：RepositoryFactory（repository-factory.ts）与运行时注册表 Repositories（repositories.ts）。
    // 其余各层与 shell 对 impl 只许 import type（依赖声明落在 port 上）。
    it('各层与 shell 不直接 import lib/repository/impl（仓储只经 RepositoryFactory / Repositories 取；归位文件的既有债见 MIGRATION_DEBT_MOVED_IMPL）', () => {
        // 抽 import 语句再判 type-only：多行 import 与相对路径形式（../../repository/impl/）同样不漏。
        const offenders: string[] = [];
        for (const base of [join(SRC, 'screens'), join(SRC, 'components'), join(SRC, 'lib/hooks'), join(SRC, 'lib/service'), join(SRC, 'lib/manager'), join(SRC, 'shell')]) {
            for (const full of collectFiles(base)) {
                if (MIGRATION_DEBT_MOVED_IMPL[toRepoRel(full)] != null) continue;
                const statements = readFileSync(full, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
                if (statements.some(stmt => IMPL_IMPORT_PATH.test(stmt) && !isTypeOnlyImport(stmt))) offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    it('lib/logic 不 import screens、components、hooks、service、manager、repository（桥类型的 type 引用已随 2026-12 桥下沉合规，登记退役；对 service 的 type 引用豁免）', () => {
        expect(layerOffenders(['logic'], importing('(?:screens|components)', true))).toEqual([]);
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'lib/logic'))) {
            // 语句抽取锚定行首：注释里的「import …」词不能被拼进真语句（否则
            // isTypeOnlyImport 会因为拼接了注释文本而误判）。
            const statements = readFileSync(full, 'utf8').match(/(^|\n)import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            if (statements.some(stmt => importing('(?:hooks|service|manager|repository)').test(stmt) && !isTypeOnlyImport(stmt))) offenders.push(toRepoRel(full));
        }
        expect(offenders).toEqual([]);
    });

    it('lib/hooks 不 import screens、components（迁移债见 MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT）', () => {
        expect(layerOffenders(['hooks'], importing('(?:screens|components)', true)).filter((file) => !MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT.has(file))).toEqual([]);
    });

    it('lib/service 不 import screens、components、hooks 三层（既有跨层引用已随 2026-12 handle 同层化合规，登记退役）', () => {
        expect(layerOffenders(['service'], importing('(?:screens|components)', true))).toEqual([]);
        expect(layerOffenders(['service'], importing('hooks'))).toEqual([]);
    });

    it('lib/manager 不 import screens、components、hooks、service 四层（既有跨层引用见 MIGRATION_DEBT_MANAGER_SERVICE）', () => {
        expect(layerOffenders(['manager'], importing('(?:screens|components)', true)).filter((file) => !MIGRATION_DEBT_MANAGER_SERVICE.has(file))).toEqual([]);
        expect(layerOffenders(['manager'], importing('(?:hooks|service)')).filter((file) => !MIGRATION_DEBT_MANAGER_SERVICE.has(file))).toEqual([]);
    });

    it('lib/repository 不 import screens、components、hooks、service、manager 五层', () => {
        expect(layerOffenders(['repository'], importing('(?:screens|components)', true))).toEqual([]);
        expect(layerOffenders(['repository'], importing('(?:hooks|service|manager)'))).toEqual([]);
    });

    // 守卫有牙：扫描范围必须真的盖住界面层与 lib/ 各层，目录再挪动也不会静默缩水。
    it('守卫有牙（扫描范围覆盖界面层与 lib/ 各层）', () => {
        for (const dir of [['screens', SRC], ['components', SRC], ['logic', join(SRC, 'lib')], ['hooks', join(SRC, 'lib')], ['service', join(SRC, 'lib')], ['manager', join(SRC, 'lib')], ['repository', join(SRC, 'lib')]] as const) {
            expect(collectFiles(join(dir[1], dir[0])).map(toRepoRel).length).toBeGreaterThan(0);
        }
    });
});

// T-U2 收尾：归位文件对 repository/impl 的迁移债（详见 lib/repository/README.md
// 「守卫」一节）随各自功能重构清掉；2026-12 目录归位把 webview-asset-uri 搬进了
// lib/common、段三把 log-sink.mobile 搬进了 lib/service/storage、二次归位把 src/db
// 三件搬进了 lib/infra/db，它们的 impl 直引债统一在 MIGRATION_DEBT_MOVED_IMPL 里
// 显式登记。实际违规集合必须与登记完全相等——
// 多出直引、或清掉一处没同步删登记，都红。
describe('T-U2: 直引 repository/impl 的迁移债登记', () => {
    it('归位文件（webview-asset-uri / log-sink.mobile / db-file-path）对 impl 的非 type import 与 MIGRATION_DEBT_MOVED_IMPL 完全相等', () => {
        const actual: Record<string, number> = {};
        for (const rel of Object.keys(MIGRATION_DEBT_MOVED_IMPL)) {
            const statements = readFileSync(join(REPO_ROOT, rel), 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            const hits = statements.filter(stmt => IMPL_IMPORT_PATH.test(stmt) && !isTypeOnlyImport(stmt)).length;
            if (hits > 0) actual[rel] = hits;
        }
        expect(actual).toEqual(MIGRATION_DEBT_MOVED_IMPL);
    });
});

// mobile-refactor-settings-service §3.2：设置页只经服务注册表 `Services.get().<域>` 出去，
// 不直接碰 runtime，也不 import 老 hooks/useRuntime 与旧服务目录；允许的例外为零。
describe('设置页不直接碰 runtime / 旧服务目录', () => {
    const SETTINGS_SOURCES = [
        'screens/profile/ProfileTabScreen.tsx',
        'screens/about/AboutScreen.tsx', 'screens/agents/AgentsSettingsScreen.tsx', 'screens/chat/ChatConfigScreen.tsx',
        'screens/cloud-sync/CloudSyncConfigScreen.tsx', 'screens/cloud-sync/CloudSyncProgressScreen.tsx', 'screens/cloud-sync/CloudSyncStorageScreen.tsx',
        'screens/mcp/McpServerDetailScreen.tsx', 'screens/mcp/McpServersScreen.tsx', 'screens/models/ModelSamplingScreen.tsx',
        'screens/providers/ProviderCreateScreen.tsx', 'screens/providers/ProviderDetailScreen.tsx', 'screens/providers/ProvidersScreen.tsx',
        'screens/providers/ProviderFetchModelsScreen.tsx',
        'screens/search/SearchEngineDetailScreen.tsx', 'screens/search/SearchEnginesScreen.tsx', 'screens/skills/SkillDetailScreen.tsx',
        'screens/skills/SkillFormScreen.tsx', 'screens/skills/SkillPanelScreen.tsx', 'screens/skills/SkillsSettingsScreen.tsx',
        'screens/files/VfsMoveTargetScreen.tsx', 'screens/smart-sort/SmartSortRuleEditorScreen.tsx',
        'screens/smart-sort/SmartSortRulesScreen.tsx', 'screens/storage/StorageConfigScreen.tsx', 'screens/usage-stats/TokenUsageStatsScreen.tsx',
        'components/agents/AgentEditorForm.tsx', 'components/agents/AgentList.tsx',
        'components/agents/AgentPickerModal.tsx', 'components/provider/ModelPickerModal.tsx',
        'components/usage-stats/MetricDetailSheet.tsx',
        'components/skills/SkillPicker.tsx',
    ];
    // 注册表在 lib/service 与装配处（装配簇在 components/app/）之外的全部消费方：
    // 新增消费方而没登记进清单时，下面的反向断言会红。
    const REGISTRY_CONSUMERS = ['lib/hooks/updates/useAutoUpdateCheck.ts', 'shell/providers/ThemeProvider.tsx', 'components/provider/KeyValueListScreen.tsx', ...SETTINGS_SOURCES];
    // 成员访问 `runtime.x` / 可选链 `runtime?.x`、整对象解构 `const {a} = runtime`、改名 `const r = runtime;`、直接 import useRuntime 都算碰 runtime；
    // 前面不是点号或标识符字符才算 runtime 对象：core 的 AgentDefinition.runtime 字段（`def.runtime?.x`）不误伤。
    const RUNTIME_TOKEN = /(?<![.\w])runtime\??\.|\}\s*=\s*runtime\s*[,;)\n]|=\s*runtime\s*;|\buseRuntime\b/;
    const OLD_SOURCE_IMPORT = /from\s+['"](?:@\/|\.\.\/)+(?:hooks\/useRuntime|services\/|storage\/|update-check\/)/;
    // 注册表之外的类型入口只有 service-set.port：页面 / 组件不直接引单域服务文件（常量走服务成员，类型走 port）。
    // files / chat / projects 是聊天树的老式服务（依赖当首参、未进注册表），随聊天页重构收口，这里先不拦。
    const PORT_CONSUMERS = [...REGISTRY_CONSUMERS, 'components/updates/UpdateCheckResultModal.tsx'];
    const DOMAIN_SERVICE_IMPORT = /from\s+['"]@\/lib\/service\/(?!(?:services|service-set\.port|files\/|chat\/|projects\/))/;

    it('注册表的消费方全部在守卫清单内', () => {
        const consumers = collectFiles(SRC)
            // lib/service 是注册表本体；components/app 是装配簇（novel-master-context
            // 在这里 provide Repositories/Services，是注册表的生产方不是消费方）。
            .filter(full => !/^src\/(lib\/service|components\/app)\//.test(toRepoRel(full)))
            .filter(full => /Services\.get\(/.test(readFileSync(full, 'utf8')))
            .map(full => toRepoRel(full).replace(/^src\//, ''))
            .sort();
        expect(consumers).toEqual([...REGISTRY_CONSUMERS].sort());
    });

    it.each(SETTINGS_SOURCES)('%s 存在', rel => {
        expect(existsSync(join(SRC, rel))).toBe(true);
    });

    it.each(REGISTRY_CONSUMERS)('%s 不出现 runtime. 成员访问', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(RUNTIME_TOKEN);
    });

    it.each(REGISTRY_CONSUMERS)('%s 不 import useRuntime / 旧服务目录', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(OLD_SOURCE_IMPORT);
    });

    it.each(PORT_CONSUMERS)('%s 不直接 import 单域服务文件', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(DOMAIN_SERVICE_IMPORT);
    });
});
