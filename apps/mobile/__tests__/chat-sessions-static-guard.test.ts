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
 * 2026-12 lib 分层归位（本次，mobile-boundary 片6）：manager / repository 是业务与
 * 数据层的内部结构，界面层（screens/components/ui/shell + App.tsx）与 lib/hooks
 * 一律不许 import（值与 type、含相对形态，mobile-boundary 规则五/六）；新建
 * lib/utils 平台工具层，禁引 service/manager/repository（规则七）；lib/common
 * 解散——业务纯函数进 lib/logic（html / atomic-range-delete 进
 * webview-host/composer-input、model-key 进 providers、reboot-waiter 进 app、
 * vfs-row-mapper 进 vfs），平台工具六件进 lib/utils，bottom-capsule-occupancy
 * 进 lib/hooks/common（规则八）；runtime-holder 随「lib 取 runtime 的基础设施」
 * 定性搬 lib/service（规则三正则同步）；webview-asset-uri 的 impl 直引债随
 * toFileUri 两行等价内联清账，session-lifecycle / user-vfs-turn 的
 * manager→service 债随整文件搬迁清账（两处 MIGRATION_DEBT 各删行退役）。
 * 2026-12 服务组装收口（service-composition W6，本次）：静态登记表落地后的守卫收口——
 * 旧 holder（services / service-factory / runtime-holder）C4 末退役进 GONE_PATHS，
 * 仓储按功能分包（lib/repository/<功能>/{impl,port}）后平铺 impl/、port/ 与
 * repositories 三件 C5 退役；设置页块整块退役（REGISTRY_CONSUMERS 语义被规则十一③
 * 的单向 ⊆ 断言取代、runtime 成员访问接回规则十三）；规则十~十三全量启用（§9.1，
 * 启用前全量重扫底数为零——规则十深引 0、规则十一①②③ 0/0/⊆ 满足、规则十二①②④
 * 0（②仅 MIGRATION_DEBT_MOVED_IMPL 登记债 1）、规则十三 0）。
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
    // 2026-12 mobile 收口：bootstrap 装配收口（mcp-slice / mobile-sksp / setup-llm-fetch
    // 出 bootstrap；mcp 切片归 service/mcp/port、request-adapter 归 logic/mcp），老路径退役。
    '@/lib/manager/mcp-runtime.port',
    '@/bootstrap/mcp-slice',
    '@/bootstrap/mobile-sksp',
    '@/bootstrap/setup-llm-fetch',
    '@/lib/utils/mcp-request-adapter',
    // 2026-12 服务组装收口：仓储平铺 impl/、port/ 老位置退役（新家 lib/repository/<功能>/…，
    // 子串带尾斜杠防命中新路径的功能段——'lib/repository/vfs/port/' 不含 'lib/repository/port/'）。
    'lib/repository/impl/',
    'lib/repository/port/',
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
    // 2026-12 服务组装收口（§6/§9.2 分批）：三 holder C4 末退役；仓储按功能分包后，
    // 平铺 impl/、port/ 整目录与 repositories 三件 C5 退役（新家 lib/repository/<功能>/…）。
    'src/lib/service/services.ts',
    'src/lib/service/service-factory.ts',
    'src/lib/service/runtime-holder.ts',
    'src/lib/repository/repositories.ts',
    'src/lib/repository/repository-factory.ts',
    'src/lib/repository/port/repositories.port.ts',
    'src/lib/repository/impl',
    'src/lib/repository/port',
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
// 读 components/app 的 novel-master-context；useVfsBackNavigation
// 读 components/context 的 HeaderContext。（useChatTabScope / useChatTabScrollCache /
// useVfsFileManager 三条债已随 2026-12 components 收口清掉：prompt-turn-callback、
// ChatTranscriptBridge 都搬进了 lib/；useRuntime 的「读 novel-master-context」一条
// 已随 mobile-boundary 片1 收尾退役——hook 文件删除，从这里删行。）
// 收口后从这里删掉。
const MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT = new Set(['src/lib/hooks/chat/useChatTabController.ts', 'src/lib/hooks/common/useMobileScope.ts', 'src/lib/hooks/vfs/useVfsBackNavigation.ts', 'src/lib/hooks/updates/useAutoUpdateCheck.ts']);
// 迁移债（已清账，2026-12 components 收口随桥类型/回调槽/hook 下沉删除）：
// logic 层对界面层桥接类型的 type 引用（message-blocks 等五件类型引
// ChatTranscriptBridge、send-button 类型引 ChatConversationBridge）——桥文件搬进
// lib/service|hooks 后 type 引用全部合规，登记随之退役。
// 迁移债（已清账）：service 层对组件层的跨层引用（session-stream-webview-adapter
// 类型引 ChatTranscriptWebViewHandle）——handle 与消费方同层后合规，登记随之退役。
// 迁移债（清掉一项删一项）：manager 层对 service 层的既有跨层引用（2026-12 段三
// 把老 services/ 并进 lib/service 后显形，纯搬迁不改逻辑，债随运行时契约收口清掉）：
// runtime.port 纯类型引 SessionStreamUnitManager（运行时契约把单元管理器暴露给
// 各层）。（session-lifecycle / user-vfs-turn 两条已随 mobile-boundary 片6 前的
// manager→service 搬迁清账——两件整文件搬进 lib/service/chat 与 lib/service/vfs，
// 债随迁退役，从这里删行。）
const MIGRATION_DEBT_MANAGER_SERVICE = new Set(['src/lib/manager/runtime.port.ts']);
/** import 语句里出现 repository/<功能>/impl 的路径（别名与相对路径两种形态；C5 仓储分包后带功能层，子串防误伤 port 等同层目录）。 */
const IMPL_IMPORT_PATH = /(?:@\/lib\/repository\/[a-z-]+\/impl\/|(?:\.\.\/)+repository\/[a-z-]+\/impl\/)/;

