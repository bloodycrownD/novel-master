import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import type { ContentBlock } from "../../../src/api/model/message/content-block.js";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import { AnthropicMapper } from "../../../src/internal/domain/component/llm/anthropic/anthropic-content-mapper.js";
import { GeminiMapper } from "../../../src/internal/domain/component/llm/gemini/gemini-content-mapper.js";
import { OpenaiContentMapper } from "../../../src/internal/domain/component/llm/openai/openai-content-mapper.js";
import { unwrap } from "../../helpers/result-unwrap.js";

/**
 * T-AD1：三家适配器出站请求体与改动前逐字节一致。
 *
 * 期望样本由改动前的 mapper 逻辑对等价旧形状输入生成，不是手写的；
 * 断言新 mapper 对等价新形状块的输出与样本的 JSON 序列化逐字节相等。
 */
type Vendor = "anthropic" | "openai" | "gemini";

function msg(role: string, blocks: ContentBlock[]): NovelMasterChatMessage {
    return { id: "m", sessionId: "s", seq: 0, role, content: { blocks }, provider: null, createdAtMs: 0, hidden: false };
}

const CASES: Record<string, NovelMasterChatMessage[]> = {
    "text-only": [msg("user", [{ type: "text", text: "你好" }]), msg("assistant", [{ type: "text", text: "你好呀" }]), msg("user", [{ type: "text", text: "再说一遍" }])],
    "thinking-tool-roundtrip": [
        msg("user", [{ type: "text", text: "读取 a.txt" }]),
        msg("assistant", [
            { type: "thinking", text: "让我看看", signature: "sig-think-1" },
            { type: "text", text: "我来读一下。" },
            { type: "tool_use", id: "call_1", name: "read", input: { path: "a.txt" }, signature: "sig-tool-1" },
        ]),
        msg("user", [{ type: "tool_result", toolUseId: "call_1", tool: "read", result: Result.ok({ content: "第一行\n第二行", offset: 1, totalLines: 2, returnedLines: 2 }) }]),
    ],
    "tool-result-object": [
        msg("assistant", [{ type: "tool_use", id: "call_2", name: "custom", input: { key: "x" } }]),
        msg("user", [{ type: "tool_result", toolUseId: "call_2", tool: "custom", result: Result.ok({ foo: "bar", count: 2 }) }]),
    ],
    "tool-result-failure": [
        msg("assistant", [{ type: "tool_use", id: "call_3", name: "read", input: { path: "missing.txt" } }]),
        msg("user", [{ type: "tool_result", toolUseId: "call_3", tool: "read", result: Result.err(new AppError("TOOL_FAILED", { toolName: "read", detail: "file not found" })) }]),
    ],
    "redacted-thinking": [
        msg("user", [{ type: "text", text: "继续" }]),
        msg("assistant", [{ type: "redacted_thinking", data: "opaque-redacted" }, { type: "text", text: "好的。" }]),
    ],
};

