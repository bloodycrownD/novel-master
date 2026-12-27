-- Checkpoint record SQLite DDL（紧凑记录形态）。
-- 检查点采用「消息行上的指针 + 去重的快照本体」：`chat_message.checkpoint_record_hash`
-- 指向 `checkpoint_record.record_hash`；payload 为 \x1E 分隔条目、每条目 version\x1F
-- 相对路径、按路径排序，同一棵树只存一份记录。
-- 旧版独立的指针锚点表由 chat-message-checkpoint-record-hash-v1 迁移并入消息行后删除。

CREATE TABLE IF NOT EXISTS checkpoint_record (
  record_hash TEXT PRIMARY KEY,   -- 只对 payload 计算，不含任何会话标识
  payload TEXT NOT NULL,          -- 紧凑串：\x1E 分隔条目，每条目 version\x1F相对路径，按路径排序
  snapshot_version TEXT NOT NULL DEFAULT ''  -- 记这份快照时工作区里最大的版本号；回滚就是删掉比它新的版本
);
