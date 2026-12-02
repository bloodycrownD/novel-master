# CR Fix Spec: mobile-03 VFS 文件管理器重构

## 元信息
- repo / base_sha / head_sha：`D:\worktree\refactor-mobile` / `65106fb15` / `edffa1a10`
- prd_path / spec_path：`docs/Iterations/mobile-refactor-vfs-manager/prd.md`、`spec.md`
- review_round / dag_version：1 / 1
- 模式：scope（review-scope-core / review-scope-desktop / review-scope-mobile-logic / review-scope-mobile-ui + review-global 同 wave、互盲）
- 状态：fix-spec-ready（按用户停止条件「无 P0 即可停止」只跑一轮，未派 review-final）

## 结论

五个审查者结论一致：**P0 = 0**。P1 × 2、P2 × 11（其中 4 条是文档回写）。desktop 范围无 must-fix。

## Must-fix（按 P1 → P2）

### M1 [P1] `BulkImportKind` 类型零引用
- 维度：C（死代码）
- 文件：`apps/mobile/src/lib/vfs-file-manager/types.ts:157`、`apps/mobile/src/lib/vfs-file-manager/useVfsTransfer.ts:181`
- 问题：`type BulkImportKind = 'zip' | 'character-card'` 全仓零引用；导入格式靠 `form as VfsImportFormat` 断言对齐，键名拼错会被断言掩盖。
- 改法：`VfsTransfer.runImportForm` 的格式参数改用该类型，去掉 `as VfsImportFormat` 断言；若不愿动签名则删除该类型。
- 验收/测试：`tsc -p apps/mobile/tsconfig.build.json` 0 错；`grep BulkImportKind` 有定义且有消费（或为零）。
- 来源：review-scope-mobile-logic / round 1

### M2 [P1] `VfsFileManagerController.pathLabel` 无消费方
- 维度：C（死代码）
- 文件：`apps/mobile/src/lib/vfs-file-manager/types.ts:114`、`apps/mobile/src/lib/vfs-file-manager/useVfsFileManager.ts:187`
- 问题：Controller 暴露的 `pathLabel` 全仓无消费（组件只读 `pathText`），Step 7 重排时带下来的死字段。
- 改法：删掉 Controller 的该字段与壳 hook 的回传行；hook 入参 `pathLabel`（SkillDetailScreen 在用）不动。
- 验收/测试：tsc 0 错；`use-vfs-file-manager.test.tsx` 全绿。
- 来源：review-scope-mobile-ui / round 1

### M3 [P2] 分片循环回报的耗时混入了片间让步
- 维度：B/E
- 文件：`packages/core/src/service/vfs/impl/vfs-zip-io.service.ts:227`、`character-card-import.service.ts:233`、`vfs-batch-io.service.ts:232`
- 问题：`shards.next(Date.now() - shardStarted)` 在循环体末尾 `await yieldToEventLoop()` 之后求值，自适应控制器把「让步耗时」算进了写库耗时，事件循环繁忙时片被过度减半。
- 改法：事务提交后、打点之前取 `const shardMs = Date.now() - shardStarted`，`VfsImportMetrics.shard` 与 `shards.next(shardMs)` 共用该值。
- 验收/测试：`vfs-import-chunk.test.ts` 不变即绿；可选加一例「让步耗时不影响片大小」。
- 来源：review-scope-core / round 1

### M4 [P2] zip / 角色卡两处 `committedShards` 与 `shardIndex` 恒等
- 维度：C（DRY）
- 文件：`vfs-zip-io.service.ts:269-270`、`character-card-import.service.ts:275-276`
- 改法：删 `shardIndex`，`ImportFailure.create(error, committedShards, committedShards + 1)`。
- 验收/测试：`vfs-import-shard.test.ts` 断言 `committed: 1, failed_shard: 2` 的用例仍绿。
- 来源：review-scope-core / round 1

