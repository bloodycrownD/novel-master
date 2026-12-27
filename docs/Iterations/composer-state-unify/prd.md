# 输入框状态统一：草稿与批注合并持久化

状态：方案待拍板　｜　范围：`packages/core` 为主，两端跟随接口变化

## 一句话

把「写了还没发」的东西——文本、真附件、扫描范围、批注——合成一个对象 `ComposerDraft`，由一个专门的仓储统一持久化到 session kkv，两端和回滚管理器只跟它打交道，不再各自伸手。

## 现状：同一个「输入框」散在四处

| 内容 | 现在存在哪 | 问题 |
| --- | --- | --- |
| 文本、真附件、扫描范围 | `chat_session.composer_draft_json` | 会话表上的一列，改标题、改模型和存草稿走同一个更新口 |
| 批注 | `chatAnnotateDraftStore`，内存 Map | 重启就丢 |
| 文件标记、用户操作标记 | session kkv 的 `file_cache`、`user_vfs_pending` 域 | 不是存出来的状态，是算出来的视图；但「回滚要清这两个域」的知识写在回滚管理器里 |
| 回滚后的收拾 | `RollbackWithDraftManager` | 自己记着要清哪两个域，直接调 `sessionKkvRepository.clearDomain` |

另外 `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 这个名字和内容对不上：它装的是文件缓存和待发送队列，不是输入框状态。

## 目标形态

### 一个值：`ComposerDraft`

```ts
interface ComposerDraft {
    text: string;
    attachments: MessageAttachment[];      // 用户主动附加的文件（source 为 attach）
    tokenRanges?: ComposerDraftTokenRange[];
    annotates: AnnotateDraft[];
}
```

前三个字段就是现在 `composer_draft_json` 里已有的内容，原样搬过来；`annotates` 是新增的，结构沿用现有的 `AnnotateDraft`。

### 一个仓储：`ComposerDraftRepository`

领域层仓储，底下的存储换成 session kkv：域 `composer`，键 `draft`，值是整份 JSON。一次写入整份，不会出现「文本存了、批注没存上」的半截状态。

接口只有三个：`query(sessionId)`、`save(sessionId, draft)`、`clear(sessionId)`。会话删除时随 `clearSession` 整表清掉，不用额外处理。

### 一个服务：`ComposerDraftService`（两端唯一入口）

关键约束：**对外的读写方法保持同步**。两端二十来个文件现在都是同步调用，全改成 await 是这次改造最大的涟漪，而且大部分调用点（渲染标记、算输入框高度）本来也不该变成异步。做法是「内存为准、写穿落盘」：

- 服务内部保留每个会话的内存副本，所有读取和修改都直接读写内存，立刻通知订阅者——和现在批注服务的体验完全一样。
- 每次修改之后排一次落盘，同一个会话串行、后写覆盖先写。落盘失败只记日志，内存里仍是最新值，用户这一下操作不会丢。
- 打开会话时调一次 `load(sessionId)`（异步），把 kkv 里的那份读进内存。这是唯一需要 `await` 的地方，而两端本来就都有「打开会话」的时机。

方法面：

| 方法 | 取代现在的 |
| --- | --- |
| `load(sessionId)` | 新增 |
| `get(sessionId)` | 读 `session.composerDraftJson` 再解析 |
| `save(sessionId, { text, attachments, tokenRanges })` | 改 `composer_draft_json` |
| `addAnnotate` / `updateAnnotate` / `removeAnnotate` | 批注服务的同名方法 |
| `annotates(sessionId)` / `annotateChips(sessionId)` | 批注服务的 `list` / `has` / `chips` / `union` |
| `clear(sessionId)` | 发送成功后清空 |
| `resetAfterRollback(sessionId, message)` | `RollbackWithDraftManager.withDraft` 整段 |
| `subscribe(listener)` | 批注服务的订阅 |

`resetAfterRollback` 内部做三件事，回滚管理器不再知道细节：

1. 这条消息符合撤销发送的条件：把它的附件解析成批注，写回草稿的 `annotates`。
2. 否则清空草稿。
3. 清掉这个会话的文件缓存和待发送队列（下面说怎么清）。

### 附件视图不并进来

`file_cache` 是工作区正文的缓存，置位、压缩各有各的清理规则，不是输入框的私有状态。它和 `user_vfs_pending` 继续归各自的主人管，输入框只是把它们的标记**投影**出来显示。所以两端的 `project-composer-status`（桌面端服务、手机端管理器）这次不动，只是改成从新服务取批注标记。

## 「回滚要清哪两个域」归谁

`file_cache` 和 `user_vfs_pending` 各自的主人（文件缓存管理器、待发送队列管理器）各暴露一个 `clear(sessionId)`。`resetAfterRollback` 调这两个方法，不再直接碰 kkv。

`SESSION_KKV_COMPOSER_STATUS_DOMAINS` 删掉：它唯一的用处就是回滚管理器那个循环。

## 迁移 `composer-draft-unify-v1`

1. 遍历 `chat_session`，把每行的 `composer_draft_json` 写进该会话的 session kkv（域 `composer`、键 `draft`），`annotates` 补成空数组。已经是新形态（列不存在）就跳过。
2. `ALTER TABLE chat_session DROP COLUMN composer_draft_json`。

内存里的批注没有可迁的，升级后用户第一次打开会话时批注是空的——和现在重启一次的效果一样。

会话表去掉这一列之后，`Session` 模型、`SessionChanges`、会话表的 mapper 和列对齐项同步去掉对应字段。存草稿不再经过会话的更新口，所以**不会再拨动会话的 `updated_at_ms`**——列表按最近更新排序时，打字不会让会话往上跳。这是行为变化，人家认为是变好了，但要知道。

## 两端跟着改的

- 桌面端：`handlers/sessions.ts` 里改草稿的那个 IPC，改成调新服务；渲染进程的 `ConversationPanel` 改读新服务；`ipc-types` 同步。
- 手机端：`composer-draft.ts`、`annotate-draft` 的仓储与服务两层并进新服务的调用方，`useChatComposerController` 改调用点。
- 两端打开会话的地方加一句 `load`。
- 桌面端 `rollback-annotate-restore.ts`：回滚后还原批注的逻辑已经在 `resetAfterRollback` 里，渲染进程这份看是否还需要。

## 验证

- 真 SQLite：迁移后每个会话的 kkv 里有和原来等价的草稿，列已删；迁移跑两遍不报错。
- 批注新增后杀进程、重开，批注还在。
- 同一个会话连续修改十次，落盘是串行的，最终值是最后一次。
- 落盘失败：内存值不变、订阅者已收到通知、日志有记录。
- 回滚：撤销发送时批注回到输入框；回滚到其他位置时草稿清空、文件标记和用户操作标记清空。
- 存草稿不改变会话的 `updated_at_ms`。
- 两端类型检查；两端手动走一遍「写批注 → 重启 → 还在」「发消息 → 回滚 → 批注回来」。

## 不在这次范围

- 把文件标记、用户操作标记的投影逻辑收进核心包（留在两端的 `project-composer-status`）。
- `stream_metrics` 等其他会话级状态不动。
