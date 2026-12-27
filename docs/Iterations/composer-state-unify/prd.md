# 输入框状态统一：草稿与批注合并持久化

状态：负责人已确认（2026-12-28），待开工　｜　范围：`packages/core` 为主，手机端跟随接口变化（桌面端已从本分支移除）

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
- `SESSION_KKV_COMPOSER_STATUS_DOMAINS` 删掉。

## 文件缓存也建一个仓储

负责人决定：`file_cache` 域和输入框草稿一样，建一个专门的仓储当主人。

现状：核心包里有七个文件直接碰这个域。`load-or-fill-file-cache` 写它，`assemble-workplace-display` 读它，`overflow-sink` 写它；另外有四处各自清它——清理会话的提示缓存、手动压缩、置位、回滚。

目标：新建 `FileCacheRepository`，接口是读、写、清；读写它的四个管理器改成经它读写，四处「清」都改成调它的 `clear(sessionId)`。回滚管理器里那个按域循环的 `clearDomain` 随之消失。核心包里不再有任何地方直接对这个域调 `sessionKkvRepository`。

由此定一条通用规矩，这次先在这两个域上落实：**session kkv 是裸的键值仓库，每个域有一个自己的仓储当主人，裸仓库只许这些仓储碰。** 这次做完、验证过之后再写进持久规则。

## 迁移 `composer-draft-unify-v1`

1. 遍历 `chat_session`，把每行的 `composer_draft_json` 写进该会话的 session kkv（域 `composer`、键 `draft`），`annotates` 补成空数组。列已不存在就跳过。
2. 顺手清掉各会话残留的 `user_vfs_pending` 域。
3. `ALTER TABLE chat_session DROP COLUMN composer_draft_json`。

内存里的批注没有可迁的，升级后第一次打开会话时批注是空的，和现在重启一次一样。

行为变化：

- 存草稿不再经过会话的更新口，**不会再拨动 `updated_at_ms`**，打字不会让会话在列表里往上跳。
- 只删对话（`truncateFrom`）不清文件缓存。它不动文件，缓存仍然是对的；回滚（`rollbackTo`）会改文件，照旧清。旧实现里只删对话也清了缓存，是多做的。
- 切换会话或重启后，输入框第一帧是空的，读到草稿后填上。这是一次 SQLite 单键读取，通常一两毫秒。
- 不做旧版本应用的兼容：删列之后旧版本读到会报缺列，但安卓正式包不允许降级安装，走不到这条路。从备份恢复是「新应用读旧库」，由迁移处理。
- 手动重置常驻工作区，批注草稿保留。

## 手机端跟着改的

桌面端已从本分支移除（保留在 `archive-version-2-beta`），这次只改手机端。

批注服务现在整套是同步的，改成异步之后，调用点加 `await`。现有调用点基本都在事件处理和副作用里，直接加即可。

通知范围：只有批注增删改、清空草稿、回滚重置会通知界面重新读；只存文本不通知。接通知的只有输入框控制器和正文预览面板两处，它们只关心批注，而手机上每敲一个字都会存一次草稿。

- 手机端：`composer-draft.ts`、`annotate-draft` 的仓储与服务两层、`useChatComposerController`、`FileMarkdownPreview`、`useVfsEntryActions` 改调用点。
- `project-composer-status`：现在只剩批注标记这一路（文件标记、用户操作标记早就没了），只把取批注的来源换成新服务。

## 验证

- 真 SQLite：迁移后每个会话 kkv 里的草稿与原来等价，列已删；迁移跑两遍不报错。
- 批注新增后杀进程、重开，批注还在。
- 回滚：撤销发送时批注回到输入框；回滚到其他位置时草稿清空、该会话的文件缓存被清；只删对话时草稿照旧处理、文件缓存不动。
- 手动重置常驻工作区后，批注草稿还在。
- 存草稿不改变会话的 `updated_at_ms`。
- 除迁移本体和迁移测试外，搜不到 `user_vfs_pending`、`SESSION_KKV_COMPOSER_STATUS_DOMAINS`、`chatAnnotateDraftStore`、`composer_draft_json`（迁移必须读写旧列名）。
- 核心包与手机端类型检查；手机端手动走一遍「写批注 → 重启 → 还在」「发消息 → 回滚 → 批注回来」。

## 不在这次范围

- 文件缓存失效的触发点只挪到回滚这一处，其它改文件的路径（置位、压缩等）维持现状。
- `stream_metrics` 等其他会话级状态不动。
