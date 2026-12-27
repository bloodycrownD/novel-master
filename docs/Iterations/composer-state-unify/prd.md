# 输入框状态统一：草稿与批注合并持久化

状态：方案待拍板　｜　范围：`packages/core` 为主，两端跟随接口变化

## 一句话

把「写了还没发」的东西——文本、真附件、扫描范围、批注——合成一个对象 `ComposerDraft`，由一个专门的仓储存进 SQLite（session kkv）。不设内存副本，读写都直接走库。

## 现状

| 内容 | 现在存在哪 | 问题 |
| --- | --- | --- |
| 文本、真附件、扫描范围 | `chat_session.composer_draft_json` | 和改标题、改模型走会话表同一个更新口 |
| 批注 | `chatAnnotateDraftStore`，内存 Map | 重启就丢 |
| 文件缓存 | session kkv 的 `file_cache` 域 | 工作区正文的缓存；「回滚后要清它」现在写在回滚管理器里 |
| 用户操作待发送队列 | session kkv 的 `user_vfs_pending` 域 | **已经没人写了**，核心包里只剩域名的定义 |
| 回滚后的收拾 | `RollbackWithDraftManager` | 直接调 `sessionKkvRepository.clearDomain` 清上面两个域 |

`SESSION_KKV_COMPOSER_STATUS_DOMAINS` 装的就是上面两个域，其中一个已经是死域。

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

前三个字段就是现在 `composer_draft_json` 里已有的内容；`annotates` 沿用现有的 `AnnotateDraft`。

### 一个仓储：`ComposerDraftRepository`

领域层仓储，存在 session kkv：域 `composer`、键 `draft`，值是整份 JSON，一次写入。

接口：`query(sessionId)`、`save(sessionId, draft)`、`clear(sessionId)`。会话删除时随 `clearSession` 整表清掉。

### 一个服务：`ComposerDraftService`

就是仓储上面的一层薄壳，全部异步，没有内存状态：

| 方法 | 取代现在的 |
| --- | --- |
| `get(sessionId)` | 读 `session.composerDraftJson` 再解析 |
| `save(sessionId, { text, attachments, tokenRanges })` | 改 `composer_draft_json` |
| `addAnnotate` / `updateAnnotate` / `removeAnnotate` | 批注服务的同名方法 |
| `annotateChips(sessionId)` | 批注服务的 `list` / `has` / `chips` / `union` |
| `clear(sessionId)` | 发送成功后清空 |
| `resetAfterRollback(sessionId, message)` | `RollbackWithDraftManager.withDraft` 整段 |
| `subscribe(listener)` | 批注服务的订阅（会话维度通知，不携带数据，界面收到后自己重新读） |

`resetAfterRollback`：这条消息符合撤销发送的条件，就把它的附件解析成批注写回草稿；否则清空草稿。

## 清理归属

- **`user_vfs_pending` 域整个删掉**（域名、队列键、对它的所有清理调用）。没有写方。
- **`file_cache` 的失效挪到它的主人那里**：工作区文件被回滚改动时（`rewindTo` 成功之后），由文件缓存自己清掉该会话的缓存。回滚管理器不再知道这个域。
- `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 删掉。

## 迁移 `composer-draft-unify-v1`

1. 遍历 `chat_session`，把每行的 `composer_draft_json` 写进该会话的 session kkv（域 `composer`、键 `draft`），`annotates` 补成空数组。列已不存在就跳过。
2. 顺手清掉各会话残留的 `user_vfs_pending` 域。
3. `ALTER TABLE chat_session DROP COLUMN composer_draft_json`。

内存里的批注没有可迁的，升级后第一次打开会话时批注是空的，和现在重启一次一样。

行为变化：存草稿不再经过会话的更新口，**不会再拨动 `updated_at_ms`**，打字不会让会话在列表里往上跳。

## 两端跟着改的

批注服务现在整套是同步的，改成异步之后，调用点加 `await`。现有的调用点基本都在事件处理和副作用里，直接加就行；少数在副作用里同步读快照的地方（桌面端 `PreviewPane`）改成读出来再 `setState`。

桌面端有一处结构性变化：批注存储现在在**渲染进程**里，所以能同步读写；持久化之后数据在主进程的 SQLite 里，渲染进程的读写要走 IPC。发送、回滚这些操作本来就在主进程，主进程改完草稿后发一个会话维度的事件，渲染进程收到后重新拉一次——仓库里已经有同款做法（`notify-composer-status-after-kkv-clear`）。

- 桌面端：`handlers/sessions.ts` 改草稿的 IPC 转调新服务，新增批注的读写 IPC 和变更事件；渲染进程 `ChatComposer`、`PreviewPane`、`PreviewAnnotateUi`、`chat-annotate-draft.ts`、`rollback-annotate-restore.ts` 改成走 IPC。
- 手机端：没有跨进程，`composer-draft.ts`、`annotate-draft` 的仓储与服务两层、`useChatComposerController`、`FileMarkdownPreview`、`useVfsEntryActions` 改调用点。
- 两端的 `project-composer-status`：去掉用户操作标记那一路，只留文件标记。

## 验证

- 真 SQLite：迁移后每个会话 kkv 里的草稿与原来等价，列已删；迁移跑两遍不报错。
- 批注新增后杀进程、重开，批注还在。
- 回滚：撤销发送时批注回到输入框；回滚到其他位置时草稿清空、该会话的文件缓存被清。
- 存草稿不改变会话的 `updated_at_ms`。
- 全仓搜不到 `user_vfs_pending`、`SESSION_KKV_COMPOSER_STATUS_DOMAINS`、`chatAnnotateDraftStore`、`composer_draft_json`。
- 两端类型检查；两端手动走一遍「写批注 → 重启 → 还在」「发消息 → 回滚 → 批注回来」。

## 不在这次范围

- 文件标记的投影逻辑仍留在两端的 `project-composer-status`，不收进核心包。
- `stream_metrics` 等其他会话级状态不动。
