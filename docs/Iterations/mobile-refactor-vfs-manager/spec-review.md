# spec 审查记录（mobile-refactor-vfs-manager）

停止条件（用户拍板）：无 P0 即 execute-ready，P1 修不完就写进 spec 风险节。

## 第 1 轮（2026-12-02）—— No-Go

三个审查者（全局 judge / core 模块 / mobile 模块）取并集后的 P0 与 P1，均已修入 spec（第 2 轮请逐项核对「已修复 / 仍开放 / 新引入」）：

### 全局
- P0-1 IO 硬切后桌面端批量协议（plan / apply / writer / planBatchExport）无归宿，`vfs-batch.service.ts`、`ingestBatch`、`fileExport` 缺席
- P0-2 三处非标签宿主（会话工作区、技能详情页、全库模板页）没有动作位，A16 必挂
- P0-3 PRD A17 / 包含范围写 CLI，与 spec「CLI 不处理」矛盾
- P1-1 hook 与类型进 `features/files` 造成 lib→features、ui→features、跨功能 import
- P1-2 `FileReferencePicker` 进 `features/files` 后被 chat 消费
- P1-3 桌面端 `remove` 会话分支的规则清理会被整段删掉
- P1-4 PRD 四项上轮遗留只落地一项
- P2-1 Step 10 / 11 批量头部归属重叠
- P2-2 纳入切换后的行刷新路径未写
- P2-3 i18n「新建菜单两项」误导
- P2-4 mobile 两处「检查 Result、失败提示」无 Step / T

### core 模块
- P0-1 同全局 P0-1
- P0-2 「Step 1–5 互相独立」不成立
- P0-3 `VfsImportRequest` 没有 scope
- P1-1 对 `deleteRules` 现状的描述错误（实际无事务；自开事务的是 rename）
- P1-2 zip / 角色卡「目标非空才确认」与现行无条件确认冲突
- P1-3 同全局 P1-3
- P1-4 漏 `NewSkillModal.tsx` 消费点
- P1-5 导出面不完整（`public/workplace.ts`、batch 类型去留、allowlist 快照只收运行时值）
- P1-6 `listDir` 边界未定义
- P2-1 `createIo` 的 options（三组 testHook）未定义
- P2-2 needs-confirm 与体积闸门先后；T-C9 措辞
- P2-3 组合语义（首调即确认、ruleScope 不一致）
- P2-4 删除早退分支跳过规则清理
- P2-5 T-C2 措辞
- P2-6 `dirMtimeByPath` 可选

### mobile 模块
- P0-1 同全局 P0-2
- P0-2 同全局 P1-1（扩展到 ui→features、lib→features、老 screens）
- P0-3 Step 7 / 12 / 风险节对 IO 门面收敛时机互相矛盾
- P1-1 迁入 ui/ 的组件仍依赖 ModalShell / PickerListModal / AppModal
- P1-2 迁移清单漏消费点（rn-file-io、document-io、useBatchSelection、useDismissOverlaysOnBlur）
- P1-3 通道契约缺 batch 控制器上达路径与 `enter()`，`batchActive` 语义
- P1-4 批量头部在组件内还是 ChatSubrow
- P1-5 「VfsEntryRepository」命名歧义、userVfsTurn 分支落点
- P2：BottomSheetMenu 消费数、VfsRepository 函数数、三个图标目标文件、互斥面（行菜单、模板同步）、确认顺序翻转、MenuModel 无 icon 与二级菜单、只读场景多选、Step 10 依赖 9、transfer 进行中的导航、物理树 label、幽灵文件规则

## 第 2 轮（2026-12-02）—— 全局 Go / core ready / mobile not-ready（P0 × 2）

- mobile P0-1 Step 6「不碰 vfs-io.repository.ts」与同步迁入 io 文件矛盾 → 改为「本步只同步 import 与 MIME 调用，不改三门面签名」
- mobile P0-2「转圈 + toast」——**驳回**：这是我给审查者的约束写错了，PRD（用户已确认）R6/A12/A14 写的是「横幅 + toast」，以 PRD 为准
- P1：ruleScope 穿透链漏 scoped-vfs / internal port / vfs-entry-ops；vfs.port.ts re-export；技能详情页（无 workplace 的 meta 域 VFS）排序口径；app-toast 7 个消费点；DirectoryRuleSheet 第二消费方；ToastHost 豁免条目——均修
- P2：allowlist 快照措辞、BottomSheetMenu 计数、互斥测试锚、T-M7 静态断言改渲染断言、MenuModel 开关状态与 canMove、互斥落点、VfsImportCopy 文件、handleRef 机制保留 + 状态镜像、isDirectChild 保留——均修

## 第 3 轮（2026-12-02）—— 全局 Go / core ready / mobile not-ready（P0 × 3，均为文档自洽问题）

- mobile P0：变更点清单「删」段仍列 vfs-direct-children-order（四节写的是保留）→ 从删段移除
- mobile P0：VfsRepository 保留名单与「13 个转发」错位 → 按代码事实重列（留 deleteEntry / createFile / createDirectory / refreshRuleSnapshot）
- mobile P0：VfsIoRepository 二函数装不下技能包预检 pickBytes → 增 pickImportBytes，assertFileName 并进 document-io
- P1：依赖图补 7→8、7→11、2→7；DirectoryRuleSheet 实际单一消费方 → 回 ui/vfs-file-manager
- P2：allowlist 快照措辞、T-C7 改可观察断言、旧 option 类型去留、ctx 指针、切片保留 200 上限、desktop renameRules 检查 Result、T-M1 老 theme 口径、useVfsFileManager 9 个消费点、rn-file-io 清单、remapPathUnderDir 删除——均修

## 第 4 轮（2026-12-02）—— 全局 Go / core ready / mobile ready（P0 × 0）

按「无 P0 即停」收敛为 execute-ready。遗留 P1 × 3 已修：A4 确认时序在 mobile 的编排落点与 T-M13；deleteRules 的 scopeKey 须取自 ruleScope（session 域两套 key）；T-M1 老 theme 断言生效时点。P2 × 11 全部修入。
