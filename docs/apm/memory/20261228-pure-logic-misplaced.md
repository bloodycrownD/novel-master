---
date: 2026-12-28 23:55
title: 纯计算与直碰连接的两处错位归位
keywords: HideMessageRange, BackupTableManager, BackupTableRepository, manager 落点, component 落点, 仓储接收连接
abstract: 负责人点评两处乱写：HideMessageRange 是纯计算却放在 manager；BackupTableManager 绕过管理器基类直接用 tdbc。按我给的方案归位：前者进 component/message，后者改成仓储 BackupTableRepository。
---

user:
（贴 HideMessageRange 源码）这个和 manager 毫无关系吧？就是一个计算工具？

assistant:
是纯计算，只读传入的消息数组、不碰仓储与事务，还反过来 import 了 component 的 ChatMessageClassifier。应该住 component。顺带两个小问题：第二个参数 `_slice` 没用到；返回类型没 export。

user:
export class BackupTableManager { 这个也是乱写，manager 直接使用 tdbc 了。

assistant:
是全仓独一份的例外：manager 目录下直接碰 tdbc 的只有基类 base.manager 和它。它剩的活只有 ATTACH/DETACH、幂等建表、开事务，是对任意连接的数据库操作。建议归仓储层。

user:
这两个都按照你的方案搞吧。

assistant:
已推送，两个提交。

1. `0f756a1a2` HideMessageRange → `internal/domain/component/message/hide-message-range.ts`，返回类型 export，`_slice` 参数删除，压缩管理器少传一个参数，架构守卫里「manager:compaction-conditions -> manager:depth」那条放行边删除。
   - 落点中途改过一次：先放 component/depth，守卫把「depth 主题引 message 主题」也算跨主题违规（这就是当初它被塞进 manager 的原因）。它已经不依赖 DepthSlice 了，于是改放 component/message，同主题内引用，不用登账。

2. `d78e19f10` BackupTableManager → `internal/domain/repository/backup/impl/backup-table.repository.ts`，端口 `BackupTablePort`（dump / scrubAttached / restore），登记行 `backupTableManager` 改名 `backupTableRepository`。
   - 原方案说「ATTACH 与开事务上提给导入导出管理器」，动手时发现行不通：管理器有既定规矩「不碰连接」（连接只能由平台依赖注入），上提等于让管理器去碰 tdbc。所以四个方法全部留在仓储、都接收连接。
   - 合法性依据：`infra/tdbc/logic/transaction-helper.ts` 文件头写明它是「仓储与服务共用」的事务兜底，仓储对传入连接开事务是认可的。
   - 仓储内部直接 `new BackupRepository(new TdbcTemplate(conn))`，不再经 `Transactional.scoped(conn).get(...)` 绕范围容器。
   - `scrub(conn)` 生产零调用、只是测试夹具的转手，删除；专门测它的 DB-1 删除，其余六处夹具调用后面都紧跟 `restore`（它自己会先清空），直接去掉。

验证：核心包全量 3389 条通过，构建通过，风格检查 PASS，改动文件 lint 无错。

教训：用正则删多行注释时多吃了 80 行相邻代码（core-set.port.ts），被类型检查当场抓住；改这类登记文件要按行精确定位。
