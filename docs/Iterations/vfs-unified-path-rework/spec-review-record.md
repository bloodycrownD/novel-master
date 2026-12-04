---
date: 2026-12-05
dependency: []
---

# VFS 统一路径方案 · 审查记录

> 说明：第 1～5 轮审查在工作流会话内进行，其记录只存在于当次会话上下文，未在仓库落盘（本文件建立时磁盘上无历史记录文件）。本文件先建立记录载体，收入第 6 轮的完整处置说明；前五轮结论以 spec.md §10 各条状态与正文为准。

## 第 6 轮：主代理裁决与文档修订（2026-12-05）

本轮把第 5 轮留下的 26 条未闭合意见全部修入 spec，并把用户当天七条决定（A–G）落进 spec 与 PRD。逐条处置结果如下。

### 用户决定 A–G

- **A（session 面板面向当前会话工作区）**：已落。§10 第 5 条改「已确认」，目标路径更正为 `/projects/{pid}/sessions/{sid}/workplace`（原稿写的是 `/projects/{pid}/workplace`，按用户拍板更正）；Step 14 与 T-SF1 补「两处别名映射删除 + 面板面向当前会话工作区」；PRD「两端波及面」行同步改写。
- **B（apps/cli 整体移除）**：已落。变更点 39 整体重写为「apps/cli 整体移除」（删目录 + 清理根 tsconfig paths / knip.json / ci.yml / package-lock / known-false-positives 外部引用 + 核对 `apps/desktop/scripts/run-tests.mjs:83` 注释与 `docs/.iteration-state.yaml` 历史条目 + 更新 README/usage）；Step 16 重写为 phase-cli-removal（blocking: no，qa: auto，grep 无 apps/cli 残留断言）；最终项目结构的 apps/cli 段、变更点 41、Step 13/17、T-SF1、§3.2 设置入口、§3.4 工具退役、§3.6 ZIP 缺省映射、变更点 34 purge 触发点、变更点 26 错误映射等处 cli 痕迹全部清除；§10 第 6 条改「作废」；PRD 范围第 8 条、约束与依赖第 1 条、已决事项「前端与接口」行、「三端波及面」行（更名两端波及面）同步修订。**M1-40、S-13 因 cli 整体移除作废**。
- **C（版本号按时间全局重编号，前提不影响回滚）**：已落。§10 第 4 条改「已确认」；§6.1 步骤 2 补「重编号前提是不影响历史回滚」；§6.2 步骤 5 强化为实证门（≥2 会话含 fork/copy 派生、最早+最近多条检查点逐条回滚比对）；T-MIG4 对齐。
- **D（PRD §9 两处现状修正）**：已落。PRD §9「谁安排任务」括注改为代码事实（三条链现都在提交后回收，真实缺口为截断链 sweepRevisions:false、导入补偿路径无回收、调用点人肉维护）；「启动例行维护」改为检查点回填现状未注册、本次新挂；§10 第 2 条改「已确认」。
- **E（检查点同树只存一份记录、消息记记录编号）**：已落。spec §3.2 现有设计保持；PRD 检查点段（原 :144）措辞补「相同的文件树状态只存一份记录」。
- **F（启动同步单事务 + 修订 RULE.md:129）**：已落。§10 第 1 条改「已确认」；§6.0 写入修订后条文（「小规模、单事务内可完成且幂等的迁移可同步执行；不能在一个事务内完成的才走谓词驱动后台任务」）；修订 RULE.md 列为 Step 11 小项。
- **G（general 不做字面量替换已确认；§10 第 6 条作废）**：已落。§10 第 3 条改「已确认」；第 6 条随 B 作废。

### 未闭合意见处置