### M5 [P2] `vfs-import-shard.test.ts` 尾部两个未使用的 helper
- 维度：C（死代码）
- 文件：`packages/core/test/vfs/vfs-import-shard.test.ts:297-309`（及 `:28` 的 `tCore` import）
- 改法：删 `renderError`、`textOf`、`tCore` import。
- 验收/测试：该文件 grep 三者无命中，其余用例绿。
- 来源：review-scope-core / round 1

### M6 [P2] 三份协作对象 hook 类型手工同步
- 维度：C（DRY）
- 文件：`vfs-zip-io.service.ts:41-57`、`character-card-import.service.ts:47-58`、`vfs-io.service.ts:37-57`
- 问题：两个协作对象各自声明的 hook 类型与 `VfsIoTestHook` 逐字段相同，字段漂移不会报编译错。
- 改法：两处改为 `Pick<VfsIoTestHook, ...>` 或直接接受 `VfsIoTestHook`。
- 验收/测试：tsc 通过；删任一字段时编译期报错。
- 来源：review-scope-core / round 1

### M7 [P2] 两处测试注释按静态 200 片描述，自适应后失真
- 维度：K
- 文件：`vfs-import-shard.test.ts:148`、`vfs-io-fast-path.test.ts:63`
- 改法：改为「注入路径不在首片（首片恒为前 8 个）即可，片序随实测耗时漂移」。
- 验收/测试：无（注释）。
- 来源：review-scope-core / round 1

### M8 [P2] 目录 reload 的在途去重不区分路径（既有问题，本轮缩小了窗口）
- 维度：B
- 文件：`apps/mobile/src/lib/vfs-file-manager/useVfsDirNavigation.ts:77-94, 117-119`
- 问题：上一个目录的 reload 在途时切换目录，新 reload 直接 return，旧 reload 完成后把旧目录的行写进新路径——界面停在「新路径 + 旧内容」。基线版同构，非本轮引入。
- 改法：reload 起始记录请求 path，await 返回后与最新 `currentPath` 不符则丢弃结果（或按 path 键控去重）。
- 验收/测试：新增用例——首调 `listDir` 挂起时切换目录，放行后行与新路径一致。
- 来源：review-scope-mobile-logic / round 1

### M9 [P2] 导出写盘失败时残留临时文件（既有问题）
- 维度：B
- 文件：`apps/mobile/src/lib/io/document-io.ts:196-197`
- 问题：`await options.write(tmpPath)` 在 try 之前，写盘失败时 CacheDir 残留临时文件，与文件头注释「成功、取消、失败都在 finally 清理」不符。
- 改法：把 write 移入 try。
- 验收/测试：新增用例——write 抛错后临时文件被 unlink。
- 来源：review-scope-mobile-logic / round 1

### M10 [P2] `FilesService.exportZip` 丢了目录路径归一化（本轮回归）
- 维度：B
- 文件：`apps/mobile/src/features/files/service/files.service.ts:29-30`
- 问题：旧链路经 `VfsZipPath.resolveDirectoryPath`（空白→`/`、`LogicalPath.resolve` 归一、非法路径回 `VFS_INVALID_PATH`），现在 `options.directoryPath ?? '/'` 原样透传。当前调用方传干净路径所以没触发。
- 改法：恢复 `resolveDirectoryPath` 判定后传 resolved 值。
- 验收/测试：新增用例——传 `undefined`、带尾斜杠、非法路径三种输入。
- 来源：review-scope-mobile-logic / round 1

### M11 [P2] `BottomSheetMenu` 子列表选中后父子同收，无回归测试
- 维度：G
- 文件：`apps/mobile/src/ui/sheet/BottomSheetMenu.tsx:94-97`（提交 `d4815a8ab`）
- 改法：补组件测试——父菜单含 `subMenu.visible` 项，按下子列表某项，断言 `subMenu.onClose`、外层 `onClose`、`onSelect` 各调一次；顺带锁「子列表取消只关子级」。
- 验收/测试：删掉 `:94-97` 的双收时新用例变红。
- 来源：review-scope-mobile-ui / round 1

