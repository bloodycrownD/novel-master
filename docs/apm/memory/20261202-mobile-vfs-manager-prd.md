---
name: 20261202-mobile-vfs-manager-prd
date: 2026-12-02
tags: [mobile, vfs, prd]
abstract: mobile-03 VFS 文件管理器重构 PRD 落盘待确认；用户拍板不做 VFS 软删除、标签行「多选/新建/更多」、批量移动并入头部、删除与规则清理同事务、导入导出转圈+toast。
---

# mobile VFS 文件管理器重构 PRD

## user

项目工作区：delete 是否软删除与性能（要求实测）、list 的排序缓存要好好检查、两个超长规则方法名、buildListRows 与 list 应合成给 UI 用的复合列表、三个导入导出服务应合成按参数区分格式的一个接口、导入导出卡顿；UI：更多按钮上移到标签行、文件行统一卡片风格。

## assistant

实测（真机库副本，`tmp/device-db`）：VFS 637 条目，造 5160 文件整棵删约 45 ms（电脑），软删对照 6 ms → 建议不做软删除。list 本身无缓存；排序缓存是 WorkplaceViewCache（进程内，命中前要算全量签名）。导入导出是 async 但重活同步占 JS 线程（事务内 executeSync、base64 解码、inflateSync），且无进行中反馈、导入无互斥。
探索后澄清并拍板：标签行右侧「多选 / 新建 / 更多⋯」；批量移动并入头部；删除与规则清理同事务（一起成败）；进行中反馈为转圈 + 完成后 toast。PRD 写到 `docs/Iterations/mobile-refactor-vfs-manager/prd.md`，用户确认后进入 spec。

## user

走 spec-generate；风格化（nm-rn-style / nm-code-style）同步处理，涉及的文件都迁移并对象化。探索后两个路线问题拍板：IO 合并硬切、CLI 不管只管桌面端与 mobile；文件浏览器 hook 进 `features/files/`。

## assistant

spec 写到 `docs/Iterations/mobile-refactor-vfs-manager/spec.md`，待用户确认。要点：core 加 `WorkplaceService.listDir`（复用缓存评估产物、零新增 SQL）；新 `VfsIoService` 按 format 分支、needs-confirm 前置到解析前、删三个旧 port 与工厂方法；规则方法改名 `deleteRules` / `renameRules`，`VfsService.delete` 加 `ruleScope` 同事务清规则（TDBC 事务不可嵌套，repo 的 `deleteRules` 要拆 tx 形态）；mobile 抽 `ui/list-card/ListCard`、文件浏览器 hook 拆 5 个子 hook 进 `features/files/hooks`、`VfsFileManager` namespace 拆成 `VfsListManager` / `VfsImportCopy`；导入导出先 logger 打点再做时间预算分片与批量快路径。

## user

进行真机 e2e 验证，涉及的功能点测试一遍，看看是否都符合预期。

## assistant

真机（荣耀 EBG-AN00，Metro debug）验过：A1 标签行三按钮、A2 会话标签两个入口、A4 确认框在选文件之后、A11 一次刷新只调一次 `listDir`（稳态约 80 ms）、A13 损坏 ZIP 导入失败提示且目录不动、A14 导出后系统另存为加完成提示、A15 删除目录。查出并修了两处：「更多」菜单里选导入后父菜单不收起（留在确认框与提示底下）；导入分片的时间预算用的是静态成本模型（每文件 0.1 ms），真机每文件 37～100 ms，预算永不触发，一片 200 文件是 7 秒同步事务——改成按上一片实测耗时自适应（首片 8，低于预算一半翻倍、超 50 ms 减半、200 封顶），改后真机单片 66～116 ms，代价是 240 文件总时长约 9 s 变 22 s。读字节段 1.5 MB 的 ZIP 319 ms，F.3 触发但未做。提交 `ce1b7fcc3`（core）与 `d4815a8ab`（mobile）。

事故：在「商人与女奴」工作区根目录导入测试 ZIP，按「整目录替换」语义把 97 个条目删掉了；用前一天拷出的库副本经 core 导出成 ZIP 重新导入恢复，目录规则还在，文件修改时间变成导入时间、项目工作区的版本历史丢了。