- **G-1（P0，迁移顺序与 DDL 冲突）**：核对确认前一轮已修（三条索引不进 canonical DDL、迁移体步骤 3/4 重建表后建、bootstrap align 后收口点幂等建，§3.1 落点契约完整）；本轮在 §6.1 前言补写显式「索引创建顺序契约」一句收口。
- **G-2（孤儿 checkpoint_record 挡住清理）**：采用建议①——引用集只统计仍有锚点引用的记录（§3.2 已有明确口径，本轮核对确认）；按裁决把 purge 链加入安排点②（§3.5 ②与变更点 34 补「purge-deleted 队列清空后同批安排 version-cleanup 与 checkpoint-record-gc」），T-GC3 补回归锁。
- **G-3（文件历史无实现落点）**：核对确认已闭合——core 服务面（listHistory / restoreToVersion，变更点 36）、desktop IPC 与界面（变更点 37 / Step 14）、mobile service 层与界面（变更点 38 / Step 15）、T-FH1/2/3（列历史、相邻同内容合并、还原追加 restore、超上限清理不伤当前版本）齐备；cli 子命令按决定 B 作废。PRD 已列为必须项（:170）。
- **G-4（变更点 16/17/32 归属）**：核对确认已闭合——变更点 16 → Step 4、变更点 17 → Step 4（补行 dir_path 段 → Step 12）、变更点 32 → Step 10；规则域与两个复制链调用方的 Step 12 位于 mobile 适配（Step 15）之前并有强制注明；tmp 改名（变更点 18）并入 Step 3。
- **G-5（性能口径）**：接受口径修订。PRD :185 已是「单次扫描、无逐文件补查、不为建点重复重扫」，本轮补「修订原因注明」（快照语义要求读到每文件建点时版本号，亚线性不可达）；:245 验收已对齐；T-LS2 已对齐并把 §10 交叉引用从误指的第 6 条改正为第 7 条。
- **G-6（正文可读性断言）**：核对确认已闭合（§6.1 步骤 11 ② + PRD :178）。
- **G-7（管理页改技能 name 本迭代做）**：核对确认已闭合（§3.4、变更点 29、Step 9、T-SK3）。
- **G-8（合入单元口径）**：已改写。风险 6 明确「core 全部改动与两端适配是同一合入单元」；apps 类型检查允许在 surface Step（14/15/17）收口前暂红。
- **G-9（tmp 拼装上下文）**：核对确认已闭合（§3.6 tmp 段：工具运行上下文取会话根、子代理沿用父会话根）。
- **G-10（原地重写重释）**：已标「已确认」（§6.0 末段与 §10 第 8 条）；PRD :177 措辞核对已修订到位。
- **G-27（scope-prefix-helpers 结构树位置勘误）**：已落。最终项目结构树中 `scope-prefix-helpers.ts` 从 `src/domain/vfs/logic/` 段移出，在 `repositories/` 段下以注记列出——实际位于 `repositories/impl/`（本会话 `ls packages/core/src/domain/vfs/repositories/impl/` 核实，同目录另有 normalize-path.ts），勘误注记同时保留「range 后继计算内联进 mapper 语句构造」的处置说明。
- **G-33（ensure-import-dir-rules 过渡形态）**：已落。变更点 17 拆分段补「Step 3～11 过渡期形态」一句：deps.scope 以本地过渡类型承载（同 workplace-types.ts 的 WorkplaceScope 先例）、workplace 侧键（WorkplaceScope.key）随键位助手本地化保留、VFS 侧 scopeKey（`vfsRepo.listDirectoryPathsUnderPrefix` 首参）随 Step 3 vfs-entry.port 重写一并去除——「旧签名保留」仅指 workplace upsert 一半；该文件归入 Step 3 暂红豁免面、随 Step 12 收口。Step 3 与 overflow-sink 同句并列补 ensure-import-dir-rules 的同批过渡说明，Step 3「core 自洽边界」句点名该文件。
- **G-36（变更点 12 认领文件的落点缺结构树条目）**：已落。最终项目结构树 `domain/vfs/` 段补「ports/vfs-io.port.ts / vfs-service.port.ts ➜ 收缩（参数去 scope、类型收缩，变更点 12）」；`service/vfs/` 段补「internal-vfs.port.ts / impl/vfs-io.service.ts ✕ 删除（由 vfs.service.ts 收编，变更点 12）」（两处实际位置均 `ls` 核实：`domain/vfs/ports/` 与 `service/vfs/` 根、`service/vfs/impl/`）。
- **G-37（seed 快路径补种子项缺 Step 认领）**：已落。Step 10 补「seed 快路径补 agent-config 目录缺失时补种（变更点 32 / §3.4 拍板，T-AG2 断言的执行落点）」——此前该子项只在变更点 32 与 §3.4 出现，T-AG2 断言的执行方在 Step 清单中缺位。
- **一致性校对附带修正（本轮全文校对中落盘的四处，非对应单条意见）**：①§3.2 capture 段与 T-LS2 的「§10 待拍板 6」误指（第 6 条是 CLI，非性能口径）改正为第 7 条；②引言「修订了 PRD 四处」计数改「数处」；③第 7 条内残留「请确认」收口为「已确认 / 由技术方案定义」；④未来时「三端」口径统一「两端」（现状描述保留）。
- **G-34（agent-definition.mapper / find-saved-model-references / 暂红口径）**：已落。最终项目结构 mapper 清单与 Step 1 补 `agent-definition.mapper.xml` 与生成物同批删除；变更点 31 / Step 10 补 find-saved-model-references.ts 的 agent_definition 扫表段删除、改为扫描 `/meta/agents/*.yaml` 与 `/projects/{pid}/meta/agents/*.yaml` 的 model 字段（逐文件解析失败跳过、守卫纪律不丢，已核对该文件 `:11,:19-22,:67-79` 现状）；风险 6 与 §4 前言补 agent 域暂红口径（Step 1～9 暂红、Step 10 收口）。
- **G-35 / M3-9（pack 补建段唯一认领步）**：已落。删除 Step 20 的 pack 补建段残留半句，唯一认领步为 Step 1（变更点 6/9 与 Step 20 三处口径现已一致：Step 20 只删 pack 读侧）。
- **G-38（项目层智能体定义本迭代生效）**：已落，未收窄。删除 §3.4「本迭代仅存储形态预留」与「验收按全局解释」的收窄说法；改为两层生效设计——registry 合并 `/meta/agents/*.yaml` ∪ `/projects/{pid}/meta/agents/*.yaml`、项目层按展示名覆盖全局层（同技能域覆盖同构）、同层重复展示名才报歧义、`resolve-agent-for-project.ts` 恢复两层解析；变更点 31 / Step 10 同批；T-AG1 补两层合并用例（项目层定义下一轮生效、管理页一致）。PRD 正文与验收本就是两层口径，未改。
- **M1-30（T-RB2 改述）**：已落。T-RB2 观测面从「消息行数」改为「afterSeq 后消息 id 序列逐 id 比对」，补「行数不变、id 漂移（间隙删一条又新增一条）必须判冲突」断言与用例要求，与变更点 23 口径对齐。
- **M1-32（general 内容可改写）**：采用①。§3.4 general 段补「文件内容不设防（有意行为）」声明：内容可被改写、改写结果即新回落目标、回落按文件名定位不校验内容形状。
- **M1-35（ref_count/entry_id 依赖族删除提前）**：已落。`revision-ref-count / ref-count-reconcile / entry-sequence-repair` 与 `IntegrityRepairRegistry` 注册点的删除提前到 Step 2（mapper 语句）/ Step 4（类与注册点，变更点 9 子项随之改认领步）；Step 7 只做新模块、统一接线与 purge 链改造；§3.5 接线时序同步改写。
- **M1-36（两处）**：已落。①任务注册表签名加可选 `onProgress` 位（§3.5）；②T-AG3 断言范围写明含 frontmatter description。
- **M1-37（agent-config 技能门）**：已落。§3.4 负清单段补三条门拆留口径：global 域内置名不可删门拆除；新建门与改名门保留为管理页口径；文件直写通道不设门属有意，兜底为 seed 目录存在性判定补种。
- **M1-38 / M1-39（展示名贯通 + PromptSkillIndexEntry 必填）**：已落。变更点 29 补 `PromptSkillIndexEntry` 加必填 `displayName` 与 desktop/mobile 两个 `prompt-preview.service.ts` 构造点同步（已核实两文件真实存在）；变更点 37/38 与 Step 14/15 补两端技能管理页/选择器/详情显示展示名（缺省回落 name）；T-SK1 补贯通断言。
- **M3-9**：见 G-35。
- **M3-15（五件事）**：已落。①不 import mapper 但消费 scope 的文件点名（变更点 12 补 `WorkplaceScope` 直接消费方 9 文件清单，均归 Step 12 / 变更点 35、17）；②parent_path 在 repository 的 insert/rename 语句内派生、不作调用方参数（变更点 13）；③根行 `/` 创建责任定为 bootstrap 种子段（变更点 9）与迁移体步骤 4（§6.1）两处、口径一致；④新装库根行存在 + 从 `/` 逐级导航测试（T-LS1）。**第 6 轮内用户补充 evidence 后追加（M3-15 补充）**：变更点 12 再点名四个不 import mapper、以 scopeKey 字符串位消费 scope 的文件（`domain/vfs/logic/ensure-parent-dirs.ts`、`domain/vfs/logic/parent-dir.ts`、`domain/message-checkpoint/logic/backfill-missing-revision.ts`、`domain/vfs/model/vfs-entry.ts`，均实测存在）；`ParentDir.isStorageRoot` 的物理挂载形态豁免取舍写死——**改写为 `/` 判定而非删除**（消费方 `ensure-parent-dirs.ts:25`、`vfs.service.ts:38,71` 仍需「到根为止」判定；`/template`、`/projects/{pid}/template`、会话挂载三组正则随新模型删除，保留即死代码），五件事至此全部闭合。
- **M3-16（T-MIG1 断言重复）**：已落。删除 T-MIG1 中连续重复的「改名技能 head 解码 frontmatter name = 新随机 name 且 displayName = 原中文名」断言一处（保留一处，与步骤 7 改名技能子树 path 一致断言合并为一句）。
- **M3-17（改名存量文件的回滚比对口径歧义）**：已落。§6.2 步骤 4 与步骤 5 各补一句豁免说明：检查点条目的相对路径按迁移步骤 5 口径换算（entry 在 → live 映射 path、entry 已删 → 快照换算），与旧指针快照（旧行为 `snapshot_path ?? live_path`）不一致的条目豁免路径比对、只比 (版本号, 内容 hash)。
- **M3-18（多锚点同版本快照不同时 rev_map.path 未定序）**：已落。§6.1 步骤 2 孤儿版本清洗①补定序规则：多锚点引用同一 (entry_id, version) 且各指针快照不同时，rev_map.path 按 (session_id, message_id) 定序取第一条、定序依据与入选条目记入迁移日志；并注明检查点 payload 反解（步骤 5）按各指针自身快照换算、不依赖 rev_map.path 单值。
- **S-12（变更点 38 口径扩展）**：已落。口径扩为「grep `VfsScope|scopeKind` 27 文件 ∪ 全部 PhysicalVfsService / WorkplaceScope / 六个域工厂与 workplace(scope) 工厂调用方」，并按实测补点名四文件（`lib/manager/vfs-list.manager.ts`、`lib/service/service-factory.ts`、`services/session-prompt-input.service.ts`、`lib/service/chat/chat-link-nav.ts`——均为本会话 grep 实测的、不命中原 grep 的真实调用方）进变更点 38 与 Step 15。
- **S-14（mobile 三个 general 测试文件）**：已落。变更点 40 补三个文件翻修条目（`agent-list-tabs.test.tsx`、`agent-editor-form-dirty.test.tsx`、`agents-settings-screen.test.tsx`——本会话 grep 实测恰为含 general 字面量的三个测试文件），随变更点 38 哨兵改造同批。
- **S-15（Step 15 技能路径措辞与三处口径不符）**：已落。Step 15 由「技能三屏路径改绝对」改为「技能两屏 + NewSkillModal 的 ZIP targetDir 路径改绝对（三处：SkillDetailScreen / SkillsSettingsScreen / components/skills/NewSkillModal.tsx）」，变更点 38 的路径句同步为三处口径（结构树原本已是三处，三方现一致）。
- **M1-40 / S-13**：**作废**（决定 B：apps/cli 整体移除）——变更点 39 与 Step 16 内已显式标注。
- **M1-41（命名约定句两条缺 Step 认领）**：已落。Step 9 的尾句改为「文件工具 description 补新建技能与新建智能体定义两条命名约定（变更点 29，M1-41）」——变更点 29 本就同时承载两条约定（新建技能用合规 name 建目录、新建智能体定义用 `agent-{编号}` 文件名），此前 Step 9 只摘录了技能一条、Step 10 未列智能体一条，现以单句双约定收口。