// 迁移债登记（清掉一处删一行）：归位文件直引 repository/<功能>/impl 的非 type import
// （文件 → 处数），详见 lib/repository/README.md「守卫」一节。db-file-path 直引
// file-io/impl 的 rn-file-io.repository
// （二次归位把 src/db 三件并进 lib/infra/db，债从 MIGRATION_DEBT_OLD_DIR_IMPL
// 迁来，老目录登记随 db/ 退役删除）。（webview-asset-uri 一条已随 mobile-boundary
// 片6 清账：归位 lib/utils 时把 RnFileIo.toFileUri 内联成两行等价镜像（utils
// 禁引 repository），impl 直引归零，登记删行退役。）（log-sink.mobile 一条已随
// 对象装配改道清账：RnFileIo 直引改经登记表 fileIoRepository 行取值属性现取，impl 直引
// 归零，登记删行退役。）
const MIGRATION_DEBT_MOVED_IMPL: Record<string, number> = {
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
        // （:599 C5：仓储分包后「有牙」路径带功能层——§11/§9.2 有牙行随搬家更新。）
        expect(sources).toContain('src/lib/repository/chat/impl/chat.repository.ts');
        expect(sources).toContain('src/components/vfs/VfsFileManager.tsx');
        expect(sources).toContain('src/components/chrome/AppHeader.tsx');
        expect(sources).toContain('src/components/app/novel-master-context.tsx');
        expect(sources).toContain('src/bootstrap/create-mobile-runtime.ts');
        expect(sources).toContain('src/lib/logic/chat/message-blocks.ts');
        expect(sources).toContain('src/lib/infra/db/connection.ts');
        expect(sources).toContain('src/lib/manager/runtime.port.ts');
        expect(sources).toContain('src/lib/utils/webview-asset-uri.ts');
        // 2026-12 components 收口的新家。
        expect(sources).toContain('src/lib/hooks/agents/useAgentEditorFormState.ts');
        expect(sources).toContain('src/lib/hooks/chat/useChatComposerController.ts');
        expect(sources).toContain('src/lib/hooks/chat/ChatConversationBridge.ts');
        expect(sources).toContain('src/lib/hooks/chat/ComposerInputBridge.ts');
        expect(sources).toContain('src/lib/hooks/chat/enrich-transcript-rows.ts');
        expect(sources).toContain('src/lib/hooks/prompt/prompt-turn-callback.ts');
        expect(sources).toContain('src/lib/hooks/common/header-config.ts');
        expect(sources).toContain('src/lib/model/chat/ChatTranscriptBridge.ts');
        expect(sources).toContain('src/lib/model/chat/ChatTranscriptWebViewHandle.ts');
        // 2026-12 ui/ 收口的新家。
        expect(sources).toContain('src/lib/hooks/preference/usePreferenceSource.ts');
        // search-engine-meta 随搜索引擎功能整体移除（website 接管），lib/logic 扫描面由下方三件继续覆盖。
        expect(sources).toContain('src/lib/logic/webview-host/typed-message-bridge.ts');
        expect(sources).toContain('src/lib/logic/rich-content/prepare-transcript-rich-html.ts');
        expect(sources).toContain('src/lib/logic/webview-host/chat-transcript/anchored-menu-layout.ts');
        expect(sources.some(p => p.startsWith('__tests__/'))).toBe(true);
    });

    // 2026-12 段三收尾：老 screens/ 与 services/ 按功能并进 lib/ 后的新家清单锁定。
    // （2026-12 二次归位：screens/ 出 lib 进 src 顶层，路径同步。）
    it('段三落位：screens 功能目录与 lib/service 新增文件清单', () => {
        // search 域随搜索引擎功能移除（website 接管），website 为新增功能目录。
        expect(readdirSync(join(SRC, 'screens')).sort()).toEqual(['about', 'agents', 'appearance', 'chat', 'cloud-sync', 'files', 'mcp', 'models', 'profile', 'providers', 'skills', 'smart-sort', 'storage', 'usage-stats', 'website']);
        expect(readdirSync(join(SRC, 'screens/chat')).sort()).toEqual(['ChatConfigScreen.tsx', 'ChatTabScreen.tsx', 'PromptEditorScreen.tsx', 'PromptTurnDetailScreen.tsx', 'RealPromptScreen.tsx', 'SessionDetailScreen.tsx', 'SubagentSessionScreen.tsx']);
        expect(readdirSync(join(SRC, 'screens/providers')).sort()).toEqual(['ProviderBodyParamsScreen.tsx', 'ProviderCreateScreen.tsx', 'ProviderDetailScreen.tsx', 'ProviderFetchModelsScreen.tsx', 'ProviderHeadersScreen.tsx', 'ProvidersScreen.tsx']);
        expect(readdirSync(join(SRC, 'screens/usage-stats')).sort()).toEqual(['DetailTab.tsx', 'RequestsTab.tsx', 'StatsFilterBar.tsx', 'SummaryTab.tsx', 'TokenUsageStatsScreen.tsx']);
        // 2026-12 服务层形态收口：chat 域根只有 port/ 与 impl/，落位清单锁 impl/。
        const serviceChatImpl = readdirSync(join(SRC, 'lib/service/chat/impl')).sort();
        for (const file of ['chat-prompt-tokens.service.ts', 'manual-compaction.service.ts', 'message-rollback.service.ts', 'prompt-preview.service.ts', 'session-stream-unit-manager.service.ts', 'session-stream-unit.ts']) {
            expect(serviceChatImpl).toContain(file);
        }
        expect(readdirSync(join(SRC, 'components/usage-stats')).sort()).toEqual(['MetricDetailSheet.tsx', 'PieChart.tsx']);
        // mobile-boundary 片6：lib/common 解散（yield-quantum 等平台工具现住
        // lib/utils，清单见下方 mobile-boundary 规则八），目录本体不得复辟。
        expect(existsSync(join(SRC, 'lib/common'))).toBe(false);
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
        // lib/logic/search 随搜索引擎功能整体移除（website 接管），目录清单断言随之退役。
        expect(readdirSync(join(SRC, 'lib/logic/preference')).sort()).toEqual(['preference-value.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/icon-tile')).sort()).toEqual(['name-tint.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/main-tab-bar')).sort()).toEqual(['main-tab-bar-metrics.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/rich-content')).sort()).toEqual(['decode-literal-html-entities.ts', 'highlight-code.ts', 'prepare-transcript-rich-html.ts', 'rich-content-limits.ts', 'sanitize-rich-html.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host')).sort()).toEqual(['chat-transcript', 'code-editor', 'composer-input', 'host-theme-from-tokens.ts', 'rich-document', 'typed-message-bridge.ts', 'webview-theme-inject.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/chat-transcript')).sort()).toEqual(['anchored-menu-layout.ts', 'scroll.ts', 'uri.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/code-editor')).sort()).toEqual(['uri.ts']);
        // mobile-boundary 片6：html（core Text.escapeHtml 镜像）与 atomic-range-delete
        // 随 lib/common 解散进输入框网页宿主纯函数区。
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/composer-input')).sort()).toEqual(['atomic-range-delete.ts', 'html.ts', 'uri.ts']);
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
        // mobile-boundary 片1 wave-1：app-entry.ts 是装配唯一入口（novel-master-context 只 import 这一个 bootstrap 文件）。
        // mobile-boundary 收尾：reboot-waiter 是界面消费的纯函数模块，搬出 bootstrap
        // （片6 定居 lib/logic/app，见下方 mobile-boundary 规则八）——bootstrap/ 对
        // 界面从此只余 app-entry 一个口。
        // 2026-12 bootstrap 收口：装配只余入口与运行时组装两件（sksp / llm-fetch 平台
        // 机制出 bootstrap 进 lib/utils，mcp 切片归 lib/service/mcp/impl）。
        expect(readdirSync(join(SRC, 'bootstrap')).sort()).toEqual(['app-entry.ts', 'create-mobile-runtime.ts']);
        // 2026-12 ui/ 收口：lib/logic 新增 search / preference / icon-tile / main-tab-bar / rich-content / webview-host 六个功能目录；
        // mobile-boundary 片6 再增 app（reboot-waiter）与 providers（model-key）。
        // service-rules（本次）：新增 smart-sort（§1.1 边界①的 PatternInput / SmartSortHighlight 两端本地拷贝）；
        // agents 的 allocate-agent-display-name（B5 上移核心）、chat 的 composer-at-path / composer-send-scan /
        // message-edit / session-default-title（§3.3 B12/B18/R8/R17 下沉）与 vfs 的 vfs-inclusion-cycle
        // （B-VFS 循环顺序进核心 WorkplaceOpsService）六件随下沉删除，清单同步收缩。
        // 2026-12 收尾：search 随搜索引擎功能整体移除（website 接管），mcp 切片随网络层
        // 并入核心 McpProtocolRepository 删除（7bcf7c3b4），两目录退役、清单同步收缩。
        expect(readdirSync(join(SRC, 'lib/logic')).sort()).toEqual(['agents', 'app', 'chat', 'cloud-sync', 'icon-tile', 'main-tab-bar', 'preference', 'providers', 'rich-content', 'skills', 'smart-sort', 'storage', 'updates', 'usage-stats', 'vfs', 'webview-host']);
        expect(readdirSync(join(SRC, 'lib/logic/agents')).sort()).toEqual(['agent-editor-state.ts', 'agent-mode-tab.ts', 'agent-tool-catalog.ts', 'prompt-macro-input.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/chat')).sort()).toEqual(['chat-agent-meta.ts', 'chat-conversation-update-plan.ts', 'chat-link-nav.ts', 'chat-session-view-cache.ts', 'chat-transcript-scroll-cache.ts', 'chat-transcript-selection-menu.ts', 'chat-transcript-telemetry.ts', 'composer-draft.ts', 'composer-highlight.ts', 'composer-send-state.ts', 'composer-token-insert.ts', 'message-blocks.ts', 'message-paging.ts', 'prepare-stream-tail-html.ts', 'run-finish-calibration-probe.ts', 'run-state-writethrough.ts', 'scope-key-cache.ts', 'send-button.ts', 'session-stream-webview-adapter.ts', 'snapshot-chunk-bounds.ts', 'snapshot-complete-signal.ts', 'stream-apply-buffer.ts', 'stream-token-estimator.ts', 'stream-unit-status.ts', 'stream-wire-queue.ts', 'token-ranges.ts', 'transcript-labels.ts', 'transcript-stream-projection.ts']);
        // service-rules §1.1 边界①：纯展示件两端各持本地拷贝（金样测试防漂移见 §八 T9）。
        expect(readdirSync(join(SRC, 'lib/logic/smart-sort')).sort()).toEqual(['parse-pattern-input.ts', 'split-smart-sort-highlight-segments.ts']);
        // 2026-12 类型归家：chat 域桥层与数据契约类型住 lib/model/chat（19 件，多件少件都红）；
        // stream-run-settled-status 是 run 终态纯数据联合，因构造参数整改守卫按 import 来源目录判
        // options 成员而随类型归家进驻（端口文件与两端实现均改引此处）。
        // token-ranges 是纯函数住 lib/logic/chat（见上方 logic/chat 清单），不属类型契约层。
        expect(readdirSync(join(SRC, 'lib/model/chat')).sort()).toEqual(['ChatTranscriptBridge.ts', 'ChatTranscriptWebViewHandle.ts', 'chat-agent-meta.ts', 'chat-link-nav.ts', 'chat-session-view-cache.ts', 'chat-transcript-scroll-cache.ts', 'chat-transcript-telemetry.ts', 'composer-highlight.ts', 'composer-token-insert.ts', 'message-blocks.ts', 'run-finish-calibration-probe.ts', 'run-state-writethrough.ts', 'scope-key-cache.ts', 'session-row.ts', 'snapshot-complete-signal.ts', 'stream-apply-buffer.ts', 'stream-run-settled-status.ts', 'stream-token-estimator.ts', 'stream-wire-queue.ts']);
        // lib/logic/mcp 随 MCP 网络层并入核心 McpProtocolRepository 删除（7bcf7c3b4），
        // mcp-request-adapter / mcp-status-label 两件退役，目录清单断言随之移除。
        // 2026-12 类型归家：ui-labels 出 logic/provider 进 lib/model/providers（provider 目录退役）。
        expect(readdirSync(join(SRC, 'lib/model/providers')).sort()).toEqual(['model-display-label.ts', 'ui-labels.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/skills')).sort()).toEqual(['skill-name-suggest.ts', 'skill-ui.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/usage-stats')).sort()).toEqual(['format.ts']);
        // service-rules B-VFS：vfs-inclusion-cycle 删除（循环顺序进核心 WorkplaceOpsService.nextInclusionMode/cycleFileInclusion）。
        expect(readdirSync(join(SRC, 'lib/logic/vfs')).sort()).toEqual(['build-front-matter-document-html.ts', 'dir-rule-form.ts', 'file-annotate-gate.ts', 'vfs-direct-children-order.ts', 'vfs-import-copy.ts', 'vfs-row-mapper.ts']);
        expect(readdirSync(join(SRC, 'lib/infra/db')).sort()).toEqual(['connection.ts', 'constants.ts', 'db-file-path.ts']);
        expect(readdirSync(join(SRC, 'lib/infra/aws')).sort()).toEqual(['aws-rn-fetch-handler.ts', 'aws-rn-s3-client.ts', 'aws-rn-stream-collector.ts']);
        expect(readdirSync(join(REPO_ROOT, 'shims')).sort()).toEqual(['aws-xml-parser.js', 'node-fs.js']);
    });

    it('components 分拣落位：runtime 契约、VFS 四件与键盘 hooks 的新家', () => {
        const manager = readdirSync(join(SRC, 'lib/manager')).sort();
        // 2026-12 MCP 域收口：mcp-runtime.port 归 lib/service/mcp/port（域根不放文件）。
        for (const file of ['runtime.port.ts']) {
            expect(manager).toContain(file);
        }
        // mobile-boundary 片1 收尾：useRuntime 退役，lib/hooks/app 目录随 hook 删除清空——
        // 老位置不得复辟（新 hook 有自己的功能目录）。
        expect(existsSync(join(SRC, 'lib/hooks/app'))).toBe(false);
        expect(readdirSync(join(SRC, 'lib/hooks/agents')).sort()).toEqual(['useAgentEditorFormState.ts']);
        // mobile-boundary 片6：lib/common 解散，清单断言退役为解散断言（搬家件新址
        // 见下方 mobile-boundary 规则八；format-relative-time 死码防复辟断言随之被
        // 「目录不存在」覆盖）。
        expect(existsSync(join(SRC, 'lib/common'))).toBe(false);
        // 2026-12 图标归位：lib/icons 整目录退役（entity-icon 死码防复辟由目录不存在
        // 覆盖），图标清单住 lib/utils/icons。
        expect(existsSync(join(SRC, 'lib/icons'))).toBe(false);
        expect(readdirSync(join(SRC, 'lib/utils/icons')).sort()).toEqual(['app-image-paths.ts', 'material-icons.ts']);
        // mobile-boundary 片6：manager 的会话删除 / composer 草稿 / VFS 列表与条目 /
        // 用户 VFS 回合编排整文件搬 service（纯搬迁不改逻辑），另新建 vfs-repository
        // 服务口（hooks 不再直捅仓储盲口），service/vfs 清单更新为新真值。
        // 2026-12 服务组装收口：域出口（index.ts）全部落地，域根整目录锁统一成
        // ['impl','index.ts','port']（§9.2 T-U0：域根锁逐域随出口批次改，W6 摸底全部同形后
        // 一次落全；registry.ts / service-set.port.ts 住 lib/service 根，不属域根）。
        // 收尾收缩：search 域随搜索引擎功能整体移除；skills / smart-sort-rule 收口为
        // src/api/ 核心端口转发行，不再住 lib/service 域——三域退役，余 12 域钉形。
        const SERVICE_DOMAINS = ['agents', 'appearance', 'chat', 'chat-config', 'cloud-sync', 'files', 'projects', 'scope', 'storage', 'updates', 'usage-stats', 'vfs'];
        for (const domain of SERVICE_DOMAINS) {
            expect(readdirSync(join(SRC, 'lib/service', domain)).sort()).toEqual(['impl', 'index.ts', 'port']);
        }
        // 2026-12 规则并入条目后：文件树 / 元信息 / 导入导出 / 用户回合 / 文件历史五件改为核心端口的手机端实现，住 src/api/vfs；
        // vfs 域 impl 只剩列表装配与工作区块两件编排服务。
        expect(readdirSync(join(SRC, 'lib/service/vfs/impl')).sort()).toEqual(['vfs-list.service.ts', 'workplace-block.service.ts']);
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
    // （:913-921 C5：平铺 lib/repository/port 已随分包退役，纯度断言改遍历八个功能目录的
    // <功能>/port——§6/§9.2 T-U1 port 纯度行随搬家更新。）
    it('lib/repository/<功能>/port 八目录只有类型导出，且不产生任何值 import', () => {
        // service-rules（本次）：§3.2 新增 chat（chat 行/仓储行配套）与 maintenance（R10/R11 维护通道）
        // 两个功能目录，按 T-U0 清单纪律增入扫描面。
        // annotate-draft / compaction / compaction-conditions / prompt / prompt-usage / run 六个 port 目录
        // 只剩「核心包服务类型的纯改名别名」，别名清理后整目录删除——这些仓储的依赖声明直接落核心包 port。
        const REPO_PORTS = ['agents', 'appearance-pref', 'chat', 'cloud-sync', 'document-io', 'file-io', 'maintenance', 'ui-pref'];
        for (const feature of REPO_PORTS) {
            const portFiles = collectFiles(join(SRC, 'lib/repository', feature, 'port'));
            // 守卫有牙：每个功能目录的 port 扫描面非空（目录被改名/清空时这里报警，不静默缩水）。
            expect(portFiles.length).toBeGreaterThan(0);
            for (const full of portFiles) {
                const content = readFileSync(full, 'utf8');
                expect(content).not.toMatch(/export\s+(?:const|let|function|class|enum|async)\b/);
                expect(content).not.toMatch(/^import\s+(?!type\b)/m);
            }
        }
    });

    // 使用仓储只经登记表：registry.ts 行工厂引仓储 impl 是设计事实（W0 三项豁免①，
    // spec §9.1 规则十二②同口径——仓储行体 createProjectRepository / UiPrefRepository.create 等
    // 在登记表装配），其余各层与 shell 对 impl 只许 import type（依赖声明落在 port 上）。
    it('各层与 shell 不直接 import lib/repository/<功能>/impl（登记表 registry.ts 豁免；归位文件的既有债见 MIGRATION_DEBT_MOVED_IMPL）', () => {
        // 抽 import 语句再判 type-only：多行 import 与相对路径形式（../../repository/<功能>/impl/）同样不漏。
        const offenders: string[] = [];
        for (const base of [join(SRC, 'screens'), join(SRC, 'components'), join(SRC, 'lib/hooks'), join(SRC, 'lib/service'), join(SRC, 'lib/manager'), join(SRC, 'shell')]) {
            for (const full of collectFiles(base)) {
                if (MIGRATION_DEBT_MOVED_IMPL[toRepoRel(full)] != null) continue;
                if (toRepoRel(full) === 'src/lib/container/index.ts') continue; // W0 豁免①：登记表行体引仓储 impl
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

    /** 值 import 禁式（di 取件口口径）：importing() 的形态 + 排除登记表 registry 模块——
     *  对象装配后 `@/lib/container`（Container.get）是 spec 取件口表拍板的装配枢纽，
     *  lib/manager、lib/repository 的类内取值属性经它现取依赖，不在层方向禁式内；
     *  「下层不向上/横向引业务实现」的原判定对其余 service|hooks 路径原样保留。 */
    function valueImporting(layer: string, top = false): RegExp {
        const alias = top ? `@/${layer}/` : `@/lib/${layer}/`;
        return new RegExp(`from\\s+['"](?:${alias.replaceAll('/', '/')}|(?:\\.\\./)+${layer}/)(?!registry(?:/|['"]))[^'"]*['"]`);
    }

    /** 值 import 违规收集：与 layerOffenders 同面，但剥掉 import type 语句——类型声明不是
     *  运行时依赖（G-C 的 isTypeOnlyImport 与 ui 层 type-only 豁免同口径），manager 经 port
     *  类型声明接口形状（manual-compaction.manager 等）不构成跨层运行时耦合。 */
    function layerValueOffenders(layerDirs: readonly string[], forbidden: RegExp): string[] {
        const offenders: string[] = [];
        for (const dir of layerDirs) {
            const base = dir === 'screens' || dir === 'components' ? join(SRC, dir) : join(SRC, 'lib', dir);
            for (const full of collectFiles(base)) {
                const stripped = readFileSync(full, 'utf8').replace(/(^|\n)import\s+type\b[^'"]*from\s*['"][^'"]+['"]/g, '$1');
                if (forbidden.test(stripped)) offenders.push(toRepoRel(full));
            }
        }
        return offenders;
    }

    it('lib/manager 不 import screens、components、hooks、service 四层（既有跨层引用见 MIGRATION_DEBT_MANAGER_SERVICE）', () => {
        expect(layerOffenders(['manager'], importing('(?:screens|components)', true)).filter((file) => !MIGRATION_DEBT_MANAGER_SERVICE.has(file))).toEqual([]);
        expect(layerValueOffenders(['manager'], valueImporting('(?:hooks|service)')).filter((file) => !MIGRATION_DEBT_MANAGER_SERVICE.has(file))).toEqual([]);
    });

    it('lib/repository 不 import screens、components、hooks、service、manager 五层', () => {
        expect(layerOffenders(['repository'], importing('(?:screens|components)', true))).toEqual([]);
        expect(layerValueOffenders(['repository'], valueImporting('(?:hooks|service|manager)'))).toEqual([]);
    });

    // 守卫有牙：扫描范围必须真的盖住界面层与 lib/ 各层，目录再挪动也不会静默缩水。
    it('守卫有牙（扫描范围覆盖界面层与 lib/ 各层）', () => {
        for (const dir of [['screens', SRC], ['components', SRC], ['logic', join(SRC, 'lib')], ['hooks', join(SRC, 'lib')], ['service', join(SRC, 'lib')], ['manager', join(SRC, 'lib')], ['repository', join(SRC, 'lib')], ['utils', join(SRC, 'lib')]] as const) {
            expect(collectFiles(join(dir[1], dir[0])).map(toRepoRel).length).toBeGreaterThan(0);
        }
    });
});

// T-U2 收尾：归位文件对 repository/impl 的迁移债（详见 lib/repository/README.md
// 「守卫」一节）随各自功能重构清掉；段三把 log-sink.mobile 搬进了
// lib/service/storage、二次归位把 src/db 三件搬进了 lib/infra/db，它们的 impl 直引
// 债统一在 MIGRATION_DEBT_MOVED_IMPL 里显式登记（webview-asset-uri 一条已随
// mobile-boundary 片6 utils 归位内联清账，登记删行退役）。实际违规集合必须与
// 登记完全相等——多出直引、或清掉一处没同步删登记，都红。
describe('T-U2: 直引 repository/impl 的迁移债登记', () => {
    it('归位文件（log-sink.mobile / db-file-path）对 impl 的非 type import 与 MIGRATION_DEBT_MOVED_IMPL 完全相等', () => {
        const actual: Record<string, number> = {};
        for (const rel of Object.keys(MIGRATION_DEBT_MOVED_IMPL)) {
            const statements = readFileSync(join(REPO_ROOT, rel), 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            const hits = statements.filter(stmt => IMPL_IMPORT_PATH.test(stmt) && !isTypeOnlyImport(stmt)).length;
            if (hits > 0) actual[rel] = hits;
        }
        expect(actual).toEqual(MIGRATION_DEBT_MOVED_IMPL);
    });
});

// 服务组装守卫（service-composition §9.1 规则十~十三，2026-12 W6 收口启用）：
// 规则十（深引禁）：界面/hooks/logic/model 对 `@/lib/service/<域>/` 的 impl|port 深引一律红
//   （值与 type 都算）——取服务一律经登记表 `Container.get`（registry），引类型经域出口
//   index 或根枢纽 service-set.port；放行面 = 域出口裸引（无更深路径）、根枢纽、registry
//   本体（正则要求 /impl|port/ 段，三放行面天然不命中）。原设置页块的「不直接 import 单域
//   服务文件」断言（DOMAIN_SERVICE_IMPORT）由本条承接并扩面。
// 规则十一（取用形态唯一，决定 5）：① `RuntimeHolder` 字样在 src/e2e 全红（C4 末退役；
//   __tests__ 不在扫描面，历史缘由注释不算复活——§14.1 grep 清零口径排除 __tests__）；
//   ② 界面/hooks 空参 `Container.get()` 红；③ 单向 ⊆ 断言：界面/hooks 的具名
//   `Container.get('<名>')` ⊆ 服务行清单（真源 = service-set.port.ts 的 ServiceRows 41 个
//   服务行键，仓储行 8 个不进界面取用面，W6 维护）+ 白名单仅 messageTranscriptEffects
//   （§16.2-6：仅 useChatTabMessageActions 一处合法，成员锁 setMessageFloorAtMessage）。
//   原设置页块的 REGISTRY_CONSUMERS 封闭清单（C4 末退役，§16.2-17）与「不出现 runtime.
//   成员访问」断言由 ③ 与规则十三承接。
// 规则十二（域间隔离）：① lib/service 跨域引 `<域B>/(impl|port)/` 红（值与 type；根枢纽
//   service-set.port 与 registry 放行）；② lib/service 引 `lib/repository/<功能>/impl/` 红
//   （registry.ts 行体引仓储 impl 是设计事实，W0 豁免①；MIGRATION_DEBT_MOVED_IMPL 登记债
//   豁免，处数由 T-U2 钉住）；③ 同域放行；④ impl|port 内出现 `Container.get(` 调用或
//   import registry 红（registry.ts 豁免；语句级抽取剥注释——文件头「经登记表取件」的
//   历史口径注释不误伤）。
// 规则十三（runtime 封口）：lib/service、lib/repository、lib/hooks + 界面层四目录 + App.tsx
//   出现 `MobileNovelMasterRuntime` 标识符（值或类型）即红，豁免清单 = registry.ts +
//   service-set.port.ts（组装根 bootstrap/ 与 create-mobile-runtime.ts 不在扫描面，裁决 2
//   界面壳零 runtime）；RUNTIME_TOKEN 成员访问断言同面重挂（设置页块退役后由本条承接
//   界面层扩面，§16.2-16 已选定）——剥注释语句级口径，复合词（mcp-runtime.port 这类
//   文件名子串）与 core 的 `def.runtime?.x` 字段访问不算成员访问。
// 每条先对真实 src 全量扫（必须零违规——启用前 W6 全量重扫底数为零：规则十 0、十一①②③
// 0/0/⊆ 满足、十二①②④ 0（②仅登记债 1）、十三 0），「守卫有牙（反例）」再对合成内容
// 造违规引用，确认守卫真的会红。

/** 规则十：service/<域>/impl|port 深引（别名与相对路径两形态；域出口/根枢纽/registry 不命中）。 */
const DEEP_SERVICE_IMPORT = /from\s+['"](?:@\/lib\/service\/|(?:\.\.\/)+(?:lib\/)?service\/)[a-z-]+\/(?:impl|port)(?:\/|['"])/;
/** 规则十一①：RuntimeHolder 字样（src + e2e；__tests__ 不在扫描面）。 */
const RUNTIME_HOLDER_TOKEN = /RuntimeHolder/;
/** 规则十一②：空参取件。 */
const EMPTY_GET = /Container\s*\.\s*get\s*\(\s*\)/;
/** 规则十一③：具名取件抽取（字符串字面量名，g 共享正则配 matchAll 用）。 */
const NAMED_GET = /Container\s*\.\s*get\s*\(\s*['"]([a-zA-Z]+)['"]\s*\)/g;
/** 规则十一③清单（真源 = service-set.port.ts 的 ServiceRows 41 个服务行键；仓储行不进界面取用面）。
 *  service-rules（本次）：sessionLifecycle 行随 B10 删除流合并进 SessionsService.remove 删除（41→40），
 *  chat 服务行随 R8/R9「chat 行」裁决新增（40→41，spec §3.3 界面取用面同步）。 */
const SERVICE_ROW_NAMES = mobileServiceRowNames();
/** 规则十一③清单（真源 = service-set.port.ts 的 ServiceRows 行键，从类型解析，不许回退守卫内字面量名单）。 */
function mobileServiceRowNames(): Set<string> {
    const source = readFileSync(join(SRC, 'lib/service/service-set.port.ts'), 'utf8');
    const block = source.match(/export interface ServiceRows \{[\s\S]*?\n\}/)?.[0];
    expect(block).toBeDefined();
    const names = new Set([...(block ?? '').matchAll(/^\s*readonly\s+([a-zA-Z]+)\s*:/gm)].map(match => match[1]));
    expect(names.size).toBeGreaterThan(0);
    return names;
}
/** 规则十一③白名单条目（§16.2-6）：仅此文件、仅锁内成员合法。 */
const GET_WHITELIST_NAME = 'messageTranscriptEffects';
const GET_WHITELIST_FILE = 'src/lib/hooks/chat/useChatTabMessageActions.ts';
const GET_WHITELIST_MEMBERS = new Set(['setMessageFloorAtMessage']);
/** 规则十一③白名单第二条（service-rules「sessions 行」主代理裁决）：rollbackWithDraft 经 runtime
 *  条目取用——core 把 rollbackWithDraft 挪进 sessionFs 服务（desktop 同款 rt.sessionFs.rollbackWithDraft）
 *  后取用对象随结构改为 sessionFs 条目；取用面仍锁到唯一消费文件与唯一成员，
 *  其余文件对该条目的任意取用仍然红（仓储行不进取用面的口径不变）。 */
const GET_WHITELIST_SESSION_FILE = 'src/lib/hooks/chat/useChatTabMessageActions.ts';
const GET_WHITELIST_SESSION_NAME = 'sessionFs';
const GET_WHITELIST_SESSION_MEMBERS = new Set(['rollbackWithDraft']);
/** 规则十一③放行的核心条目行：state 是当前模型/服务商指针的只读事实源，界面直接经 Container 取（非服务行）。 */
const GET_ALLOWED_ENTRY_NAMES = new Set(['state']);
/** 规则十二④/规则十三成员访问：语句级抽取（剥行/块注释）。 */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}
/** 规则十三：runtime 对象成员访问 / useRuntime token（前面不是点号/标识符/连字符才算：core 的 def.runtime?.x 字段与 mcp-runtime.port 这类文件名不误伤）。 */
const RUNTIME_MEMBER_TOKEN = /(?<![.\w-])runtime\??\.|\}\s*=\s*runtime\s*[,;)\n]|=\s*runtime\s*;|\buseRuntime\b/;
/** 规则十三豁免清单（registry 与根枢纽；bootstrap 组装根不在扫描面）。 */
const RUNTIME_EXEMPT = new Set(['src/lib/container/index.ts', 'src/lib/service/service-set.port.ts']);

/** 规则十/十一扫描面：界面层四目录 + App.tsx + lib/hooks（②③的取用面）。 */
function uiHookSources(): UiSourceFile[] {
    const fulls = [...UI_AREA_DIRS.map(dir => join(SRC, dir)), join(SRC, 'lib/hooks')].flatMap(base => collectFiles(base));
    const appTsx = join(SRC, 'App.tsx');
    if (existsSync(appTsx)) fulls.push(appTsx);
    return fulls.map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}));
}

/** 规则十扫描面：uiHookSources + lib/logic + lib/model。 */
function deepImportSources(): UiSourceFile[] {
    const fulls = [join(SRC, 'lib/logic'), join(SRC, 'lib/model')].flatMap(base => collectFiles(base));
    return [...uiHookSources(), ...fulls.map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}))];
}

/** 规则十三扫描面：规则十面 + lib/service + lib/repository。 */
function runtimeSealedSources(): UiSourceFile[] {
    const fulls = [join(SRC, 'lib/service'), join(SRC, 'lib/repository')].flatMap(base => collectFiles(base));
    return [...deepImportSources(), ...fulls.map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}))];
}