const EXPECTED_OUTBOUND: Record<string, Record<Vendor, unknown>> = {
  "text-only": {
    "anthropic": [
      {
        "role": "user",
        "content": [
          {
            "type": "text",
            "text": "你好"
          }
        ]
      },
      {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "你好呀"
          }
        ]
      },
      {
        "role": "user",
        "content": [
          {
            "type": "text",
            "text": "再说一遍"
          }
        ]
      }
    ],
    "openai": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "你好" }
        ]
      },
      {
        "role": "assistant",
        "content": [
          { "type": "text", "text": "你好呀" }
        ]
      },
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "再说一遍" }
        ]
      }
    ],
    "gemini": [
      {
        "role": "user",
        "parts": [
          {
            "text": "你好"
          }
        ]
      },
      {
        "role": "model",
        "parts": [
          {
            "text": "你好呀"
          }
        ]
      },
      {
        "role": "user",
        "parts": [
          {
            "text": "再说一遍"
          }
        ]
      }
    ]
  },
  "thinking-tool-roundtrip": {
    "anthropic": [
      {
        "role": "user",
        "content": [
          {
            "type": "text",
            "text": "读取 a.txt"
          }
        ]
      },
      {
        "role": "assistant",
        "content": [
          {
            "type": "thinking",
            "thinking": "让我看看",
            "signature": "sig-think-1"
          },
          {
            "type": "text",
            "text": "我来读一下。"
          },
          {
            "type": "tool_use",
            "id": "call_1",
            "name": "read",
            "input": {
              "path": "a.txt"
            }
          }
        ]
      },
      {
        "role": "user",
        "content": [
          {
            "type": "tool_result",
            "tool_use_id": "call_1",
            "content": "     1|第一行\n     2|第二行"
          }
        ]
      }
    ],
    "openai": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "读取 a.txt" }
        ]
      },
      {
        "role": "assistant",
        "content": [
          { "type": "text", "text": "我来读一下。" }
        ]
        "tool_calls": [
          {
            "id": "call_1",
            "type": "function",
            "function": {
              "name": "read",
              "arguments": "{\"path\":\"a.txt\"}"
            }
          }
        ],
        "reasoning_content": "让我看看"
      },
      {
        "role": "tool",
        "tool_call_id": "call_1",
        "content": "     1|第一行\n     2|第二行"
      }
    ],
    "gemini": [
      {
        "role": "user",
        "parts": [
          {
            "text": "读取 a.txt"
          }
        ]
      },
      {
        "role": "model",
        "parts": [
          {
            "text": "让我看看",
            "thought": true,
            "thought_signature": "sig-think-1"
          },
          {
            "text": "我来读一下。"
          },
          {
            "functionCall": {
              "name": "read",
              "args": {
                "path": "a.txt"
              },
              "id": "call_1"
            },
            "thought_signature": "sig-tool-1"
          }
        ]
      },
      {
        "role": "user",
        "parts": [
          {
            "functionResponse": {
              "name": "read",
              "response": {
                "output": "     1|第一行\n     2|第二行"
              },
              "id": "call_1"
            }
          }
        ]
      }
    ]
  },
  "tool-result-object": {
    "anthropic": [
      {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "call_2",
            "name": "custom",
            "input": {
              "key": "x"
            }
          }
        ]
      },
      {
        "role": "user",
        "content": [
          {
            "type": "tool_result",
            "tool_use_id": "call_2",
            "content": "{\n  \"foo\": \"bar\",\n  \"count\": 2\n}"
          }
        ]
      }
    ],
    "openai": [
      {
        "role": "assistant",
        "content": null,
        "tool_calls": [
          {
            "id": "call_2",
            "type": "function",
            "function": {
              "name": "custom",
              "arguments": "{\"key\":\"x\"}"
            }
          }
        ],
      },
      {
        "role": "tool",
        "tool_call_id": "call_2",
        "content": "{\n  \"foo\": \"bar\",\n  \"count\": 2\n}"
      }
    ],
    "gemini": [
      {
        "role": "model",
        "parts": [
          {
            "functionCall": {
              "name": "custom",
              "args": {
                "key": "x"
              },
              "id": "call_2"
            }
          }
        ]
      },
      {
        "role": "user",
        "parts": [
          {
            "functionResponse": {
              "name": "custom",
              "response": {
                "output": "{\n  \"foo\": \"bar\",\n  \"count\": 2\n}"
              },
              "id": "call_2"
            }
          }
        ]
      }
    ]
  },
  "tool-result-failure": {
    "anthropic": [
      {
        "role": "assistant",
        "content": [
          {
            "type": "tool_use",
            "id": "call_3",
            "name": "read",
            "input": {
              "path": "missing.txt"
            }
          }
        ]
      },
      {
        "role": "user",
        "content": [
          {
            "type": "tool_result",
            "tool_use_id": "call_3",
            "content": "Error: file not found"
          }
        ]
      }
    ],
    "openai": [
      {
        "role": "assistant",
        "content": null,
        "tool_calls": [
          {
            "id": "call_3",
            "type": "function",
            "function": {
              "name": "read",
              "arguments": "{\"path\":\"missing.txt\"}"
            }
          }
        ],
      },
      {
        "role": "tool",
        "tool_call_id": "call_3",
        "content": "Error: file not found"
      }
    ],
    "gemini": [
      {
        "role": "model",
        "parts": [
          {
            "functionCall": {
              "name": "read",
              "args": {
                "path": "missing.txt"
              },
              "id": "call_3"
            }
          }
        ]
      },
      {
        "role": "user",
        "parts": [
          {
            "functionResponse": {
              "name": "read",
              "response": {
                "output": "Error: file not found"
              },
              "id": "call_3"
            }
          }
        ]
      }
    ]
  },
  "redacted-thinking": {
    "anthropic": [
      {
        "role": "user",
        "content": [
          {
            "type": "text",
            "text": "继续"
          }
        ]
      },
      {
        "role": "assistant",
        "content": [
          {
            "type": "redacted_thinking",
            "data": "opaque-redacted"
          },
          {
            "type": "text",
            "text": "好的。"
          }
        ]
      }
    ],
    "openai": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "继续" }
        ]
      },
      {
        "role": "assistant",
        "content": [
          { "type": "text", "text": "好的。" }
        ]
      }
    ],
    "gemini": [
      {
        "role": "user",
        "parts": [
          {
            "text": "继续"
          }
        ]
      },
      {
        "role": "model",
        "parts": [
          {
            "text": "好的。"
          }
        ]
      }
    ]
  }
};

describe("outbound request body parity (T-AD1)", () => {
    for (const [name, messages] of Object.entries(CASES)) {
        it(`${name}：anthropic 出站与旧逻辑逐字节一致`, () => {
            const expected = EXPECTED_OUTBOUND[name]!.anthropic;
            assert.equal(JSON.stringify(AnthropicMapper.chatMessagesTo(messages)), JSON.stringify(expected));
        });
        it(`${name}：openai 出站与旧逻辑逐字节一致`, () => {
            const expected = EXPECTED_OUTBOUND[name]!.openai;
            assert.equal(JSON.stringify(unwrap(OpenaiContentMapper.chatMessagesTo(messages))), JSON.stringify(expected));
        });
        it(`${name}：gemini 出站与旧逻辑逐字节一致`, () => {
            const expected = EXPECTED_OUTBOUND[name]!.gemini;
            assert.equal(JSON.stringify(unwrap(GeminiMapper.chatMessagesToContents(messages))), JSON.stringify(expected));
        });
    }
});