### 新增与变更的 Step / 测试编号汇总

- Step 16 由「cli 适配」整体改写为「apps/cli 移除」（phase-cli-removal，blocking: no，qa: auto）。
- 变更点 9 补根行 `/` 种子；变更点 12 补 scope 消费文件点名（9 文件 + M3-15 补充四文件）与 isStorageRoot `/` 判定取舍；变更点 13 补 parent_path 派生；变更点 17 补 Step 3～11 过渡形态句；变更点 29/37/38 补展示名贯通（38 的技能路径句同步三处口径）；变更点 31 补两层合并与 find-saved-model-references 改造；变更点 34 补 purge 安排点②；变更点 39 重写；变更点 40 补三个 general 测试文件。
- 测试补强：T-MIG4（含强化回滚抽验）、T-RB2（id 漂移）、T-GC3（purge 安排）、T-SK1（展示名贯通）、T-AG1（两层合并）、T-AG3（含 frontmatter）、T-LS1（新装库根行与逐级导航）、T-SF1（决定 A/B 断言）。
- spec 末尾新增「## 用户决定对照表」（PRD 已决事项 14 行 + 决定 A–G，三列：决定内容 / 落在哪个 Step / 对应测试编号）。

### 遗留

无。首轮记录未落盘导致的九条「仅裁决行、无 evidence」条目（G-27、G-33、G-36、G-37、M1-41、M3-16、M3-17、M3-18、S-15）已在第 6 轮内由用户补入 evidence 原文并逐条实际处置（见上），连同一致性校对附带修正四处，第 6 轮收口时 26 条未闭合意见全部闭合。

