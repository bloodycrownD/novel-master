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
| 2026-12-02 | 荣耀 EBG-AN00 / Metro debug | 240 | 44,050 | 15 | 205 | 分片改前：200 个一片 7452 / 40 个一片 1447（两片都走快路径） | 写库段超 100 ms 一个量级，主线程一次被占 7 s |
| 2026-12-02 | 同上 | 86 | 1,508,528 | 319 | 55 | 分片改前：71 个一片 7235 / 15 个一片 1369 | 读字节段超 100 ms（1.5 MB），触发 F.3 |
| 2026-12-02 | 同上 | 240 | 44,050 | — | — | 分片改后：逐片 1 个文件，单片 66～116 | 最长同步块 116 ms，写库段达标 |

设备：荣耀 EBG-AN00（DSLDU20407006179），Metro debug 包；测试 ZIP 由 8 目录 × 30 文件构成。

## 真机测量发现并已处理的问题

分片的时间预算原本用静态成本模型（`ESTIMATED_MS_PER_FILE = 0.1`，按电脑数字估），真机单文件写库 37～100 ms，预算永远触发不了，一片 200 文件就是一个 7 s 的同步事务，导入时界面整个卡住。已改成 `VfsImportChunk.chunkAdaptive`：首片 8 个，之后按调用方回报的上一片实测耗时调整——低于预算一半翻倍、超过 50 ms 减半（最少 1 个），仍以 200 封顶。需要确定片数的测试通过测试钩子 `fixedShardSize` 钉死片大小。

改后真机每片一个文件、单片 66～116 ms：界面不再被长时间占住，代价是 240 文件的导入总时长从约 9 s 变成约 22 s（240 次事务提交的固定开销）。单文件事务在 debug 包上就要 60 ms 以上，说明剩余开销主要在每次事务提交而不在文件内容，release 包的数字要另测。

## F.3 取舍规则与当前状态

规则（spec 总体方案 F.3）：只有「读字节」段在真机上 > 100 ms 才做——读字节改 `react-native-blob-util` 的 `fs.readStream(path, 'ascii')` 拼字节、导出写临时文件改 `writeStream('ascii')`，去掉 base64 中间串；前后耗时记录回填到上表。

当前状态：触发条件已满足，尚未实施。真机 1.5 MB 的 ZIP 读字节 319 ms（44 KB 的小包 15 ms），超过 100 ms 门槛。读字节仍是 `fs.readFile(path, 'base64')` + `Encoding.base64ToBytes`（base64 中间串还在）；readStream 改造放到后续轮，实施后把前后耗时回填到上表。