/** 规则十一③判定（内容注入版，真实扫描与反例共用）：返回违规清单 `文件 :: 名字`。 */
function namedGetViolations(files: UiSourceFile[]): string[] {
    const violations: string[] = [];
    for (const {rel, content} of files) {
        for (const match of content.matchAll(NAMED_GET)) {
            const name = match[1];
            if (name === GET_WHITELIST_NAME) {
                if (rel !== GET_WHITELIST_FILE) violations.push(`${rel} :: 白名单条目 ${name} 只许 ${GET_WHITELIST_FILE} 取用`);
                continue;
            }
            if (name === GET_WHITELIST_SESSION_NAME) {
                if (rel !== GET_WHITELIST_SESSION_FILE) violations.push(`${rel} :: 白名单条目 ${name} 只许 ${GET_WHITELIST_SESSION_FILE} 取用`);
                continue;
            }
            if (!SERVICE_ROW_NAMES.has(name) && !GET_ALLOWED_ENTRY_NAMES.has(name)) violations.push(`${rel} :: ${name} 清单外取用需登记`);
        }
    }
    return violations;
}

/** 规则十二：一条 import 说明符命中的域段（<域>/(impl|port) 形态，别名与相对路径两兼容；根枢纽/registry/同文件相对引不命中）。 */
function serviceImportDomain(spec: string): string | null {
    const alias = spec.match(/^@\/lib\/service\/([a-z-]+)\/(?:impl|port)(?:\/|['"])/);
    if (alias != null) return alias[1];
    const rest = spec.replace(/^(?:\.\.\/)+/, '').replace(/^\.\//, '');
    const relative = rest.match(/^([a-z-]+)\/(?:impl|port)(?:\/|['"])/);
    if (relative != null) return relative[1];
    return null;
}

/** 规则十二①判定（内容注入版；rel 须形如 src/lib/service/<域>/…）：返回违规 `rel -> spec`。 */
function crossDomainServiceImportViolations(files: UiSourceFile[]): string[] {
    const violations: string[] = [];
    for (const {rel, content} of files) {
        if (rel === 'src/lib/container/index.ts' || rel === 'src/lib/service/service-set.port.ts') continue;
        const ownDomain = rel.replace(/^src\/lib\/service\//, '').split('/')[0];
        const statements = content.match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
        for (const statement of statements) {
            const spec = statement.match(/from\s*['"]([^'"]+)['"]/)?.[1] ?? '';
            // 根枢纽与登记表放行（§2.1：跨域类型经 service-set.port 取；registry 是登记表本体）。
            if (/(?:^|\/)service-set\.port(?:\.ts)?['"]$/.test(spec) || /(?:^|\/)registry(?:\.ts)?['"]$/.test(spec)) continue;
            const domain = serviceImportDomain(spec);
            if (domain != null && domain !== ownDomain) violations.push(`${rel} -> ${spec}`);
        }
    }
    return violations;
}

/** 规则十二②判定（内容注入版）：返回违规 rel 清单（registry.ts 与 MIGRATION_DEBT_MOVED_IMPL 债豁免）。 */
function repositoryImplImportViolations(files: UiSourceFile[]): string[] {
    return files
        .filter(({rel, content}) => {
            if (rel === 'src/lib/container/index.ts' || MIGRATION_DEBT_MOVED_IMPL[rel] != null) return false;
            const statements = content.match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            return statements.some(statement => IMPL_IMPORT_PATH.test(statement));
        })
        .map(({rel}) => rel);
}

/** 条目行名字集合：从 service-set.port.ts 的 MobileEntryRows 类型真源解析（该文件明文
 *  「服务层静态守卫从本类型解析名字集合，不许回退守卫内字面量名单」——增删条目先改类型，
 *  守卫随动；真源被挪走/改名时下方有牙断言报警，不静默空集）。 */
function mobileEntryRowNames(): Set<string> {
    const source = readFileSync(join(SRC, 'lib/service/service-set.port.ts'), 'utf8');
    const block = source.match(/export type MobileEntryRows[\s\S]*?;/)?.[0];
    expect(block).toBeDefined();
    const names = new Set([...(block ?? '').matchAll(/'([a-zA-Z]+)'/g)].map(match => match[1]));
    expect(names.size).toBeGreaterThan(0);
    return names;
}

/** 核心端口转发行名字集合：从 service-set.port.ts 解析——行在 ServiceRows 里、且声明类型
 *  是一个从 '@/api/…' 导入的类（手机端 src/api/* 直接实现核心包端口的服务行：sessionService /
 *  projectService / vfsService / vfsMetaService / vfsIoService / fileHistoryService /
 *  userVfsTurnService）。手机端单服务收口后 lib/impl 服务调用这些行是既定方向，不算同层依赖。 */
function mobileApiPortRowNames(): Set<string> {
    const source = readFileSync(join(SRC, 'lib/service/service-set.port.ts'), 'utf8');
    const apiTypes = new Set<string>();
    for (const match of source.matchAll(/import\s+type\s*\{([^}]*)\}\s*from\s*'@\/api\/[^']*'/g)) {
        for (const part of match[1].split(',')) {
            const name = part.trim();
            if (name.length > 0) apiTypes.add(name);
        }
    }
    expect(apiTypes.size).toBeGreaterThan(0);
    const block = source.match(/export interface ServiceRows \{[\s\S]*?\n\}/)?.[0] ?? '';
    const names = new Set<string>();
    for (const match of block.matchAll(/^\s*readonly\s+([a-zA-Z]+)\s*:\s*([a-zA-Z]+)\s*;/gm)) {
        if (apiTypes.has(match[2])) names.add(match[1]);
    }
    expect(names.size).toBeGreaterThan(0);
    return names;
}

/** 规则十二④判定（对象装配后的取件名字纪律）：原「impl|port 不取登记表」随取值属性成为
 *  spec 拍板的装配形态退役，原来查的事「impl 不得越纪律拿依赖」由名字纪律承接（spec
 *  守卫节「手机端服务实现里的 Container.get 只许取 Repo、Manager 结尾的行，或条目行」）：
 *  剥注释后抽 Container.get('名字') 字面量，放行集合 = MobileEntryRows 解析的条目行 ∪
 *  Repo/Manager 后缀行 ∪ 核心端口转发行（src/api/* 直接实现核心端口的服务行，按判据从
 *  ServiceRows 类型解析，不写字面名单）（原「行名拍板不改」的 uiPref/appearancePref/logExport
 *  已随同层整改收口改名 uiPrefRepository/appearancePrefRepository/logExportManager，
 *  notifications 进条目名单，legacy 放行集随之清空删除）；取另一个域服务行（chat / storage /
 *  cloudSync 等域服务行）即红——同层依赖整改的禁令原样保留。（skills / smartSortRule 已收口为
 *  @/api/ 端口转发行，按判据归入放行面，不再作域服务行反例。）
 *  registry import 不再单独红。 */
function registryAccessViolations(files: UiSourceFile[]): string[] {
    const entries = mobileEntryRowNames();
    const apiPorts = mobileApiPortRowNames();
    return files
        .filter(({rel}) => /\/(impl|port)\/[^/]+\.ts$/.test(rel))
        .flatMap(({rel, content}) =>
            [...stripComments(content).matchAll(/(?<![A-Za-z0-9_$])Container\s*\.\s*get\s*\(\s*['"]([a-zA-Z]+)['"]/g)]
                .map(match => match[1])
                .filter(name => !(entries.has(name) || apiPorts.has(name) || /(?:Repo|Repository|Manager)$/.test(name)))
                .map(name => `${rel} :: ${name} 服务实现取件越纪律（只许条目行 / 核心端口转发行 / Repo|Manager 行）`),
        );
}

/** 规则十三判定（内容注入版）：MobileNovelMasterRuntime 标识符（值与 type），豁免清单外全红。 */
function runtimeIdentifierViolations(files: UiSourceFile[]): string[] {
    return files.filter(({rel, content}) => !RUNTIME_EXEMPT.has(rel) && /MobileNovelMasterRuntime/.test(content)).map(({rel}) => rel);
}

/** 规则十三判定（内容注入版）：RUNTIME_TOKEN 成员访问（剥注释语句级），豁免清单外全红。 */
function runtimeMemberViolations(files: UiSourceFile[]): string[] {
    return files.filter(({rel, content}) => !RUNTIME_EXEMPT.has(rel) && RUNTIME_MEMBER_TOKEN.test(stripComments(content))).map(({rel}) => rel);
}

describe('服务组装守卫（规则十~十三，service-composition §9.1）', () => {
    it('守卫有牙：规则十~十三的扫描面覆盖界面层、hooks/logic/model 与 lib/service、lib/repository', () => {
        for (const dir of UI_AREA_DIRS) {
            expect(deepImportSources().some(source => source.rel.startsWith(`src/${dir}/`))).toBe(true);
        }
        for (const dir of ['src/lib/hooks', 'src/lib/logic', 'src/lib/model', 'src/lib/service', 'src/lib/repository']) {
            expect(runtimeSealedSources().some(source => source.rel.startsWith(`${dir}/`))).toBe(true);
        }
        expect(runtimeSealedSources().some(source => source.rel === 'src/App.tsx')).toBe(true);
    });

    it('规则十：界面/hooks/logic/model 对域 impl|port 的深引为零（C2-C4 迁移清单清零后启用）', () => {
        expect(deepImportSources().filter(source => DEEP_SERVICE_IMPORT.test(source.content)).map(source => source.rel)).toEqual([]);
    });

    it('规则十一①：src/e2e 不再出现 RuntimeHolder 字样（holder 已退役）', () => {
        const offenders: string[] = [];
        for (const dir of ['src', 'e2e']) {
            const base = join(REPO_ROOT, dir);
            if (!existsSync(base)) continue;
            for (const full of collectFiles(base)) {
                if (RUNTIME_HOLDER_TOKEN.test(readFileSync(full, 'utf8'))) offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    it('规则十一②：界面层与 hooks 空参 Container.get() 为零', () => {
        expect(uiHookSources().filter(source => EMPTY_GET.test(source.content)).map(source => source.rel)).toEqual([]);
    });

    it('规则十一③：界面/hooks 具名取用 ⊆ 服务行清单 + 白名单（文件锁 + 成员锁）', () => {
        expect(namedGetViolations(uiHookSources())).toEqual([]);
        // 白名单成员锁：白名单文件对条目的成员访问 ⊆ 锁内集合（取用方式变了先改锁，不静默扩权）。
        const whitelistContent = readFileSync(join(REPO_ROOT, GET_WHITELIST_FILE), 'utf8');
        const members = [...whitelistContent.matchAll(new RegExp(`Container\\s*\\.\\s*get\\s*\\(\\s*['"]${GET_WHITELIST_NAME}['"]\\s*\\)\\s*\\.([a-zA-Z_$][\\w$]*)`, 'g'))].map(match => match[1]);
        expect(members.length).toBeGreaterThan(0);
        for (const member of members) {
            expect(GET_WHITELIST_MEMBERS.has(member)).toBe(true);
        }
        // 「sessions 行」白名单同款成员锁（rollbackWithDraft 经 runtime 条目）。
        const sessionWhitelistContent = readFileSync(join(REPO_ROOT, GET_WHITELIST_SESSION_FILE), 'utf8');
        const sessionMembers = [...sessionWhitelistContent.matchAll(new RegExp(`Container\\s*\\.\\s*get\\s*\\(\\s*['"]${GET_WHITELIST_SESSION_NAME}['"]\\s*\\)\\s*\\.([a-zA-Z_$][\\w$]*)`, 'g'))].map(match => match[1]);
        expect(sessionMembers.length).toBeGreaterThan(0);
        for (const member of sessionMembers) {
            expect(GET_WHITELIST_SESSION_MEMBERS.has(member)).toBe(true);
        }
    });

    it('规则十二①：lib/service 跨域引域 impl|port 为零（根枢纽与 registry 放行）', () => {
        expect(crossDomainServiceImportViolations(collectFiles(join(SRC, 'lib/service')).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})))).toEqual([]);
    });

    it('规则十二②：lib/service 引仓储 impl 只许 registry.ts（W0 豁免①）与登记债（MIGRATION_DEBT_MOVED_IMPL）', () => {
        expect(repositoryImplImportViolations(collectFiles(join(SRC, 'lib/service')).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})))).toEqual([]);
    });

    it('规则十二④：impl|port 内取件守纪律（条目行 / 核心端口转发行 / Repo|Manager 行之外即红；剥注释）', () => {
        expect(registryAccessViolations(collectFiles(join(SRC, 'lib/service')).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})))).toEqual([]);
    });

    it('规则十三：扫描面零 MobileNovelMasterRuntime 标识符（registry 与根枢纽豁免）', () => {
        expect(runtimeIdentifierViolations(runtimeSealedSources())).toEqual([]);
    });

    it('规则十三：RUNTIME_TOKEN 成员访问同面重挂（设置页块退役后由本条承接界面层扩面；剥注释）', () => {
        expect(runtimeMemberViolations(runtimeSealedSources())).toEqual([]);
    });

    it('守卫有牙（反例）：规则十的深引形态全红，域出口与登记表放行', () => {
        // impl 值引、port 深引（type 也红）、screens 相对形态、无尾斜杠 barrel 全红。
        expect(DEEP_SERVICE_IMPORT.test("import {SessionsService} from '@/lib/service/sessions/impl/sessions.service';\n")).toBe(true);
        expect(DEEP_SERVICE_IMPORT.test("import type {SessionsApi} from '@/lib/service/chat/port/sessions-api.port';\n")).toBe(true);
        expect(DEEP_SERVICE_IMPORT.test("import {MessagesService} from '../../lib/service/chat/impl/messages.service';\n")).toBe(true);
        expect(DEEP_SERVICE_IMPORT.test("import {Container} from '@/lib/service/chat/impl';\n")).toBe(true);
        // 放行面：域出口裸引、根枢纽、registry 本体（无 /impl|port/ 段，天然不命中）。
        expect(DEEP_SERVICE_IMPORT.test("import {Container} from '@/lib/container';\n")).toBe(false);
        expect(DEEP_SERVICE_IMPORT.test("import type {SessionsApi} from '@/lib/service/chat';\n")).toBe(false);
        expect(DEEP_SERVICE_IMPORT.test("import type {DbBackupService} from '../../service-set.port';\n")).toBe(false);
    });

    it('守卫有牙（反例）：规则十一的空参 get、清单外名字、白名单越界与 RuntimeHolder 字样全红，服务行名字绿', () => {
        expect(EMPTY_GET.test("const s = Container.get();\n")).toBe(true);
        expect(EMPTY_GET.test("const s = Container.get('updates');\n")).toBe(false);
        // 服务行名字绿：清单含 updates、chat（service-rules 新服务行），不含仓储行与条目
        // （projectRepository / sessionStreamUnitManager 清单外即红）。
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('updates');\n"}])).toEqual([]);
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('chat');\n"}])).toEqual([]);
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('projectRepository');\n"}])).toEqual(['src/screens/chat/FakeChatScreen.tsx :: projectRepository 清单外取用需登记']);
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('sessionStreamUnitManager');\n"}])).toEqual(['src/screens/chat/FakeChatScreen.tsx :: sessionStreamUnitManager 清单外取用需登记']);
        // 「sessionFs 条目」白名单：白名单文件外的取用红（runtime 条目不进取用面），文件内
        // 取锁内成员绿、取锁外成员红（成员锁在上方规则十一③真实扫描钉）。
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('sessionFs');\n"}])).toEqual(['src/screens/chat/FakeChatScreen.tsx :: 白名单条目 sessionFs 只许 src/lib/hooks/chat/useChatTabMessageActions.ts 取用']);
        // 白名单文件锁：条目在白名单文件外取用红、文件内绿。
        expect(namedGetViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "Container.get('messageTranscriptEffects');\n"}])).toEqual(['src/screens/chat/FakeChatScreen.tsx :: 白名单条目 messageTranscriptEffects 只许 src/lib/hooks/chat/useChatTabMessageActions.ts 取用']);
        expect(namedGetViolations([{rel: GET_WHITELIST_FILE, content: "Container.get('messageTranscriptEffects').setMessageFloorAtMessage();\n"}])).toEqual([]);
        // RuntimeHolder 字样（hook 里 RuntimeHolder.get() 也在此抓）。
        expect(RUNTIME_HOLDER_TOKEN.test("RuntimeHolder.get().conn;\n")).toBe(true);
    });

    it('守卫有牙（反例）：规则十二的跨域互引、仓储 impl 引用与 impl 内取件全红，registry/根枢纽/注释绿', () => {
        // ① 跨域：cloud-sync 域引 storage 域 impl 红；同域放行；根枢纽与 registry 放行。
        expect(crossDomainServiceImportViolations([{rel: 'src/lib/service/cloud-sync/impl/fake.service.ts', content: "import {createDbBackupService} from '@/lib/service/storage/impl/db-backup.service';\n"}])).toEqual(['src/lib/service/cloud-sync/impl/fake.service.ts -> @/lib/service/storage/impl/db-backup.service']);
        expect(crossDomainServiceImportViolations([{rel: 'src/lib/service/cloud-sync/impl/fake.service.ts', content: "import type {DbBackupService} from '../../service-set.port';\nimport {createCloudSyncService} from './cloud-sync.service';\n"}])).toEqual([]);
        expect(crossDomainServiceImportViolations([{rel: 'src/lib/service/cloud-sync/impl/fake.service.ts', content: "import {Container} from '@/lib/container';\n"}])).toEqual([]);
        // ② 服务引仓储 impl：普通域 impl 红；registry.ts 绿（W0 豁免①）；登记债绿。
        expect(repositoryImplImportViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';\n"}])).toEqual(['src/lib/service/chat/impl/fake.service.ts']);
        expect(repositoryImplImportViolations([{rel: 'src/lib/container/index.ts', content: "import {createVfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';\n"}])).toEqual([]);
        // 登记债绿：db-file-path（MIGRATION_DEBT_MOVED_IMPL 在账；log-sink 一条已随
        // 对象装配改道清账删行，同款语句在它身上现在就是红，不再作放行探针）。
        expect(repositoryImplImportViolations([{rel: 'src/lib/infra/db/db-file-path.ts', content: "import {RnFileIo} from '@/lib/repository/file-io/impl/rn-file-io.repository';\n"}])).toEqual([]);
        // ④ impl 内取件纪律：取另一个域服务行红；条目行 / 核心端口转发行 / Repo|Manager 行 /
        // 拍板不改的仓储子件行绿；注释里的历史口径绿；registry import 不再单独红（取值属性经登记表
        // 现取是 spec 拍板装配形态）；registry.ts 本体不在扫面。
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "const s = Container.get('chatMessages');\n"}])).toEqual(['src/lib/service/chat/impl/fake.service.ts :: chatMessages 服务实现取件越纪律（只许条目行 / 核心端口转发行 / Repo|Manager 行）']);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "// 界面经 Container.get('chatMessages') 取件\nconst a = 1;\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import {Container} from '@/lib/container';\n"}])).toEqual([]);
        // 放行面三档各钉一例：条目行（conn，MobileEntryRows 真源解析）、Repo/Manager 后缀行
        // （vfsRepository；原「拍板不改」的 uiPref 已改名 uiPrefRepository，按后缀档放行）、
        // 核心端口转发行（vfsService，ServiceRows 类型来自 @/api/ 解析）；手机端其它域服务行
        // cloudSync 不在其中，仍红。（原红样例 smartSortRule 已收口为 @/api/ 端口转发行，
        // 按判据归入合法放行面，不能再作越纪律反例——换 cloudSync 域服务行继续钉红。）
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get vfs() { return Container.get('vfsService'); }\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get rules() { return Container.get('cloudSync'); }\n"}]).length).toBe(1);
        // 换一种越纪律写法仍然红：换名服务行 chat 同样红。
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get conn() { return Container.get('conn'); }\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get repo() { return Container.get('vfsRepository'); }\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get pref() { return Container.get('uiPrefRepository'); }\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get chatRow() { return Container.get('chat'); }\n"}]).length).toBe(1);
        // CoreServices.get 取核心行不在本规则扫面（spec「带业务的零件」节明文放行）。
        expect(registryAccessViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "private get ops() { return CoreServices.get('workplaceOpsService'); }\n"}])).toEqual([]);
        expect(registryAccessViolations([{rel: 'src/lib/container/index.ts', content: "const rows = {};\n"}])).toEqual([]);
    });

    it('守卫有牙（反例）：规则十三的 runtime 标识符与成员访问全红，豁免清单与复合词绿', () => {
        // 值/类型/界面层 import type 全红（界面壳改造后真实树零命中）。
        expect(runtimeIdentifierViolations([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';\n"}])).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
        expect(runtimeIdentifierViolations([{rel: 'src/lib/service/chat/port/fake.port.ts', content: "type R = MobileNovelMasterRuntime['state'];\n"}])).toEqual(['src/lib/service/chat/port/fake.port.ts']);
        expect(runtimeIdentifierViolations([{rel: 'src/components/app/FakeContext.tsx', content: "const r: MobileNovelMasterRuntime = runtime;\n"}])).toEqual(['src/components/app/FakeContext.tsx']);
        // 豁免清单：registry 与根枢纽绿。
        expect(runtimeIdentifierViolations([{rel: 'src/lib/container/index.ts', content: "type X = MobileNovelMasterRuntime;\n"}, {rel: 'src/lib/service/service-set.port.ts', content: "type Y = MobileNovelMasterRuntime['skills'];\n"}])).toEqual([]);
        // 成员访问：runtime.x 红；def.runtime?.x 与 mcp-runtime.port 文件名子串、注释绿。
        expect(runtimeMemberViolations([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "const s = runtime.sessions;\n"}])).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
        expect(runtimeMemberViolations([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "const s = runtime?.sessions;\n"}])).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
        expect(runtimeMemberViolations([{rel: 'src/lib/logic/chat/FakeLogic.ts', content: "def.runtime?.x;\nimport x from './mcp-runtime.port';\n"}])).toEqual([]);
        expect(runtimeMemberViolations([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "// runtime.sessions 旧口径注释\nconst a = 1;\n"}])).toEqual([]);
    });
});

