/**
 * React Navigation param lists (prototype pageId → route names).
 */
import type {SessionScope} from '@novel-master/core/model/session';
import type {NavigatorScreenParams} from '@react-navigation/native';
import type {ComposerDraftTokenRange} from '@novel-master/core/model/chat';
import type {AgentMode} from '@novel-master/core/model/agent';

export type MainTabParamList = {
    Chat: undefined;
    Profile: undefined;
};

export type RootStackParamList = {
    MainTabs: NavigatorScreenParams<MainTabParamList>;
    AgentsSettings: undefined;
    /** 无 agentId = 新建表单（默认作用域 mode 预填）；有 agentId = 编辑已落盘定义。 */
    AgentEditor: {agentId?: string; mode?: AgentMode} | undefined;
    /**
   * 真实提示词预览屏。scope 走路由参数（可选 + 屏内回落全局 scope）：
   * 只读 `useMobileScope()` 会在「后台通知栈外改 scope」时展示**别的会话**的提示词，
   * 而页面上没有任何会话名提示、用户无从察觉（AM-3）。
   */
    RealPrompt: {projectId?: string; sessionId?: string} | undefined;
    /**
   * 提示词单轮详情页（纯预览态，只读）。轮正文可达数百 KB，**不走路由参数**，
   * 由 prompt-turn-callback 模块级存取传递；params 只带可序列化的短标题与轮 id
   * （标题用于 header 覆盖，轮 id 拼详情页 `FileMarkdownPreview` 的稳定伪 path）。
   */
    PromptTurnDetail: {title?: string; turnId?: string} | undefined;
    Providers: undefined;
    ProviderCreate: undefined;
    ProviderDetail: {providerId?: string} | undefined;
    ModelSampling: {savedModelId?: string} | undefined;
    /** 服务商「请求头」键值列表页（服务商配置页签「请求头」行的落点）。 */
    ProviderHeaders: {providerId: string};
    /** 服务商「自定义参数」键值列表页（服务商配置页签「自定义参数」行的落点）。 */
    ProviderBodyParams: {providerId: string};
    /** 服务商「远程拉取模型」页（详情页「新建 → 远程拉取」的落点，整页即多选态）。 */
    ProviderFetchModels: {providerId: string};

    StorageConfig: undefined;
    CloudSyncProgress: {
        op: 'pull' | 'push';
        forceOverwriteRemote?: boolean;
    };
    ChatConfig: undefined;
    /** 主题种子色取色页。 */
    ThemePicker: undefined;
    CloudSyncConfig: undefined;
    /** 云端存储设置：同步状态卡、云存储配置入口与拉取/推送操作。 */
    CloudSyncStorage: undefined;
    /** 网站站点列表（无参数）。 */
    WebsiteSites: undefined;
    /** 网站站点详情：编号 / 显示名 / 说明 / 请求模板 / 鉴权表单；无参数 = 新建站点（create 模式）。 */
    WebsiteSiteDetail: {siteId: string} | undefined;
    /** MCP 服务器列表（spec mcp-support Step 14，无参数）。 */
    McpServers: undefined;
    /** MCP 服务器详情：连接/认证/工具分组表单；无参数 = 新建服务器（create 模式）。 */
    McpServerDetail: {serverId: string} | undefined;
    GlobalTemplate: undefined;
    /** 智能排序规则列表（spec smart-filename-sort Step 13）。 */
    SmartSortRules: undefined;
    SmartSortRuleEditor: {id?: number} | undefined;
    FileEditor: {
        path: string;
        /**
     * 会话工作区文件才传：划词批注与保存后的状态条刷新按它判定。
     * 缺省时屏内按路径前缀 `/projects/{pid}/sessions/{sid}/workplace`
     * 反解（统一路径模型：路径即身份，不再有 scope 枚举）。
     */
        sessionId?: string;
        // 「session 域保存成功后刷新工作区列表」的回调**不走路由参数**
        // （不可序列化），由 file-editor-saved-callback 模块级存取。同一份文件里
        // PromptEditor 的注释即是这条范式的出处。
    };
    /** 文件历史屏：按绝对路径列版本序列与单文件还原（变更点 38）。 */
    FileHistory: {path: string};
    /** 会话技能面板：当前项目合并视图 + 启停开关（写项目负清单）。 */
    SkillPanel: {projectId: string};
    /** 全屏编辑页：智能体配置的提示词字段与 chat 输入框全屏共用同一套编辑屏。
   *  variant 决定保存语义——`form` 草稿副本编辑、保存才回填（缺省）；
   *  `composer` 无保存概念、退出即回填（那块文本就是输入框内容本身）。
   *  composer 变体带 projectId/sessionId 时启用 @/$ 选择器（缺省静默降级——
   *  tag 胶囊高亮仍生效）。回调不走路由参数（不可序列化），
   *  由 prompt-editor-callback 模块级存取。 */
    PromptEditor: {
        title?: string;
        initialText: string;
        variant?: 'form' | 'composer';
        projectId?: string;
        sessionId?: string;
        /**
     * 进入全屏时随草稿带入的确认胶囊区间（D10 全屏守卫的数据源）：与
     * `initialText` 同一坐标系，作为 Picker 插入守卫的初始确认集合；本次
     * 会话内新插入的胶囊由屏幕自身累积。可序列化（纯 `{start,end}` 数组）。
     */
        tokenRanges?: readonly ComposerDraftTokenRange[];
    };
    /** 设置·技能管理页：全局默认 / 项目分组双 tab。 */
    SkillsSettings: undefined;
    /** 技能详情页：文件浏览 + 新建/删除辅助文件。 */
    SkillDetail: {
        domain: 'global' | 'project';
        name: string;
        projectId?: string;
    };
    /**
   * 技能表单页（风格稿 skill-forms）：新建 / 导入 ZIP / 编辑信息三模式同页。
   * create/import 按来源页签定范围默认值；import 的 zip 载荷经 skill-import-callback
   * 的模块槽传（字节不可序列化）；edit 带 domain/name/projectId 定位目标技能。
   */
    SkillForm: {
        mode: 'create' | 'import' | 'edit';
        /** 来源页签（create/import 决定范围默认值；edit 不带）。 */
        fromTab?: 'global' | 'project';
        defaultProjectId?: string;
        domain?: 'global' | 'project';
        name?: string;
        projectId?: string;
    };
    /**
   * 批量移动的目标目录选择页（文件浏览器的选择形态，风格稿 skill-forms 3A）。
   * 确认回调经 vfs-move-target-callback 的模块槽传（函数不进路由参数）。
   */
    VfsMoveTarget: {
        /** 浏览边界：被移动项所在子树根的绝对路径。 */
        rootPath: string;
        /** 原位置（勾选所在目录）：当前位置就是它时「移到这里」置灰。 */
        originDir: string;
        /** 被移动项路径集合：自身子树置灰、不可进入。 */
        blockedPaths: string[];
        /** 面包屑根一级的显示名（技能名 / 全部文件 / 项目名）。 */
        rootLabel: string;
    };
    /** 会话详情页：承载原 SessionActionsDrawer 五项能力 + agent/model 来源展示。 */
    SessionDetail: SessionScope;
    /** 子代理会话只读浏览页：主会话点击 task 工具卡片跳转到此。文件在共享的父会话工作区，parentSessionId 用于 FileEditor 的 session scope。 */
    SubagentSessionView: {
        projectId: string;
        sessionId: string;
        parentSessionId: string;
    };
    /** 数据统计页：Token 用量与缓存命中率（无参数，筛选在页内进行）。 */
    TokenUsageStats: undefined;
    About: undefined;
};

export type ChatHeaderContext = {
    chatSubview: 'sessions' | 'conversation';
    sessionListPanel: 'sessions' | 'projects';
    /** 会话列表态顶栏标题：当前项目名称 */
    projectName?: string;
    sessionTitle?: string;
    onBackFromConversation?: () => void;
    onOpenDrawer?: () => void;
};

declare global {
    namespace ReactNavigation {
        interface RootParamList extends RootStackParamList {}
    }
}