## 第 7 轮：复核发现与处置（2026-12-05）

第六轮复核（含存储审查者在真机库副本上实际模拟迁移）返回 10 条 S 系列、9 条 G 系列、6 条 A 系列意见，全部处置如下。

### P0 / P1 存储（S 系列）

- **S-1（P0，blob ref_count 迁移后虚高）**：已落。§6.1 步骤 3 删掉「ref_count 随行迁移天然保持、无需重算」的错误结论（保留防翻倍论证——它讲的是搬行期触发器叠加，与重算是两件事），写明虚高根因（旧计数按含孤儿的全部版本行累计，步骤 2 丢孤儿后基准库 2298 行只留 122 行）；**新增迁移体步骤 10「blob 计数重算与无引用 blob 清理」**（按新 vfs_revision GROUP BY 重算 ref_count → 删除 ref_count=0 且不被 entry.content_hash 引用的 blob 行，审查者实测清 932 行后等式归零），原步骤 10/11 顺延为 11/12，全文引用同步；T-MIG1 补 blob 计数断言、T-MIG4 补存在性等式核验。
- **S-2（P1，触发器重建时机撞 RENAME）**：已落。三个 blob 触发器的重建点从步骤 3 挪到步骤 4 两表改名完成后（步骤 3 末尾只建表/搬行/删旧表/建索引；步骤 4 末尾按新表名重建）；「触发器时序契约」改写为两条：①搬行期无触发器（防翻倍），②重建晚于两表改名、早于步骤 7/8 写入（防 ALTER TABLE RENAME 重解析触发器体报 `no such table: main.vfs_entry`）。
- **S-3（P1，pack 零引用成员物化破坏等式）**：已落。步骤 9 物化范围收窄为「被新 entry.content_hash ∪ 新 vfs_revision.content_hash 引用」的成员哈希，零引用成员不物化；并写明与新增步骤 10 的先后关系（先物化后清理兜底）。
- **S-4（P1，head_version=0 的回滚语义）**：已落。§3.2 回滚段拍板「version=0 条目按『当时无文件』处理——live 有文件则以 source='rollback' 写墓碑删除、live 无文件 no-op」；T-RB1a 与 T-RB4 各补 0 号文件行夹具。
- **S-5（P2，payload 解码未定义）**：已落。§3.2 转义句补「读侧单遍从左到右扫描，命中 %XX 才还原对应字节，其余原样保留」；T-RB4 往返用例补 `%25xx` 字面文件名（还原为 `%xx` 后不再二次解码）。
- **S-6（P2，落点契约「旧表没有 path 列」措辞错）**：已落。改为「parent_path（新增列）与 vfs_revision.path 两列在老库不存在；会在老库 DDL 阶段出错的是 idx_vfs_entry_parent 与 idx_vfs_revision_path（idx_vfs_entry_content_hash 老库已存在、不受影响）」。
- **S-8（P2，T-RB1 依赖错位 + 依赖顺序自相矛盾）**：已落。T-RB1 拆为 T-RB1a（Step 6，自造新形态锚点数据，含按路径复活与 0 号文件行）与 T-RB1b（迁移后老检查点回滚比对，并入 T-MIG4 / Step 18）；依赖顺序段改「迁移体随 Step 11 实现并在该步以夹具自测、Step 18 终验」。
- **S-9（P2，「覆盖任何未带索引的库」过头）**：已落。§3.1 落点契约③收窄为「覆盖新装库与迁移库」，注明快路径不经过收口点、缺索引只影响性能不影响正确性、可接受。
- **S-10（P2，剔除类别缺「锚点会话/项目行已删」；探测组数表述）**：已落。§6.1 步骤 5 剔除类别补该类（计入可解释差额、不抛错）；T-MIG1 夹具补「锚点会话行已删、无法补出路径型」脏行；变更点 7 的「legacy path 主键等 5 组探测」改为「探测组按 assertMinimumBaseline 现状实际清点，现为 7 组」。
- **S-7**：与 G-2 同一事，随 G-2 处置（见下）。