// G-B（service-rules spec §六）：手机端逻辑层的公共层取用封口——lib/{logic,hooks,service,
// repository,manager} 与 bootstrap 对 `@novel-master/core/common` 的具名 import 限定在留任
// 清单（§1.1：横向工具 ∪ TokenFormat ∪ UpdateCheck ∪ tokenizer 四件 ∪ 取消三件 ∪ 错误/
// 日志/i18n 面），清单外符号即红。允许集从 core `api/common/index.ts` 的 export 行动态生成
// （单一真源：桶瘦身撤符后本守卫自动收紧，保「被收回零件不许再回来」）。界面层不在本面
// （screens/components/ui 由规则一 + CORE_UI_TOOLS 白名单收缩管辖，同一批 import 不受两份
// 清单管辖——spec §六 G-B 第四轮审查收缩）。
// 改道中间态的残留按迁移债先例显式登记（清掉一项删一行；实际违规集合与登记完全相等——
// 多出直引、或清掉一处没同步删登记，都红），不是放行：债账外新增即红。
/** G-B 扫描面：lib 五层 + bootstrap（相对 SRC）。 */
const GB_SCAN_BASES = ['lib/logic', 'lib/hooks', 'lib/service', 'lib/repository', 'lib/manager'];
/** G-B：一条 import 语句是否引自 @novel-master/core/common 顶层桶（锚定引号，子路径不命中）。 */
const GB_COMMON_BARREL_FROM = /from\s*['"]@novel-master\/core\/common['"]/;
/** G-B 桶面钉样（复核补强 2026-12-11）：桶的 export 行全集钉死——原先允许集从桶
 *  export 行动态生成，「桶里加一行业务符号转出」会自动放行；钉样后桶面任何增删改
 *  一行都先红，合法的公开面变更改一行钉样即显式留痕（与 G-A 文件钉样同纪律）。 */
// 2026-12-18 common 归位（common 归位线）：api/common 散文件并入子目录、errors/either→errors/result、
// Outcome 数据类导出落地，桶面按现状重钉（排序后逐行一致）。
const PINNED_COMMON_BARREL_EXPORT_LINES: readonly string[] = [
    "export type { EventSubscription } from \"../model/events/event-subscription.js\";",
    "export type { InFlightRequest } from \"./cancel/in-flight-request.js\";",
    "export type { KkvService } from \"../model/kkv/kkv.js\";",
    "export type { Logger, LogFileEntry, LogLevel, LogRecord } from \"./log/index.js\";",
    "export type { RegistryAccessor, RegistryRow } from \"./registry/registry.port.js\";",
    "export type { SessionKkvPort } from \"../model/session-kkv/session-kkv.js\";",
    "export { AbortError } from \"./errors/abort-error.js\";",
    "export { AbortScopeFactory } from \"./cancel/abort-scope-factory.js\";",
    "export { AppError, AppErrorOps } from \"./errors/app-error.js\";",
    "export { AsyncMutex } from \"./util/concurrency.js\";",
    "export { CHARACTERS_PER_TOKEN_RATIO } from \"./tokenizer/heuristic-token-count.js\";",
    "export { CORE_CATALOGS } from \"./i18n/index.js\";",
    "export { ChangeNotifier } from \"./util/change-notifier.js\";",
    "export { ChunkCount } from \"./tokenizer/chunk-count.js\";",
    "export { Coerce } from \"./util/coerce.js\";",
    "export { Concurrency } from \"./util/concurrency.js\";",
    "export { DateTime } from \"./util/datetime.js\";",
    "export { DebugFetch } from \"./net/debug-fetch.js\";",
    "export { Encoding } from \"./util/encoding.js\";",
    "export { EncodingRegistry, type EncodingHandle } from \"./tokenizer/encoding-registry.js\";",
    "export { ErrorCodes, type ErrorKey } from \"./errors/error-codes.js\";",
    "export { ErrorGuards } from \"./errors/error-guards.js\";",
    "export { ErrorMessage } from \"./i18n/index.js\";",
    "export { Errors } from \"./errors/index.js\";",
    "export { FrontMatter } from \"./util/front-matter.js\";",
    "export { Guards } from \"./util/guards.js\";",
    "export { HeuristicTokenCounter } from \"./tokenizer/heuristic-token-counter.js\";",
    "export { HttpUtil } from \"./net/http-util.js\";",
    "export { IncrementalTokenCounter } from \"./tokenizer/incremental-token-counter.js\";",
    "export { Kkv } from \"../model/kkv/kkv.js\";",
    "export { LazyRegistry } from \"./registry/lazy-registry.js\";",
    "export { LogFactory, LogFilePolicy } from \"./log/index.js\";",
    "export { Number, STORAGE_BYTES } from \"./util/number.js\";",
    "export { OpenAiStyleMessageCount } from \"./tokenizer/open-ai-style-message-count.js\";",
    "export { Outcome, Completed, Failed, Cancelled, Replaced, type Interrupt } from \"./errors/outcome.js\";",
    "export { Path } from \"./util/path.js\";",
    "export { RequestAbort } from \"./cancel/request-abort.js\";",
    "export { Result } from \"./errors/result.js\";",
    "export { SerializationParseText } from \"./serialization/serialization-parse-text.js\";",
    "export { SerializationStringifyText } from \"./serialization/serialization-stringify-text.js\";",
    "export { SimpleEventBus } from \"./events/simple-event-bus.js\";",
    "export { SlidingTokenRate } from \"./tokenizer/sliding-token-rate.js\";",
    "export { SseChunkEmitter, DEFAULT_TICK_MS } from \"./net/sse-chunk-emitter.js\";",
    "export { SseDataLine } from \"./net/sse-data-line.js\";",
    "export { SseDispatch } from \"./net/sse-dispatch.js\";",
    "export { SseLineBuffer } from \"./net/sse-line-buffer.js\";",
    "export { StreamWatchdog, STREAM_IDLE_TIMEOUT_MS } from \"./net/stream-watchdog.js\";",
    "export { TdbcBindings } from \"./tdbc/tdbc-bindings.js\";",
    "export { TdbcOpen, type ParsedTdbcUrl } from \"./tdbc/tdbc-open.js\";",
    "export { Text } from \"./util/text.js\";",
    "export { TokenFormat } from \"./tokenizer/token-format.js\";",
    "export { TokenizerFamilyResolver } from \"./tokenizer/tokenizer-family-resolver.js\";",
    "export { TokenizerTextCount } from \"./tokenizer/tokenizer-text-count.js\";",
    "export { ToolArguments } from \"./net/tool-arguments.js\";",
    "export { UpdateCheck, type FetchFn, type UpdateCheckData } from \"./update-check/update-check.js\";",
    "export { WorkplaceEval } from \"./workplace/workplace-eval.js\";",
    "export { WorkplaceLabels } from \"./workplace/workplace-labels.js\";",
    "export { ZIP_MAX_UNCOMPRESSED_BYTES, ZIP_MAX_ENTRY_COUNT, ZIP_MAX_ENTRY_PATH_LEN, DEFAULT_ZIP_LIMITS, type ZipLimits } from \"./zip/zip-limits.js\";",
    "export { ZipBuild } from \"./zip/zip-build.js\";",
    "export { ZipCentralDir } from \"./zip/zip-central-dir.js\";",
    "export { ZipFilenameDecode } from \"./zip/zip-filename-decode.js\";",
    "export { ZipParse } from \"./zip/zip-parse.js\";",
    "export { assert, AssertionError } from \"./util/assert.js\";",
    "export { createTranslator, type MessageCatalog, type MessageLike } from \"./i18n/index.js\";",
];

/** core api/common 桶真源（monorepo 根相对 apps/mobile）。 */
const CORE_COMMON_BARREL_PATH = join(REPO_ROOT, '..', '..', 'packages', 'core', 'src', 'api', 'common', 'index.ts');
/** G-B 允许集：解析桶的 export 行符号名（value 与 type 同口径——`export type {X}` 与
 *  `export {X, type Y}` 的 Y 都收；`as` 别名取原名）。桶空/搬家时守卫有牙断言先红。 */
function coreCommonAllowedNames(source: string): Set<string> {
    const names = new Set<string>();
    for (const line of source.split('\n')) {
        const clause = line.match(/^export(?:\s+type)?\s*\{([^}]*)\}/);
        if (clause == null) continue;
        for (const spec of clause[1].split(',').map(item => item.trim()).filter(Boolean)) {
            names.add(spec.replace(/^type\s+/, '').split(/\s+as\s+/)[0]);
        }
    }
    return names;
}

