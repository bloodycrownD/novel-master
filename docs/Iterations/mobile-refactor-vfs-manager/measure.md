---
date: 2026-12-02
---

# VFS 导入导出耗时测量（spec Step 0）

Step 0 的产物：导入三段耗时的打点口径与真机测量记录。打点已随本轮实现合入工作区，真机数据由 Step 16（manual_user）按下面的口径采集回填。

## 打点口径

scope 固定 `vfs.import`，级别 info（mobile 文件 sink 的 release 档 minLevel 是 info，debug 级在 release 包会丢事件）。三段与发出方：

| 段 | message | 发出方 | detail |
|---|---|---|---|
| 读字节 | `read bytes` | `apps/mobile/src/lib/io/document-io.ts`（`readLocalFileBytes`，picker 导入链） | `ms`、`bytes`（解码后字节数） |
| 解析 | `parse` | core `vfs-zip-io.service.ts`（`VfsZipParse.parse`）与 `character-card-import.service.ts`（`CharacterCardToMdTree.parse`） | `format`（`zip` / `character-card`）、`bytes`、`entries`（解析出的文件条数）、`ms` |
| 每片写库 | `shard write` | core 两条导入链的分片循环，每提交一片一条 | `index`（1 起始）、`files`（片内文件数）、`ms`、`fastPath`（该片是否走批量快路径） |

读字节段只在 picker 导入链打点——桌面端批量导入（`planBatchIngest`）与单文件另存不经过 mobile 的 `DocumentIo`，不在 Step 16 的真机口径内。解析失败与失败片不发事件（分别走 `Result.err` 与 `ImportFailure` 错误通道）。

core 侧实现收在 `packages/core/src/service/vfs/logic/vfs-import-metrics.ts`；自动测试锁事件存在与字段类型（`packages/core/test/vfs/vfs-import-metrics.test.ts`、`apps/mobile/__tests__/document-io.test.ts` 的「读字节后发 vfs.import 打点」用例），不卡耗时阈值。

## 怎么看数据

真机日志落 `<DocumentDir>/logs/nm-YYYYMMDD.log`，行格式 `${ISO时间}\t${level}\t${scope}\t${message}\t${detailJSON}`；按 `grep '\tvfs.import\t'` 过滤一次导入的三段。Metro debug 包与 release 包都落（debug 档 minLevel 是 debug，release 是 info，打点是 info，两档都在）。

## reload 调用数

- 改造前（HEAD 基线，代码走读）：`reloadRows` 一次刷新发 3 次 core 调用——`VfsRepository.list`（当前目录）+ `buildListRows`（整项目全量行）+ `getDirRule`（当前目录规则），再在 JS 侧建 Map 过滤排序（spec 总体方案 A 节记录的现状）。
- 改造后（本轮 Step 8）：一次 `workplace.listDir(path)`；自动测试 T-M2 锁「单次 reload 只调一次 `listDir`，不调 `vfs.list` / `buildListRows`」。真机 Step 16 用同一 logger 面确认无全量行拉取。

## 真机测量记录（Step 16 回填）

用例：导入 ≥ 200 文件的 ZIP 到项目工作区（其余条件记录在行内）。判定：分片耗时 ≤ 100 ms（PRD 成功指标 4）；读字节段 > 100 ms 触发 F.3。

| 日期 | 设备/包 | 文件数 | 总字节 | read bytes ms | parse ms | shard write ms（逐片） | 结论 |
|---|---|---|---|---|---|---|---|
| 待填 | | | | | | | |

## F.3 取舍规则与当前状态

规则（spec 总体方案 F.3）：只有「读字节」段在真机上 > 100 ms 才做——读字节改 `react-native-blob-util` 的 `fs.readStream(path, 'ascii')` 拼字节、导出写临时文件改 `writeStream('ascii')`，去掉 base64 中间串；前后耗时记录回填到上表。

当前状态：未做。读字节仍是 `fs.readFile(path, 'base64')` + `Encoding.base64ToBytes`（base64 中间串还在）。原因不是漏做，而是 spec 触发条件「真机读字节段 > 100 ms」尚无数据——真机测量是 Step 16 的 manual_user 项，须按上表回填后再决定。若回填数据 ≤ 100 ms，F.3 不做即为终态；> 100 ms 则在后续轮内完成 readStream 改造并记录前后耗时。