### P1 全局一致性（G 系列）

- **G-1（Step 3 自洽承诺与 Step 2/4/5 矛盾）**：采用③。Step 3 边界句与风险 6 的豁免面扩为「workplace 规则域、agent 域、vfs-revision 与 message-checkpoint 两仓储」，两仓储分别在 Step 3～4 / 3～5 暂红、以 Step 4 / Step 5 收口；Step 1 补条件指令（gen:sql-mapper 因四组旧 mapper xml 列集不匹配失败时，把四组重写提前到 Step 1 同批，实施者按实际行为二选一）。
- **G-2 / S-7（T-LS1 含根行断言但种子归 Step 7）**：T-LS1 拆为 T-LS1a（EXPLAIN、行数、兄弟隔离 → Step 2/3）与 T-LS1b（新装库根行与从 `/` 逐级导航 → Step 7）；变更点 9 与 Step 3 的引用改指 T-LS1a，变更点 9 注明 T-LS1b 随 Step 7 的种子子项可绿。
- **G-3（对照表 general 行落点缺 Step 14/15）**：已补。该行落点现含「Step 14/15（四处界面哨兵改真实 id 语义，变更点 37/38：desktop AgentEditorView/SettingsViews、mobile AgentList/AgentEditorScreen）」。
- **G-4（「九项核心需求」实为八节）**：引言改「八项」。
- **G-5（Step 16「三端适配」）**：改「两端适配」（随 A-3 的 Step 16 重写一并落）。
- **G-6（两处 mapper 微调无认领）**：content-store.mapper.xml 的 pack member 语句删除点名归 Step 20（与 pack 测试同批再生）；skill-disabled-rule.mapper.xml 值域改 name 在变更点 5 与 Step 9 各补认领句。
- **G-7（变更点 17 首句与消歧句相抵）**：首句括注补「仅 workplace 半边」。
- **G-8（Step 15 缺 VFS_FORBIDDEN 映射项）**：Step 15 补「VFS_FORBIDDEN 的 mobile 错误映射跟随（变更点 26）」。
- **G-9（pack 测试暂红未声明、处置时机未写）**：风险 6 暂红声明补「pack 相关测试自 Step 1 起红（读侧与测试处置排 Step 20，以 Step 20 收口）」；Step 19 补 pack 测试翻修（依赖建表段的存量用例允许暂红至 Step 20）；Step 20 补 pack 相关测试文件同批删除。