/** G-B 判定（内容注入版，真实扫描与反例共用）：返回违规 `文件 :: 符号`（值与 type 具名都校验）。
 *  语句抽取锚定行首（:982 先例）——注释里的「import …」词不能被拼进真语句。 */
function commonImportViolations(files: UiSourceFile[], allowed: ReadonlySet<string>): Array<{file: string; symbol: string}> {
    const violations: Array<{file: string; symbol: string}> = [];
    for (const {rel, content} of files) {
        const statements = content.match(/(^|\n)import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
        for (const statement of statements) {
            if (!GB_COMMON_BARREL_FROM.test(statement)) continue;
            const specs = statement.match(/\{([^}]*)\}/)?.[1].split(',').map(spec => spec.trim()).filter(Boolean) ?? [];
            for (const spec of specs) {
                const name = spec.replace(/^type\s+/, '').split(/\s+as\s+/)[0];
                if (!allowed.has(name)) violations.push({file: rel, symbol: name});
            }
        }
    }
    return violations;
}

// G-B 改道中间态的残留登记（service-rules 并行收口账，清掉一项删一行）。
// 2026-12-11 清偿收口：4 处全部改道完毕——useAgentEditorFormState 两符号
// （§一表 2/5：upsert 删第三参 + assessStoredConfig 窄口）、ChatLinkResolver
// 两文件（R9：chat 服务行补 resolve/isHttpLink 成员后改注入，文案走服务行
// notFoundMessage）——债账清空，守卫升格为「零残留」终态；空表保留作后续
// 迁移中间态的登记位（再犯先登记于此，清掉一项删一行）。
const GB_MIGRATION_DEBT: Record<string, string[]> = {};


    it('桶面钉样：桶 export 行全集与钉样一致（桶加/删/改一行即红，先改钉样再改桶）', () => {
        const lines = readFileSync(CORE_COMMON_BARREL_PATH, 'utf8').split('\n').map(l => l.trim()).filter(l => l.startsWith('export')).sort();
        expect(lines).toEqual([...PINNED_COMMON_BARREL_EXPORT_LINES].sort());
    });
describe('G-B: 逻辑层 core/common 取用封口（service-rules §六）', () => {
    it('守卫有牙：扫描面覆盖 lib 五层与 bootstrap，允许集非空', () => {
        for (const base of GB_SCAN_BASES) {
            expect(collectFiles(join(SRC, base)).length).toBeGreaterThan(0);
        }
        expect(coreCommonAllowedNames(readFileSync(CORE_COMMON_BARREL_PATH, 'utf8')).size).toBeGreaterThan(0);
    });

    it('真实树：core/common 具名 import 全部 ∈ 桶允许集（债账清偿后零残留）', () => {
        const allowed = coreCommonAllowedNames(readFileSync(CORE_COMMON_BARREL_PATH, 'utf8'));
        const files = [...GB_SCAN_BASES.map(dir => join(SRC, dir)), join(SRC, 'bootstrap')].flatMap(base => collectFiles(base).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})));
        const actual = commonImportViolations(files, allowed).map(({file, symbol}) => `${file} :: ${symbol}`).sort();
        const debt = Object.entries(GB_MIGRATION_DEBT).flatMap(([file, symbols]) => symbols.map(symbol => `${file} :: ${symbol}`)).sort();
        // 债账清偿终态：实际违规集合与债账（空表）完全相等且为零——新增任何清单外
        // 取用即红；新的改道中间态必须先登记债账再接线（清掉一项删一行）。
        expect(actual).toEqual(debt);
        expect(actual.length).toBe(0);
    });

    it('守卫有牙（反例）：清单外符号红、留任符号绿、债账外新增红', () => {
        const allowed = coreCommonAllowedNames(readFileSync(CORE_COMMON_BARREL_PATH, 'utf8'));
        const probe = (content: string): UiSourceFile[] => [{rel: 'src/lib/logic/chat/FakeLogic.ts', content}];
        // 反例：被收回零件（ComposerSendPolicy 已不在桶）值引红——本守卫保「不许再回来」。
        expect(commonImportViolations(probe("import {ComposerSendPolicy} from '@novel-master/core/common';\n"), allowed)).toEqual([{file: 'src/lib/logic/chat/FakeLogic.ts', symbol: 'ComposerSendPolicy'}]);
        // type 引同口径：清单外类型符号红。
        expect(commonImportViolations(probe("import type {SkillZipPreview} from '@novel-master/core/common';\n"), allowed)).toEqual([{file: 'src/lib/logic/chat/FakeLogic.ts', symbol: 'SkillZipPreview'}]);
        // 放行面：留任横向工具（Result）、inline type 混合语句、tokenizer 留任件绿。
        expect(commonImportViolations(probe("import {Result, AppError} from '@novel-master/core/common';\n"), allowed)).toEqual([]);
        expect(commonImportViolations(probe("import {Result, type MessageLike} from '@novel-master/core/common';\n"), allowed)).toEqual([]);
        expect(commonImportViolations(probe("import {IncrementalTokenCounter} from '@novel-master/core/common';\n"), allowed)).toEqual([]);
        // 子路径不命中（@novel-master/core/model 等域桶由各自出口管，不在 G-B 面）。
        expect(commonImportViolations(probe("import {ChatLinkRoute} from '@novel-master/core/model/chat';\n"), allowed)).toEqual([]);
        // 零残留断言有牙：新增真实违规（哪怕登记进空债账）→ 残留为零断言红（合成对照）。
        const filesWithExtra = [{rel: 'src/lib/logic/chat/FakeLogic.ts', content: "import {ComposerSendPolicy} from '@novel-master/core/common';\n"}];
        const actualExtra = commonImportViolations(filesWithExtra, allowed).map(({file, symbol}) => `${file} :: ${symbol}`).sort();
        const debt = Object.entries(GB_MIGRATION_DEBT).flatMap(([file, symbols]) => symbols.map(symbol => `${file} :: ${symbol}`)).sort();
        expect(actualExtra).not.toEqual(debt);
        expect(actualExtra.length).toBeGreaterThan(0);
    });
});

