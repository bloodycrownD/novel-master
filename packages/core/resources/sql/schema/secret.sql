-- secret 表 DDL：密钥的密文。ref 是密钥的名字（如 provider/<id>/apiKey），ciphertext 是一段文本，
-- algo 说明这一行是用哪种方式加密的（取值范围由代码检查，不写进表）。

CREATE TABLE IF NOT EXISTS secret (
  ref TEXT NOT NULL PRIMARY KEY,
  ciphertext TEXT NOT NULL,
  algo TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