### 访问 / 技能 / 两端（A 系列）

- **A-1（displayName 编辑链无落点）**：拍板 **displayName 可编辑**。变更点 29 补「SkillInfoChanges 扩 displayName、updateSkillInfo（skills.service.ts:437-536）frontmatter 重写带上 displayName 并落 §3.4 两条保存校验、两端管理页表单加编辑框」；Step 9 认领服务链、Step 14/15 各认领两端编辑框；T-SK1 补编辑断言（frontmatter 更新、非法字符与重名拒存、`$` 引用按新展示名命中）。
- **A-2（两端 scope 消费面漏 8 文件）**：已补。结构树 desktop 段插入 runtime / services / shared 三行（types.ts、create-desktop-runtime.ts、vfs-zip / vfs-character-card / vfs-batch 三服务、user-vfs-turn-execute.service.ts、shared/logic/vfs.ts，均带行号定位）；变更点 37 补同名清单；变更点 38 点名清单由四文件扩为五文件（补 useVfsFileManager.ts）；Step 15 同步「点名五文件」。
- **A-3（Step 16 qa 断言抓不住包名且与豁免矛盾）**：已改写。qa 改为「生产代码面（根 tsconfig.json、knip.json、ci.yml、package-lock.json、根目录 scripts、tools/nm-style、apps/desktop 与 apps/mobile 的 src 与 scripts）grep 无 apps/cli 与 @novel-master/cli 残留；docs/、docs/apm/memory/、docs/Iterations/、docs/.iteration-state.yaml、.agents/skills/ 历史留痕豁免（逐类豁免清单随步交付）」；变更点 39 清理清单补 apps/mobile/README.md:135「CLI 对照」段、docs/monorepo.md:9、docs/release.md:9,19，及活文档 .agents/skills/nm-code-style/SKILL.md:295,301 两处（改为不再引用 cli，不在豁免内）。
- **A-4（hydrator skillNames 未按双名归一）**：变更点 30 补「skillNames 集合与 token 匹配按双名归一（归一目标 name，与去重键同键）」，并注明缺失后果（迁移后 `$中文名` 引用报技能不存在，attachment-hydrator.ts:242-248）。
- **A-5（T-ACC1 缺写断言）**：补「向全局、所属项目、本会话的 meta 与 workplace 各写入一个文件成功」。
- **A-6（「下一轮对话被补种回」与启动段执行不符）**：§3.4 改「下次启动时被补种回（seed 执行点在 bootstrap 启动段）」。