// G-C（service-rules spec §六）：两级扫描，与 §3.2 通道定义对齐——
// ① `lib/service/**/impl/**` 禁 `@novel-master/core/service` 的值 import
//    （import type 豁免；port 文件不在扫描面自然豁免；core/common、core/model 不限）——服务
//    impl 不许绕过仓储行直引核心服务实现；
// ② `lib/repository/**/impl/**` 禁 `core/internal` 的值 import，core/service
//    值引**合法**（仓储就是核心包服务的包装层，rules §二）。
// 装配面说明符原来查 `core/factory` 单键，di 登记表后换查 `core/registry`；对象装配方案
// 再把取件口拍板改道（spec 取件口表：`CoreServices.get` 放行「桌面端全部代码、手机端非
// 界面代码」，服务 impl / 仓储 impl 经 CoreServices.get 取核心行是 spec「带业务的零件」节
// 明文允许的形态）——装配面从 impl 禁式中除名，原来查的事由 T-R9 的界面层禁引（装配面
// 不漏进界面层）与规则十二④的取件名字纪律承接（api/factory 目录与 './factory' 出口键已随
// di Step 6 退役，factory 一词随之从禁式中删除）。
/** G-C①：service impl 禁引的 core 说明符（域子路径一并命中）。 */
const GC_SERVICE_BANNED_FROM = /from\s*['"]@novel-master\/core\/service(?:\/[^'"]*)?['"]/;
/** G-C②：repository impl 禁引的 core 说明符（core/service 值引合法，不在禁式内）。 */
const GC_REPOSITORY_BANNED_FROM = /from\s*['"]@novel-master\/core\/internal(?:\/[^'"]*)?['"]/;

/** G-C 判定（内容注入版，真实扫描与反例共用）：`root`（'src/lib/service/' | 'src/lib/repository/'）
 *  之下 impl 文件内命中禁式且非 type-only 的语句即违规（port 不在扫描面；语句抽取锚定行首，
 *  :982 先例——注释里的「import …」词不能被拼进真语句）。 */
function coreLayerImplViolations(files: UiSourceFile[], root: string, banned: RegExp): string[] {
    return files
        .filter(({rel}) => rel.startsWith(root) && /\/impl\/[^/]+\.ts$/.test(rel))
        .filter(({content}) => {
            const statements = content.match(/(^|\n)import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            return statements.some(statement => banned.test(statement) && !isTypeOnlyImport(statement));
        })
        .map(({rel}) => rel);
}

/** G-C 扫描面收集：lib/service 与 lib/repository 全树（扫描根与 impl 过滤在判定内）。 */
function implSources(): UiSourceFile[] {
    return [join(SRC, 'lib/service'), join(SRC, 'lib/repository')].flatMap(base => collectFiles(base).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})));
}

