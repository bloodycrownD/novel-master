/**
 * 文件浏览器控制器 hook 的对外类型：宿主句柄、hook 入参、渲染给纯组件的控制器。
 * 类型单收一处（lib/model/vfs），hook 实现文件只放行为（spec D 节目录树）。
 */
import {type SetDirRuleInput} from '@novel-master/core/model/workplace';
import {type MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import {type VfsBatchState} from '@/lib/model/vfs/vfs-batch';
import {type VfsServiceHandle, type WorkplaceHandle} from '@/lib/service/files/port/files.port';

/** 命名弹窗（新建文件 / 新建目录 / 重命名）的状态：由 ui/dialog/TextInputDialog 渲染（VfsFileManager 装配）。 */
export type VfsPromptState = {
    title: string;
    placeholder: string;
    defaultValue: string;
    onSubmit: (value: string) => Promise<void>;
};

/** 确认请求：删除 / 覆盖类操作共用的 ConfirmDialog 数据形状（VfsFileManager 装配）。 */
export type VfsConfirmRequest = {
    readonly title: string;
    readonly message?: string;
    readonly confirmLabel?: string;
    readonly danger?: boolean;
    readonly onConfirm: () => void;
    /** 遮罩 / 返回键 / 取消按钮的落点；不传 = 仅关闭。 */
    readonly onCancel?: () => void;
};

/** 菜单项：key 是动作分派键；subMenu 只支持一层（导入形式选择）。disabled 置灰传输项（导入/导出/规则）。 */
export type MenuItem = {readonly key: string; readonly label: string; readonly disabled?: boolean; readonly subMenu?: MenuModel};

/** 标签行菜单的模型：开关状态由 hook 持有，宿主按钮只调 open / close，不自持 visible。 */
export type MenuModel = {
    readonly visible: boolean;
    readonly items: readonly MenuItem[];
    readonly open: () => void;
    readonly close: () => void;
    readonly onSelect: (key: string) => void;
};

/** 标签行工具栏模型：传输 busy 与「更多」菜单（导入 / 导出 / 目录规则等）；只读场景菜单为 null。 */
export type VfsToolbarModel = {
    readonly busy: boolean;
    readonly moreMenu: MenuModel | null;
};

/** 批量态头部模型：宿主批量头部只读快照，动作经句柄转发回 hook。 */
export type VfsBatchModel = {
    readonly active: boolean;
    readonly count: number;
    /** = count > 0，与 remove 置灰同条件。 */
    readonly canMove: boolean;
    readonly allSelected: boolean;
    readonly move: () => void;
    readonly remove: () => void;
    readonly selectAll: () => void;
    readonly exit: () => void;
};

/** 「移动」入口的请求载荷：勾选集与原位置由浏览器快照，宿主写回调槽后导航到 VfsMoveTarget 页。 */
export type VfsMoveTargetRequest = {
    /** 原位置：勾选所在目录（进目录即退出多选，勾选恒在同一目录）。 */
    readonly originDir: string;
    /** 被移动项路径集合：选择页把它们的自身子树置灰、不可作为目标。 */
    readonly blockedPaths: readonly string[];
};

/** 面包屑的一级：当前目录从根到深的每一段（label 已按缓存替换成展示名）。 */
export type VfsCrumb = {readonly label: string; readonly path: string};

/** WorkspaceVfsBrowser 经 onModelState 通知宿主的状态镜像：ref 不触发渲染，宿主以此驱动重渲染。 */
export type VfsModelStateSnapshot = {
    readonly toolbar: VfsToolbarModel;
    readonly batch: VfsBatchModel;
    /** 当前目录全部可勾选的行 id（行路径）：宿主多选全选的范围（BatchMode 的 allIds）。 */
    readonly rowIds: readonly string[];
    /** 当前目录的面包屑（根目录为空数组）；宿主标题行按它渲染路径。 */
    readonly crumbs: readonly VfsCrumb[];
    /** 跳到某一级目录（面包屑点击）。 */
    readonly goTo: (path: string) => void;
};

/** 进行中的传输任务（导入 / 导出 / 模板同步共用）：null = 空闲，横幅与 toolbar.busy 同源。 */
export type VfsTransferTask = {readonly kind: 'import' | 'export'};

/** 供父组件控制系统返回时逐级退出目录，并在切入工作区时刷新列表。 */
export type VfsFileManagerHandle = {
    canGoUp: () => boolean;
    goUp: () => void;
    reload: () => Promise<void>;
    readonly toolbar: VfsToolbarModel;
    readonly batch: VfsBatchModel;
};

/** hook 的入参：与原 VfsFileManager 组件 props 同形（除 ref）。 */
export type VfsFileManagerParams = {
    /** 浏览边界：单树服务上的一棵子树根（列表导航、面包屑与「上翻到根」的止点）。 */
    rootPath: string;
    /** 单树 VFS 的手机端句柄（统一路径模型唯一服务，全部方法收绝对路径）。 */
    vfs: VfsServiceHandle;
    /**
   * 工作区服务的手机端句柄（纳入状态/目录规则/排序元数据）。可选：非工作区子树（如技能目录）
   * 不传，列表退化为纯 VFS 排序，纳入/目录规则相关菜单自动隐藏。
   */
    workplace?: WorkplaceHandle;
    /** 会话子树才有：session 域写通道（userVfsTurn）与规则快照刷新按它判定。 */
    sessionId?: string;
    onOpenFile: (path: string) => void;
    /** 会话工作区：从项目工作区拉取模板（仅会话子树，项目侧 pull 已拆除）。 */
    pullFromParent?: {
        sessionId: string;
        onPulled?: () => void;
    };
    /** 推送到项目工作区：与 pullFromParent 对称，工具栏并排渲染。 */
    pushToParent?: {
        sessionId: string;
        onPushed?: () => void;
    };
    /** 文件历史屏入口：传入时文件行菜单出现「历史」项，回调收被点文件的绝对路径。 */
    onOpenFileHistory?: (path: string) => void;
    /** 当前目录变化时通知父组件（用于同步系统返回状态）。 */
    onDirectoryChange?: () => void;
    /**
   * 只读模式：隐藏新建/重命名/删除/移动/ZIP 导入导出/批量/规则与
   * 「更多」菜单等全部写操作入口，仅保留目录导航与文件打开。
   */
    readOnly?: boolean;
    /**
   * 路径保护钩子：返回非空字符串 = 拒绝删除/重命名/移动的原因（如技能入口
   * SKILL.md）；返回 null/undefined = 不保护。仅拦截变更操作，不影响浏览。
   */
    isProtectedPath?: (path: string) => string | null;
    /**
   * 顶栏路径显示替换钩子：如技能目录把 `/meta/skills/foo` 前缀隐藏为 `/`。
   * 只改显示，不影响导航与逻辑路径。
   */
    pathLabel?: (path: string) => string;
    /**
   * 批量移动目标选择页（VfsMoveTarget）面包屑根一级的显示名（技能名 / 全部文件 /
   * 工作区）。传入即接通「移动」入口（批量胶囊 / BatchBar 共用）：本 hook 写确认
   * 回调槽并导航到选择页；不传时移动入口不可用。
   */
    moveTargetLabel?: string;
};

/** 渲染给纯组件的状态与动作（props 契约定义在 ui/vfs-file-manager/VfsFileManager）。 */
export type VfsFileManagerController = {
    readonly rows: readonly MappedVfsRow[];
    readonly loading: boolean;
    readonly currentPath: string;
    readonly pathText: string;
    readonly crumbs: readonly VfsCrumb[];
    /** 跳到某一级目录（面包屑点击）。 */
    readonly goTo: (path: string) => void;
    readonly canGoUp: boolean;
    readonly readOnly: boolean;
    readonly hasWorkplace: boolean;
    readonly rootPath: string;
    readonly batch: VfsBatchState;
    /** 标签行工具栏（多选入口 + 新建 / 更多菜单模型）；组件与句柄共享同一对象。 */
    readonly toolbar: VfsToolbarModel;
    /** 进行中的传输任务；null = 空闲（VfsTransferBanner 的数据源）。 */
    readonly transfer: VfsTransferTask | null;
    readonly menuPath: string | null;
    readonly menuRow: MappedVfsRow | undefined;
    /** 文件历史屏入口；缺省 = 宿主未接历史屏，文件行菜单不挂「历史」项。 */
    readonly onOpenFileHistory: ((path: string) => void) | null;
    /** 导入形式子菜单的目标目录；null = 关闭。行菜单 / more 菜单的导入项都以它判显隐。 */
    readonly importSheetTarget: string | null;
    readonly dirRuleOpen: boolean;
    readonly dirRuleInitial: Partial<SetDirRuleInput> | undefined;
    readonly prompt: VfsPromptState | null;
    /** 待确认的确认请求；null = 关闭（ConfirmDialog 的数据源）。 */
    readonly confirm: VfsConfirmRequest | null;
    readonly pull: {readonly busy: boolean; readonly onPress: () => void} | null;
    readonly push: {readonly busy: boolean; readonly onPress: () => void} | null;
    readonly actions: {
        readonly onGoUp: () => void;
        readonly onOpenDir: (path: string) => void;
        readonly onOpenFile: (path: string) => void;
        readonly onRowToggle: (path: string) => void;
        readonly onRowLongPress: (path: string) => void;
        readonly onRowMenuOpen: (path: string) => void;
        readonly onEntityMenuSelect: (action: string) => void;
        /** 导入形式子菜单的展开入口：行菜单的导入项把行路径写进去。 */
        readonly onImportSheetOpen: (target: string) => void;
        readonly onImportFormSelect: (form: string) => void;
        readonly onBatchDelete: () => void;
        readonly onBatchMoveOpen: () => void;
        readonly onDirRuleClose: () => void;
        /** 保存成功返回 true（面板关闭）；失败返回 false（面板保持打开，编辑保留）。 */
        readonly onDirRuleSave: (input: SetDirRuleInput) => Promise<boolean>;
        readonly onPromptCancel: () => void;
        readonly onPromptSubmit: (value: string) => void;
        /** 接受确认请求：先清空请求再执行 onConfirm。 */
        readonly onConfirmAccept: () => void;
        /** 取消确认请求（遮罩 / 返回键同此）：先清空请求再执行 onCancel。 */
        readonly onConfirmCancel: () => void;
        readonly onMenuClose: () => void;
        readonly onImportSheetClose: () => void;
    };
    readonly handle: VfsFileManagerHandle;
};