### 步骤编号顺延与引用核对（grep 实录）

§6.1 新增步骤 10 后，原步骤 10（清缓存与杂项）→ 11、原步骤 11（事务内一致性校验）→ 12。全文引用核对（grep「步骤 10 / 步骤 11 / 步骤 12」）：

- 改为「步骤 12」的引用四处：§3.2 rename 段（head_version=0 见步骤 12 ③）、§3.4 存储段（步骤 12 的 head_version 有 revision 行校验）、§6.1 步骤 7（步骤 12 ③ 必炸）、§6.1 步骤 8（步骤 12 的 head 校验即炸）。
- 「步骤 10」现有引用全部指向新增的 blob 重算步骤（§6.1 步骤 3 的 S-1 修正句、步骤 9 的兜底句、T-MIG1 断言句），无残留旧指。
- Step 11（实现 Step）的「§6.1 十一步」改「十二步」。
- 其余 §6.1 步骤引用（步骤 2/4/5/6/7/8/9 在 T-MIG1 与步骤 4/5/7/8 内部）编号未变、无需改。
- T-LS1 / T-RB1 拆分的引用同步：变更点 9（T-LS1a、T-LS1b 随 Step 7）、Step 3（T-LS1a）、§6.1 步骤 2 重编号前提句（T-MIG4 / T-RB1b）、对照表 tmp 行（T-RB1a / T-RB4）与 C 行（T-MIG1 / T-MIG4 / T-RB1b）；grep 确认已无裸 T-LS1 / T-RB1 残留。