describe('G-C: 服务/仓储 impl 的核心包说明符两级封口（service-rules §六）', () => {
    it('守卫有牙：service 与 repository 的 impl 扫描面非空', () => {
        expect(implSources().filter(({rel}) => rel.startsWith('src/lib/service/') && /\/impl\/[^/]+\.ts$/.test(rel)).length).toBeGreaterThan(0);
        expect(implSources().filter(({rel}) => rel.startsWith('src/lib/repository/') && /\/impl\/[^/]+\.ts$/.test(rel)).length).toBeGreaterThan(0);
    });

    it('真实树：service impl 零 core/service 值引，repository impl 零 core/internal 值引', () => {
        expect(coreLayerImplViolations(implSources(), 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations(implSources(), 'src/lib/repository/', GC_REPOSITORY_BANNED_FROM)).toEqual([]);
    });

    it('守卫有牙（反例）：service impl 值引红（type 豁免），repository impl 同款 core/service 值引绿（红绿对照）', () => {
        const serviceProbe = [{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import {annotateDraftService} from '@novel-master/core/service/chat';\n"}];
        // ① service impl：core/service 值引红、import type 豁免绿、core/common|model 不限绿；
        //    装配面 core/registry 值引绿（对象装配取件口：spec 取件口表放行手机端非界面代码
        //    经 CoreServices.get 取核心行，禁引已从 impl 除名——界面层禁引由 T-R9 承接）。
        expect(coreLayerImplViolations(serviceProbe, 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual(['src/lib/service/chat/impl/fake.service.ts']);
        expect(coreLayerImplViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import {CoreServices} from '@novel-master/core/registry';\n"}], 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import type {AgentTurnService} from '@novel-master/core/service/agent';\n"}], 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "import {TokenFormat} from '@novel-master/core/common';\nimport type {ChatDefinition} from '@novel-master/core/model/chat';\n"}], 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        // port 文件不在扫描面（impl 过滤），同款语句绿；注释里的「import …」词不误伤。
        expect(coreLayerImplViolations([{rel: 'src/lib/service/chat/port/fake.port.ts', content: "import {annotateDraftService} from '@novel-master/core/service/chat';\n"}], 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations([{rel: 'src/lib/service/chat/impl/fake.service.ts', content: "/** 不再直引 core 单例值：import 核心包的有状态单例是历史口径注释。\n */\nimport type {AnnotateDraftService} from '@novel-master/core/service/chat';\n"}], 'src/lib/service/', GC_SERVICE_BANNED_FROM)).toEqual([]);
        // ② repository impl：core/service 值引绿（包装层合法通道的对照断言——同一说明符在
        //    service impl 是上面第一行红）、core/internal 值引红；装配面 core/registry 值引绿
        //    （取件口放行，同①）。
        expect(coreLayerImplViolations([{rel: 'src/lib/repository/chat/impl/fake.repository.ts', content: "import {annotateDraftService} from '@novel-master/core/service/chat';\n"}], 'src/lib/repository/', GC_REPOSITORY_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations([{rel: 'src/lib/repository/chat/impl/fake.repository.ts', content: "import {CoreServices} from '@novel-master/core/registry';\n"}], 'src/lib/repository/', GC_REPOSITORY_BANNED_FROM)).toEqual([]);
        expect(coreLayerImplViolations([{rel: 'src/lib/repository/chat/impl/fake.repository.ts', content: "import {kkvStore} from '@novel-master/core/internal/infra/kkv';\n"}], 'src/lib/repository/', GC_REPOSITORY_BANNED_FROM)).toEqual(['src/lib/repository/chat/impl/fake.repository.ts']);
        expect(coreLayerImplViolations([{rel: 'src/lib/repository/chat/impl/fake.repository.ts', content: "import type {AgentRegistryService} from '@novel-master/core/service/agent';\nimport {CoreServices} from '@novel-master/core/registry';\nimport {kkvStore} from '@novel-master/core/internal/infra/kkv';\n"}], 'src/lib/repository/', GC_REPOSITORY_BANNED_FROM)).toEqual(['src/lib/repository/chat/impl/fake.repository.ts']);
    });
});

// T-R9（di 方案 → 对象装配方案两步改道）：不引 @novel-master/core/registry 的面。
// 原来查什么：装配面（原 core/factory → di 后 core/registry）不许从装配文件之外值引，
// 手机端放行面只有装配件（bootstrap 两件不进扫描面）与 registry.ts。
// 现在查什么：对象装配把取件口拍板改道（spec 取件口表：`CoreServices.get` 放行
// 「桌面端全部代码、手机端非界面代码」；手机端三层类 lib/service、lib/manager、
// lib/repository 的类内取值属性经 CoreServices.get 取核心行是 spec 明文装配形态）——
// 三层 lib 与 registry.ts 本体（行表取件是设计事实）从禁面除名；禁面对其余 lib
//（hooks / logic / utils / model / infra——取件走手机端 Container）与界面层
//（screens / components / ui / shell + App.tsx）原样保留：零 registry 值 import
//（import type 豁免，与 G-C 同口径；界面层值符号另有 CORE_UI_TOOLS 白名单双层把守）。
// 原来查的事「装配面不漏进消费层」原样保留，只是放行面随取件口拍板扩到三层 lib。
/** T-R9 放行面：手机端三层类与登记表本体（取件口拍板的 CoreServices 消费层；其余 lib 与界面层仍禁）。 */
const TR9_REGISTRY_ALLOWED_PREFIXES = ['src/lib/container/', 'src/lib/service/', 'src/lib/manager/', 'src/lib/repository/'];
/** T-R9 显式豁免：平台密钥加密零件装配口（核心里取 SecretCipherStartup，手机端只有这一处平台装配）。 */
const TR9_REGISTRY_EXEMPT_FILES = new Set(['src/lib/utils/mobile-secret-cipher.ts']);
/** T-R9：一条 import 语句是否引自 @novel-master/core/registry（锚定引号）。 */
const TR9_REGISTRY_FROM = /from\s*['"]@novel-master\/core\/registry(?:\/[^'"]*)?['"]/;

/** T-R9 判定（内容注入版，真实扫描与反例共用）：放行面前缀之外命中 registry 值 import 即违规。 */
function registryOutsideAssemblyViolations(files: UiSourceFile[]): string[] {
    return files
        .filter(({rel}) => !TR9_REGISTRY_ALLOWED_PREFIXES.some(prefix => rel.startsWith(prefix)))
        .filter(({rel}) => !TR9_REGISTRY_EXEMPT_FILES.has(rel))
        .filter(({content}) => {
            const statements = content.match(/(^|\n)import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            return statements.some(statement => TR9_REGISTRY_FROM.test(statement) && !isTypeOnlyImport(statement));
        })
        .map(({rel}) => rel);
}

describe('T-R9: @novel-master/core/registry 放行面只有装配面与三层类（对象装配取件口）', () => {
    it('真实树：界面层与三层 lib 之外的 lib（hooks/logic/utils/model/infra）零 registry 值引', () => {
        // 扫描面 = src/lib 全树（utils / model / infra / hooks / logic / service / manager /
        // repository 都在内）+ 界面层四目录 + App.tsx；bootstrap 是装配目录不进面
        // （create-mobile-runtime / app-entry 两个装配件住 bootstrap）。
        const libFiles = collectFiles(join(SRC, 'lib')).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}));
        const uiFiles = uiSources();
        // 守卫有牙：扫描面非空（目录被改名/清空时这里报警，不静默空扫）。
        expect(libFiles.length).toBeGreaterThan(0);
        expect(uiFiles.length).toBeGreaterThan(0);
        expect(libFiles.some(({rel}) => rel === 'src/lib/container/index.ts')).toBe(true);
        expect(registryOutsideAssemblyViolations([...libFiles, ...uiFiles])).toEqual([]);
    });

    it('守卫有牙（反例）：hooks 与界面层引 registry 值红；三层类与 registry.ts 本体绿、type 引绿', () => {
        const probe = (rel: string, content: string): string[] => registryOutsideAssemblyViolations([{rel, content}]);
        // 放行面（取件口三层）：service impl / manager / repository 的 CoreServices.get
        // 值引绿——换一种越纪律写法仍然被别处抓到：hooks / 界面层同款值引红（本条），
        // impl 内越纪律的取件名字由规则十二④抓（CoreServices 取核心行放行、取件走
        // Container 的名字纪律同条承接）。
        expect(probe('src/lib/service/chat/impl/fake.service.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual([]);
        expect(probe('src/lib/manager/fake.manager.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual([]);
        expect(probe('src/lib/repository/chat/impl/fake.repository.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual([]);
        expect(probe('src/screens/chat/FakeChatScreen.tsx', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual(['src/screens/chat/FakeChatScreen.tsx']);
        expect(probe('src/lib/hooks/chat/FakeHook.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
        expect(probe('src/lib/logic/chat/FakeLogic.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual(['src/lib/logic/chat/FakeLogic.ts']);
        // registry.ts 本体（行表五行直取核心行表是设计事实）；type-only 引豁免。
        expect(probe('src/lib/container/index.ts', "import {CoreServices} from '@novel-master/core/registry';\n")).toEqual([]);
        expect(probe('src/lib/hooks/chat/FakeHook.ts', "import type {CoreSet} from '@novel-master/core/registry';\n")).toEqual([]);
    });
});

// mobile-boundary（docs/Iterations/mobile-boundary/plan.md §8）：界面层与核心包的
// 边界守卫。负责人红线：界面层 = screens / components / ui / shell 四目录（根组件
// App.tsx 同口径并入扫描面），调用服务只能经 @/lib/**；核心包只是 lib/service、
// lib/manager、lib/repository 依赖的外部库，带状态的可执行入口（服务对象、服务工厂、
// 仓储、注册表、带状态的类）界面不能引；数据类型、纯函数、常量、Result / AppError
// 这类工具可以直接引。八条规则（一至四为 plan §8 既有，五至八为片6 追加）：
// 一、界面层 @novel-master/core* 的 import：import type / inline type 放行；值符号必须
//     ∈ CORE_UI_TOOLS 封口白名单（清单只增不改，白名单外的服务 / 工厂 / 注册表 /
//     带状态类一律红）；namespace import（import * as）与默认导入不在逐符号白名单
//     机制内，一律红——封口按符号，不按子路径。
// 二、界面层 import bootstrap/ 只允许 @/bootstrap/app-entry（含相对形态），消费方只有
//     components/app/novel-master-context.tsx（装配唯一入口；reboot-waiter 这类被
//     界面消费的纯函数模块住 lib/logic/app，不占 bootstrap 名额）。
// 三、lib/service/runtime-holder.ts 是 lib 层取 runtime 的唯一口（片6 随「lib 取
//     runtime 的基础设施」定性自 manager 搬 service，正则同步），界面不许 import
//     （含 type）。
// 四、界面层不许 import @/lib/repository/repositories 的值（import type 放行），堵住
//     Repositories.get().<域> 这类绕过 Container 注册表的盲口。
// 五、界面层（四目录 + App.tsx）不许 import @/lib/manager、@/lib/repository（值与
//     type、含相对形态都算）——两层是业务/数据层的内部结构，界面调服务只走
//     @/lib/service（片6 规则五）。
// 六、lib/hooks 同规则五，manager / repository 一起禁（值与 type、含相对形态；hooks
//     只许引 service / hooks / logic / utils，片6 规则六）。
// 七、lib/utils（片6 新建的手机侧平台工具层）禁引 @/lib/service、@/lib/manager、
//     @/lib/repository（片6 规则七）。
// 八、src/lib/common 目录解散不复辟；搬家件新址在位（utils 六件、logic 五件、
//     hooks/common 登记，片6 规则八）。
// 九、界面层与 lib/hooks 引 @/lib 只许白名单目录：界面 = 负责人四目录（service /
//     hooks / logic / utils）+ 四个清单外既有层（errors / app-confirm / app-toast /
//     icons，现状用量 41/17/3/1 处，负责人清单未枚举、转正或合并待拍板）；hooks 同
//     清单减 icons。白名单外（manager / repository / infra / common 等）一律红，
//     只减不增（片6 规则九）。
// 每条规则先对真实 src 全量扫（必须零违规），「守卫有牙（反例）」再对合成内容造
// 违规引用，确认守卫真的会红。
/** 界面层扫描目录（相对 SRC）。 */
const UI_AREA_DIRS = ['screens', 'components', 'ui', 'shell'];
/**
 * CORE_UI_TOOLS 值符号封口白名单（plan §8 规则一；只增不改）。
 * 2026-12-08 归位（layer-exports §4-08/24-31/85）：四零件按名转出改为零件服务单例
 * （SmartSortParts / SearchParts / ChatParts / VfsParts），旧零件名随出口撤出从本清单删除。
 *
 * plan §8 清单 45 符号 + 三个界面现状在用、经亲读 core 定义确认无状态的符号：
 * STORAGE_BYTES（common/number.ts:85 纯常量）、AGENT_LIST_LABELS 与
 * AgentDefinitionWire（domain/component/agent/stored-config-validity/ 的 labels.ts:41
 * 常量与 assess-agent-definition-wire.ts:23 无状态对象字面量——原 namespace import
 * 拆具名后入清单）。
 *
 * 与四零件单例同类补登：ChatPresentationService / PromptService / WorkplaceOpsService
 * ——各自域 impl 的 as const 对象字面量（chat/impl/presentation.service.ts、
 * prompt/impl/prompt.service.ts、workplace/impl/workplace-ops.service.ts），方法体全是
 * 零件逐字转调、无字段无状态，亲读定义确认。agentStoredConfigService 是类实例服务
 * 单例（DefaultAgentStoredConfigService），按头部红线（服务对象界面不能引）不入清单，
 * 其界面引用是真违规，修复方向（走 lib 层中转或拆用零件符号）待负责人裁定。
 *
 * service-rules 删条记录（§3.3「符号不再被界面值引后的删条按先例注释记录」，2026-12 实查
 * 界面层 core 值引 0 命中后逐条删，18 条，56→39）：被收回零件符号 §一表 2/3/4/5/10/21/23/
 * 24/25/26——AgentDefinitionWire、BuiltinToolProbe、DefaultAgentDefinition、
 * STORED_CONFIG_LABELS、StoredConfigLabels、AGENT_LIST_LABELS、ChatLinkResolver、
 * NewSkillDoc、SmartSortPatternScanner、SmartSortHighlight、PatternInput、EntryNameValidator；
 * 服务条目（§3.3 界面改道完成）——SmartSortParts、SearchParts、ChatParts、VfsParts、
 * WorkplaceOpsService。ChatPresentationService 暂留：others② 的 ToolCallCard.tsx:7 假引用
 * （引 lib/logic/chat/message-blocks 已删 re-export 名）清零后再删；PromptService 暂留：
 * PromptToolGroupCard.tsx:52 尚在值引（chat 行 formatToolUsePreviewJson 成员未接线）。
 *
 * 2026-12-25 补登 17 条（技能 / 网站 / 智能体编辑器重写后界面重新值引，逐个亲读定义确认无状态）：
 * 常量——MCP_ID_PATTERN、WEBSITE_ID_PATTERN、WEBSITE_PRESET_SITES、GENERAL_AGENT_ID；
 * as const 对象——ErrorMessage、SerializationParseText、SkillDoc、SkillFrontMatterParser、AgentDefault、
 * AgentDefinitionWire、STORED_CONFIG_LABELS、StoredConfigLabels、AGENT_LIST_LABELS；
 * 实体类（与 McpServer / SmartSortRule 同类）——Skill、WebsiteSite、Agent；运行时原语——assert。
 */
const CORE_UI_TOOLS = new Set(['Result', 'AppError', 'AppErrorOps', 'WorkplaceEval', 'Path', 'Number', 'DateTime', 'TokenFormat', 'Text', 'FrontMatter', 'VfsRoots', 'RequestAbort', 'ABORT_KEY', 'DEFAULT_HIDE_START_DEPTH', 'SKILL_ENTRY_FILE', 'DEFAULT_SKILLS_INDEX_PREFIX', 'MCP_DEFAULT_TIMEOUT_MS', 'MCP_MIN_TIMEOUT_MS', 'McpSecretRefs', 'McpServer', 'McpServerRules', 'McpServerConfigOps', 'THINKING_LEVEL_SELECT_OPTIONS', 'TOKEN_COUNTER_MODE_SELECT_OPTIONS', 'ANTHROPIC_SAMPLING_DEFAULTS', 'GEMINI_SAMPLING_DEFAULTS', 'OPENAI_SAMPLING_DEFAULTS', 'ProtocolSamplingDefaults', 'ModelSettings', 'ModelDisplayName', 'SkillName', 'SmartSortRule', 'ChatPresentationService', 'PromptService', 'WorkplaceLabels', 'DEFAULT_WORKPLACE_DIR_RULE', 'AttachmentChip', 'PromptPreviewTurns', 'STORAGE_BYTES', 'ToolSummary', 'MCP_ID_PATTERN', 'WEBSITE_ID_PATTERN', 'WEBSITE_PRESET_SITES', 'GENERAL_AGENT_ID', 'ErrorMessage', 'SerializationParseText', 'SkillDoc', 'SkillFrontMatterParser', 'AgentDefault', 'AgentDefinitionWire', 'STORED_CONFIG_LABELS', 'StoredConfigLabels', 'AGENT_LIST_LABELS', 'Skill', 'WebsiteSite', 'Agent', 'assert']);
// 删条先例（§七「符号不再被界面值引后删条按先例注释记录」）：composerAtPath / composerChips
// 两条目随 §一表 6/7 改道完成删除（2026-12-11，FileReferencePicker / AttachmentDraftChips
// 改经 chat 服务行后 core/common 值引归零，A2 复核 0 命中），符号不可再回白名单。
/** 语句是否 import 自 @novel-master/core 子路径（锚定引号，不误中 @/i18n/core 与其他包）。 */
const CORE_MODULE_FROM = /from\s*['"]@novel-master\/core(?:\/[^'"]*)?['"]/;
/** 语句是否 import 自 bootstrap/（别名与相对路径两种形态）。 */
const BOOTSTRAP_FROM = /from\s*['"](?:@\/bootstrap\/|(?:\.\.\/)+bootstrap\/)([^'"]+)['"]/;
/** 语句是否 import 自 lib/service/runtime-holder（别名与相对路径两种形态）。 */
const RUNTIME_HOLDER_FROM = /from\s*['"](?:@\/lib\/service\/runtime-holder|(?:\.\.\/)+(?:lib\/)?service\/runtime-holder)['"]/;
/** 语句是否 import 自 lib/repository/repositories（别名与相对路径两种形态）。 */
const REPOSITORIES_FROM = /from\s*['"](?:@\/lib\/repository\/repositories|(?:\.\.\/)+(?:lib\/)?repository\/repositories)['"]/;
/** 语句是否 import 自 lib/manager、lib/repository（别名与相对路径两种形态；值与 type 都算，规则五/六）。 */
const MANAGER_REPOSITORY_FROM = /from\s*['"](?:@\/lib\/(?:manager|repository)(?:\/|['"])|(?:\.\.\/)+(?:lib\/)?(?:manager|repository)(?:\/|['"]))/;
/** 语句是否 import 自 lib/service、lib/manager、lib/repository（utils 层禁引，规则七；别名与相对路径两种形态）。 */
const UTILS_BANNED_FROM = /from\s*['"](?:@\/lib\/(?:service|manager|repository)(?:\/|['"])|(?:\.\.\/)+(?:lib\/)?(?:service|manager|repository)(?:\/|['"]))/;
/** 语句 import 的 lib 子目录名（@/lib/<dir>/… 与 (../)+lib/<dir>/… 两种形态都抓，规则九）。 */
const LIB_DIR_FROM = /from\s*['"](?:@\/lib\/([a-z-]+)((?:\/[^'"]*)?)|(?:\.\.\/)+lib\/([a-z-]+)((?:\/[^'"]*)?))['"]/;
/**
 * 规则九的 lib 子目录白名单：界面层 = 负责人四目录（service / hooks / logic / utils）
 * + 四个清单外既有层（errors / app-confirm / app-toast / icons——错误格式化、确认弹窗桥、
 * 零 React toast 桥、图标清单；icons 本体已随 2026-12 图标归位迁 lib/utils/icons，目录
 * 名按历史层放行）+ model（2026-12 类型归家：lib/model/<功能> 是纯类型契约层，界面与
 * hooks 引它是既定落位）；lib/hooks = 同清单减 icons。清单只减不增（infra 不整层放行，
 * 仅 i18n / icons 两个子目录经 offLibDir 特例放行）。
 */
const UI_LIB_DIRS_OK = new Set(['container', 'service', 'hooks', 'logic', 'utils', 'errors', 'app-confirm', 'app-toast', 'icons', 'model']);
const HOOKS_LIB_DIRS_OK = new Set(['container', 'service', 'hooks', 'logic', 'utils', 'errors', 'app-confirm', 'app-toast', 'model']);

/** 规则九：一条 import 语句的 lib 子目录是否在白名单外（在白名单外返回目录名，否则 null）。 */
function offLibDir(statement: string, allow: ReadonlySet<string>): string | null {
    const matched = statement.match(LIB_DIR_FROM);
    const dir = matched?.[1] ?? matched?.[3];
    const sub = matched?.[2] ?? matched?.[4] ?? '';
    if (dir == null) return null;
    if (allow.has(dir)) return null;
    // infra 只放行 i18n / icons 两个子目录（2026-12 文案与图标归位 lib/infra；
    // db / aws 等平台存储仍禁，反例见下方 infra/db）。
    if (dir === 'infra' && /^\/(i18n|icons)(\/|$)/.test(sub)) return null;
    return dir;
}
/** bootstrap 唯一放行入口（相对 bootstrap/ 的子路径）。 */
const BOOTSTRAP_APP_ENTRY = /^app-entry(?:\.ts)?$/;
/** bootstrap 的唯一允许消费方（rel 相对仓库根）。 */
const ONLY_BOOTSTRAP_CONSUMER = 'src/components/app/novel-master-context.tsx';

interface UiSourceFile {
    /** rel 相对仓库根（POSIX 分隔符）。 */
    rel: string;
    content: string;
}

interface BoundaryViolation {
    /** 规则代号：core-value-symbol / core-namespace-import / core-default-import / core-side-effect / bootstrap-entry / bootstrap-consumer / runtime-holder / repositories-value / manager-repository / ui-lib-dir。 */
    rule: string;
    file: string;
    detail: string;
}

/** 收集界面层源文件（四目录 + src/App.tsx）。 */
function uiSources(): UiSourceFile[] {
    const fulls = UI_AREA_DIRS.map(dir => join(SRC, dir)).flatMap(base => collectFiles(base));
    const appTsx = join(SRC, 'App.tsx');
    if (existsSync(appTsx)) fulls.push(appTsx);
    return fulls.map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}));
}

/** 规则一：一条 @novel-master/core 的 import 语句是否合规（违规入 violations）。 */
function auditCoreImport(file: string, statement: string, violations: BoundaryViolation[]): void {
    if (isTypeOnlyImport(statement)) return;
    if (/^import\s*\*\s*as\s/.test(statement)) {
        violations.push({rule: 'core-namespace-import', file, detail: statement.trim()});
        return;
    }
    if (!/^\s*import\s*\{/.test(statement)) {
        // 默认导入（core 包零默认导出）：白名单机制管不到名字，一律红。
        violations.push({rule: 'core-default-import', file, detail: statement.trim()});
        return;
    }
    const specs = statement.match(/\{([^}]*)\}/)?.[1].split(',').map(spec => spec.trim()).filter(Boolean) ?? [];
    for (const spec of specs) {
        if (/^type\s/.test(spec)) continue;
        const name = spec.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+[\w$]+)?$/)?.[1];
        if (name == null) continue;
        if (!CORE_UI_TOOLS.has(name)) violations.push({rule: 'core-value-symbol', file, detail: name});
    }
}

/** 规则二：一条 bootstrap/ 的 import 语句是否合规（违规入 violations）。 */
function auditBootstrapImport(file: string, statement: string, violations: BoundaryViolation[]): void {
    const path = statement.match(BOOTSTRAP_FROM)?.[1] ?? '';
    if (BOOTSTRAP_APP_ENTRY.test(path) && file === ONLY_BOOTSTRAP_CONSUMER) return;
    const rule = BOOTSTRAP_APP_ENTRY.test(path) ? 'bootstrap-consumer' : 'bootstrap-entry';
    violations.push({rule, file, detail: path || statement.trim()});
}

/** mobile-boundary 规则一至五的核心判定（文件内容注入，真实扫描与反例测试共用）。 */
function boundaryViolations(files: UiSourceFile[]): BoundaryViolation[] {
    const violations: BoundaryViolation[] = [];
    for (const {rel, content} of files) {
        const statements = content.match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
        for (const statement of statements) {
            if (CORE_MODULE_FROM.test(statement)) auditCoreImport(rel, statement, violations);
            if (BOOTSTRAP_FROM.test(statement)) auditBootstrapImport(rel, statement, violations);
            if (RUNTIME_HOLDER_FROM.test(statement)) violations.push({rule: 'runtime-holder', file: rel, detail: statement.trim()});
            if (REPOSITORIES_FROM.test(statement) && !isTypeOnlyImport(statement)) violations.push({rule: 'repositories-value', file: rel, detail: statement.trim()});
            if (MANAGER_REPOSITORY_FROM.test(statement)) violations.push({rule: 'manager-repository', file: rel, detail: statement.trim()});
            const offDir = offLibDir(statement, UI_LIB_DIRS_OK);
            if (offDir != null) violations.push({rule: 'ui-lib-dir', file: rel, detail: offDir});
        }
        if (/^\s*import\s*['"]@novel-master\/core/m.test(content)) violations.push({rule: 'core-side-effect', file: rel, detail: 'side-effect import of @novel-master/core'});
    }
    return violations;
}

/** 规则八：src/lib/common 解散断言（exists 注入供反例测试；返回违规清单，真实扫描传 existsSync）。 */
function commonDirViolations(exists: (srcRel: string) => boolean): string[] {
    return exists('lib/common') ? ['src/lib/common'] : [];
}

/** 规则六/七/九：内容注入版（真实扫描与反例测试共用；语句级抽取，多行与相对形式同命中）。 */
function layerImportOffendersFrom(files: UiSourceFile[], isViolation: (statement: string) => boolean): string[] {
    const offenders: string[] = [];
    for (const {rel, content} of files) {
        const statements = content.match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
        if (statements.some(statement => isViolation(statement))) offenders.push(rel);
    }
    return offenders;
}

/** 规则六/七/九：收集某目录下命中等价判定的源文件（rel 相对仓库根）。 */
function layerImportOffenders(baseDir: string, isViolation: (statement: string) => boolean): string[] {
    return layerImportOffendersFrom(collectFiles(baseDir).map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')})), isViolation);
}

describe('界面层 core 边界守卫（mobile-boundary §8）', () => {
    const REAL_UI_SOURCES = uiSources();

    it('守卫有牙：扫描面覆盖界面四目录、App.tsx 与装配唯一消费方', () => {
        for (const dir of UI_AREA_DIRS) {
            expect(REAL_UI_SOURCES.some(source => source.rel.startsWith(`src/${dir}/`))).toBe(true);
        }
        expect(REAL_UI_SOURCES.some(source => source.rel === 'src/App.tsx')).toBe(true);
        expect(REAL_UI_SOURCES.some(source => source.rel === ONLY_BOOTSTRAP_CONSUMER)).toBe(true);
    });

    it('规则一：界面层 @novel-master/core* 的值符号全部在 CORE_UI_TOOLS 白名单内', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule.startsWith('core-'))).toEqual([]);
    });

    it('规则二：界面层 import bootstrap/ 只经 @/bootstrap/app-entry，消费方只有 novel-master-context', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule.startsWith('bootstrap-'))).toEqual([]);
        // 双向精确：真实消费方集合与唯一允许消费方完全相等（少 = 装配口被挪走，多 = 绕过唯一入口）。
        const consumers = REAL_UI_SOURCES.filter(source => (source.content.match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? []).some(statement => BOOTSTRAP_FROM.test(statement))).map(source => source.rel);
        expect(consumers).toEqual([ONLY_BOOTSTRAP_CONSUMER]);
    });

    // 2026-12 bootstrap 收口扩面：规则二从界面层扩大到 bootstrap/ 目录外的全部 src 文件
    // （bootstrap 内部互引豁免）——任何 lib/screens 文件直引装配都算绕过唯一入口。
    it('规则二（全仓扩面）：bootstrap/ 外任何 src 文件 import bootstrap/ 只许 app-entry 且消费方只有 novel-master-context', () => {
        const outside = collectFiles(SRC)
            .filter(full => !toRepoRel(full).startsWith('src/bootstrap/'))
            .map(full => ({rel: toRepoRel(full), content: readFileSync(full, 'utf8')}));
        expect(boundaryViolations(outside).filter(violation => violation.rule.startsWith('bootstrap-'))).toEqual([]);
    });

    it('规则三：界面层不 import lib/service/runtime-holder（含 type）', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule === 'runtime-holder')).toEqual([]);
    });

    it('规则四：界面层不 import lib/repository/repositories 的值（type 放行）', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule === 'repositories-value')).toEqual([]);
    });

    it('规则五：界面层不 import lib/manager、lib/repository（值与 type，含相对形态）', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule === 'manager-repository')).toEqual([]);
    });

    it('规则九：界面层引 @/lib 只许白名单目录（含 model 归家层；infra 仅 i18n/icons 特例）', () => {
        expect(boundaryViolations(REAL_UI_SOURCES).filter(violation => violation.rule === 'ui-lib-dir')).toEqual([]);
    });

    // 规则六/七/九扫的是 hooks 与 utils 两个目录，语句级判定与规则五共用同一形态
    // 正则；扫描面非空由上方「守卫有牙（扫描范围覆盖界面层与 lib/ 各层）」钉住。
    it('规则六：lib/hooks 不 import lib/manager、lib/repository（值与 type，含相对形态）', () => {
        expect(layerImportOffenders(join(SRC, 'lib/hooks'), statement => MANAGER_REPOSITORY_FROM.test(statement))).toEqual([]);
    });

    it('规则七：lib/utils 不 import lib/service、lib/manager、lib/repository', () => {
        expect(layerImportOffenders(join(SRC, 'lib/utils'), statement => UTILS_BANNED_FROM.test(statement))).toEqual([]);
    });

    it('规则九：lib/hooks 引 @/lib 只许白名单目录（含 model 归家层；infra 仅 i18n/icons 特例）', () => {
        expect(layerImportOffenders(join(SRC, 'lib/hooks'), statement => offLibDir(statement, HOOKS_LIB_DIRS_OK) != null)).toEqual([]);
    });

    it('规则八：src/lib/common 解散不复辟，搬家件新址在位（utils 六件 / logic 五件 / hooks common 登记）', () => {
        expect(commonDirViolations(srcRel => existsSync(join(SRC, srcRel)))).toEqual([]);
        expect(readdirSync(join(SRC, 'lib/utils')).sort()).toEqual(['app-log.ts', 'callback-slot.ts', 'i18n', 'icons', 'llm-native-fetch-shim.ts', 'mobile-secret-cipher.ts', 'navigation-container-ref.ts', 'run-timing.ts', 'setup-llm-fetch.ts', 'webview-asset-uri.ts', 'yield-quantum.ts']);
        // logic 五件：html 与 atomic-range-delete 同进 composer-input，model-key 进
        // providers，reboot-waiter 进 app，vfs-row-mapper 进 vfs（vfs 目录另有存量
        // 纯函数，用 toContain 防丢失）。
        expect(readdirSync(join(SRC, 'lib/logic/webview-host/composer-input')).sort()).toEqual(['atomic-range-delete.ts', 'html.ts', 'uri.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/providers')).sort()).toEqual(['model-display-label.ts', 'model-key.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/app')).sort()).toEqual(['reboot-waiter.ts']);
        expect(readdirSync(join(SRC, 'lib/logic/vfs')).sort()).toContain('vfs-row-mapper.ts');
        expect(readdirSync(join(SRC, 'lib/hooks/common')).sort()).toContain('bottom-capsule-occupancy.ts');
    });

    it('守卫有牙（反例）：每种违规造一个合成引用，确认守卫真的会红', () => {
        // 规则一反例：带状态注册表类（AgentEditorForm 曾直接 new 的 ToolRegistry）在白名单外。
        const registryProbe = [{rel: 'src/screens/agents/FakeAgentsScreen.tsx', content: "import {ToolRegistry, BuiltinTools} from '@novel-master/core/factory';\nconst probe = new ToolRegistry();\n"}];
        expect(boundaryViolations(registryProbe)).toContainEqual({rule: 'core-value-symbol', file: 'src/screens/agents/FakeAgentsScreen.tsx', detail: 'ToolRegistry'});
        expect(boundaryViolations(registryProbe)).toContainEqual({rule: 'core-value-symbol', file: 'src/screens/agents/FakeAgentsScreen.tsx', detail: 'BuiltinTools'});
        // 规则一放行面：type import、白名单纯工具、inline type 混合语句的 type 部分。
        expect(boundaryViolations([{rel: 'src/screens/agents/FakeAgentsScreen.tsx', content: "import type {AgentDefinition} from '@novel-master/core/model/agent';\nimport {Result, AppError} from '@novel-master/core/common';\nimport {Path, STORAGE_BYTES} from '@novel-master/core/common';\n"}])).toEqual([]);
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {DEFAULT_HIDE_START_DEPTH, type CompactionConditions} from '@novel-master/core/model/compaction-conditions';\n"}])).toEqual([]);
        // 规则一反例：namespace import 不在逐符号白名单机制内（AgentList 已拆具名）。
        expect(boundaryViolations([{rel: 'src/components/agents/FakeAgentList.tsx', content: "import * as storedConfig from '@novel-master/core/model/chat';\n"}])).toContainEqual(expect.objectContaining({rule: 'core-namespace-import'}));
        // 规则二反例：bootstrap 非 app-entry 路径（核心工厂真源在 create-mobile-runtime）。
        expect(boundaryViolations([{rel: ONLY_BOOTSTRAP_CONSUMER, content: "import {createSessionRunStateService} from '../../bootstrap/create-mobile-runtime';\n"}])).toContainEqual(expect.objectContaining({rule: 'bootstrap-entry', detail: 'create-mobile-runtime'}));
        // 规则二反例：app-entry 也只许唯一消费方。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {startMobileApp} from '@/bootstrap/app-entry';\n"}])).toContainEqual(expect.objectContaining({rule: 'bootstrap-consumer'}));
        // 规则二全仓扩面反例：lib 层文件直引 bootstrap 装配（绕过唯一入口）同样红。
        expect(boundaryViolations([{rel: 'src/lib/manager/runtime.port.ts', content: "import {MobileRuntimeFactory} from '@/bootstrap/create-mobile-runtime';\n"}])).toContainEqual(expect.objectContaining({rule: 'bootstrap-entry', detail: 'create-mobile-runtime'}));
        // 规则三反例：界面直取 holder（holder 现住 lib/service，正则同步后仍拦）。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {RuntimeHolder} from '@/lib/service/runtime-holder';\n"}])).toContainEqual(expect.objectContaining({rule: 'runtime-holder'}));
        // 规则四反例：值 import Repositories 盲口红（规则五对同一语句同撞）。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {Repositories} from '@/lib/repository/repositories';\n"}])).toContainEqual(expect.objectContaining({rule: 'repositories-value'}));
        // 规则五反例：manager 的值引与 type 引都红（agentActivity 这类业务单例界面走
        // Container），相对形态同样命中。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {AgentActivity} from '@/lib/manager/agent-activity';\n"}])).toContainEqual(expect.objectContaining({rule: 'manager-repository'}));
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import type {RuntimePort} from '@/lib/manager/runtime.port';\n"}])).toContainEqual(expect.objectContaining({rule: 'manager-repository'}));
        expect(boundaryViolations([{rel: 'src/components/chat/FakeChatWidget.tsx', content: "import {MobileScope} from '../../lib/manager/mobile-scope';\n"}])).toContainEqual(expect.objectContaining({rule: 'manager-repository'}));
        // 规则四对 repositories 的 type 放行被规则五收紧：repository 的 type 引现在
        // 也由 manager-repository 拦下。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import type {RepositorySet} from '@/lib/repository/repositories';\n"}])).toContainEqual(expect.objectContaining({rule: 'manager-repository'}));
        // 规则九反例：界面引白名单外的 lib 子目录（infra 平台存储 / common 复辟形态）。
        expect(boundaryViolations([{rel: 'src/screens/storage/FakeStorageScreen.tsx', content: "import {MobileDb} from '@/lib/infra/db/connection';\n"}])).toContainEqual({rule: 'ui-lib-dir', file: 'src/screens/storage/FakeStorageScreen.tsx', detail: 'infra'});
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {Html} from '../../lib/common/html';\n"}])).toContainEqual({rule: 'ui-lib-dir', file: 'src/screens/chat/FakeChatScreen.tsx', detail: 'common'});
        // 规则九放行面：白名单内目录（含清单外既有层）不红。
        expect(boundaryViolations([{rel: 'src/screens/chat/FakeChatScreen.tsx', content: "import {formatAppError} from '@/lib/errors/format';\nimport {AppConfirm} from '@/lib/app-confirm';\nimport {AppToast} from '@/lib/app-toast';\nimport {ICON_NAMES} from '@/lib/icons/icons';\n"}])).toEqual([]);
    });

    it('守卫有牙（反例）：规则六/七/八/九对 lib 层与目录存在性的违规同样会红', () => {
        // 规则六反例：hooks 引 manager（别名）与 repository（相对形态）都红。
        const hooksProbe = [{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "import {MobileScope} from '@/lib/manager/mobile-scope.manager';\nimport type {RepositorySet} from '../../lib/repository/port/repository-set';\n"}];
        expect(layerImportOffendersFrom(hooksProbe, statement => MANAGER_REPOSITORY_FROM.test(statement))).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
        // 规则六放行面：hooks 引白名单内层不红。（2026-12 服务组装收口反例化：原样本
        // 「hooks 引 service impl 深引」已随规则十禁掉——hooks 的服务取用走登记表，
        // 服务 impl|port 内也不再可取件（规则十二④），本条只钉 hooks→manager/repository。）
        expect(layerImportOffendersFrom([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "import {Container} from '@/lib/container';\nimport {yieldQuantum} from '@/lib/utils/yield-quantum';\n"}], statement => MANAGER_REPOSITORY_FROM.test(statement))).toEqual([]);
        // 规则七反例：utils 引 service（别名）与 manager（相对形态）都红。
        const utilsProbe = [{rel: 'src/lib/utils/FakeUtils.ts', content: "import {Container} from '@/lib/service/services';\nimport {MobileScope} from '../../lib/manager/mobile-scope.manager';\n"}];
        expect(layerImportOffendersFrom(utilsProbe, statement => UTILS_BANNED_FROM.test(statement))).toEqual(['src/lib/utils/FakeUtils.ts']);
        // 规则八反例：lib/common 目录复辟的场景（exists 注入 true）红。
        expect(commonDirViolations(() => true)).toEqual(['src/lib/common']);
        // 规则九反例：hooks 引白名单外的 icons（hooks 白名单无此层）红。
        expect(layerImportOffendersFrom([{rel: 'src/lib/hooks/chat/FakeHook.ts', content: "import {ICON_NAMES} from '@/lib/icons/icons';\n"}], statement => offLibDir(statement, HOOKS_LIB_DIRS_OK) != null)).toEqual(['src/lib/hooks/chat/FakeHook.ts']);
    });
});