### M12 [P2] spec F.2 / Step 5 / T-C11 与自适应分片冲突，需回写
- 维度：A（spec_deviations）
- 文件：`spec.md:149`、`:190`、`:221`
- 问题：spec 仍写「片数对给定输入是确定的，测试靠 200 上限构造多片」；实现（`ce1b7fcc3`）是按上一片实测耗时自适应。
- 改法：三处改为自适应口径（首片 8、低于预算一半翻倍、超 50ms 减半、200 封顶、`fixedShardSize` 供测试钉片数）。
- 验收：spec 三处与 `vfs-import-chunk.ts` 的注释一致。
- 来源：review-scope-core、review-global / round 1

### M13 [P2] Step 14 的 `style-report.md` 未产出
- 维度：A
- 文件：`spec.md:199`
- 改法：Step 14 加一句「本轮无未处理项，未产生报告」。
- 来源：review-global / round 1

### M14 [P2] NewSkillModal 接缝在 spec 内自相矛盾
- 维度：A
- 文件：`spec.md:171` vs `:197`
- 改法：Step 12 收敛为「hook 与 files.service 切 `VfsIoRepository`；NewSkillModal 换 `runtime.vfsIo`（字节已在手、首调即确认，不经 picker 链）」。
- 来源：review-global / round 1

### M15 [P2] 子菜单收起语义回写 spec E
- 维度：A
- 文件：`spec.md:127`
- 改法：MenuModel 段补一句「子列表里选项后父子菜单一起收起」。
- 来源：review-global / round 1

## Spec deviations
- open：M12（分片口径）、M13、M14、M15 —— 均已写入本 fix-spec
- 已接受（用户拍板或已知）：Step 6 未单独提交；`startup-cleanup` 只有一处包裹；F.3 流式读字节触发未做（记在 measure.md）；CLI 不处理

## Open questions / 待拍板
1. **desktop 非会话分支删除失败仍静默返回 ok**（`handlers/vfs.ts:242`，经 `VfsEntryOps.deleteEntry` 丢 Result）：改前既有；本轮把规则清理并进同一事务后，规则清理失败会整体回滚删除但 IPC 仍返回 ok。与 PRD R7「失败时提示并保持原状」有张力。要不要让 desktop 这个分支也检查 Result，属于行为变化，需用户定。
2. `listDir` 对「隐含目录且其下只有空子目录」返回 `VFS_NOT_FOUND`，无用例，是否补。
3. `applyBatchIngest` 分片循环不发 `shard write` 打点（单文件导入写库耗时不可观测），是否补。
4. 自适应片在慢设备上收敛到每片 1 文件，是否给片大小一个下限（产品取舍）。
5. 批量头全选图标两套（`BatchActions` 用 `checkbox-multiple-*`，`BatchBar` 用 `select-all` / `select-remove`），是否统一。
6. NewSkillModal 的技能包导入不在 `useVfsTransfer` 的互斥与横幅纳管内（目标目录 `/meta/skills/<name>`，风险低），是否纳管。
7. T-M11 的重挂用例存在（`use-vfs-file-manager.test.tsx:470`）但没打标签；`VfsIoRepository.importBytes` 是 1:1 纯转发（spec 明文的收口接缝），是否登记豁免。

## 已豁免（用户确认不修）
- 无

## 合并后 QA（manual_user）
- 真机验收 A9 / A10 / A12 / A16 未做；做完再打 tag `mobile-03-vfs-manager`
- 真机遗留：角色卡导入失败提示、目录规则保存失败提示、图片图标裁剪、删除项目

## Fix-Spec Closure
| 项 | 状态 |
|---|---|
| fix-spec-ready | yes（按「无 P0 即停」；未经 review-final 认证） |
| fix_spec_path | `docs/Iterations/mobile-refactor-vfs-manager/cr-fix-spec.md` |
| dag_version / review_round | 1 / 1 |
| review-global 参与 | yes |
| 末轮 review-final | 不适用（用户停止条件） |
| P0 / P1 / P2（已写入） | 0 / 2 / 13 |
| 未写入的开放 must-fix | 0 |
| spec_deviations | open 4 条，全部已进 fix-spec |
| C-orch | ✅ 无平行入口 |