### 「用户决定对照表」同步情况

已同步两处：general 行（【G】）落点补 Step 14/15 与四处哨兵文件（G-3）；tmp 行与 C 行的测试编号随 T-RB1 拆分改为 T-RB1a / T-RB1b（G-2 连带）。其余行不受本轮影响。

## 第 8 轮：复核通过与收尾勘误（2026-12-05）

两路复核（存储侧含修订后迁移体在真机库副本上的再次实际模拟）均判 **ready: yes**，P0 / P1 为 0；剩 6 条文字级错位，本轮全部修正：

1. **对照表「技能启停」行落点**：原写「Step 2（mapper 值域改 name，变更点 5）」——该 mapper 已归 Step 9，改为「Step 1（skills.sql 值域，变更点 5）+ Step 9（mapper 值域与负清单语义）」。
2. **对照表 general 行测试编号**：原「T-AG2 / T-SF2」与哨兵内容对不上，改为「T-AG2（core 侧）；界面哨兵载体为变更点 40 的三个 mobile 测试文件翻修 + Step 14 手动验收」。
3. **Step 14 清单缺 displayName 编辑框**：补「desktop 技能管理页 displayName 编辑框（变更点 37，A-1）」（变更点 37 早已含该项，Step 14 清单漏摘录）。
4. **§3.1 落点契约「parent_path（本步新增列）」**：改「parent_path（重建表新增列）」——该句位于 §3.1，不在任何单个迁移步骤内，「本步」指代错位。
5. **§6.1 步骤 12 ④ 剔除类别**：括号由「快照 NULL 与悬空指针，实测 76 + 32」扩为「快照 NULL、悬空指针与锚点会话/项目行已删三类，实测 76 + 32 + 0」，与步骤 5 的 S-10 剔除类别对齐。
6. **blob 清理行数旧口径**：T-MIG1 与 §6.1 步骤 10 写死的「932 行」为第 7 轮模拟（物化前口径）的数字；修订后（S-3 物化收窄）复测为步骤 9 物化 388 个成员、步骤 10 清理 609 行、另 323 个零引用 pack 成员不物化。两处改为「609 行型（另 323 个零引用 pack 成员不物化），以迁移日志实测为准」。同时把复核实测参考值补进 §6.2 引言：全程约 1.4 秒、步骤 8 两条等式违例 0、新装库路径成立。

**收口状态**：第 8 轮两路复核 ready: yes，六条勘误落盘后 spec 无已知未闭合意见。
