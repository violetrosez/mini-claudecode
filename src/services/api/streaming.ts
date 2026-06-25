import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicClient } from "../../core/index.js";
import type {
  AssistantMessage,
  ContentBlock,
  TextBlock,
} from "../../types/message.js";

export interface StreamRequestParams {
  model?: string;
  maxTokens?: number;
  messages: Anthropic.MessageParam[];
  system?: string;
}

export type StreamEvent =
  | StreamTextEvent // 文字增量
  | StreamToolUseStartEvent // 工具调用开始
  | StreamToolUseInputEvent // 工具参数 JSON 碎片
  | StreamMessageStartEvent // 消息开始
  | StreamMessageDoneEvent // 消息结束（含 usage）
  | StreamErrorEvent; // 错误

export interface StreamTextEvent {
  type: "text";
  text: string;
}

export interface StreamToolUseStartEvent {
  type: "tool_use_start";
  id: string;
  name: string;
}

export interface StreamToolUseInputEvent {
  type: "tool_use_input";
  input: string;
}

export interface StreamMessageStartEvent {
  type: "message_start";
  messageId: string;
}

export interface StreamMessageDoneEvent {
  type: "message_done";
  stopReason: string;
  usage: Usage;
}

export interface StreamErrorEvent {
  type: "error";
  error: Error;
}

export interface StreamResult {
  assistantMessage: AssistantMessage;
  usage: Usage;
  stopReason: string;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
}

export async function* streamMessage(
  params: StreamRequestParams
): AsyncGenerator<StreamEvent, StreamResult> {
  const client = getAnthropicClient();

  const stream = client.messages.stream({
    model: params.model ?? process.env.MODEL ?? "MiniMax-M3",
    max_tokens: params.maxTokens ?? 8096,
    messages: params.messages,
    ...(params.system && { system: params.system }),
  });

  const contentBlocks: ContentBlock[] = [];
  let currentToolInputJson = "";
  const usage: Usage = { input_tokens: 0, output_tokens: 0 };
  let stopReason = "";

  for await (const event of stream) {
    switch (event.type) {
      case "message_start":
        usage.input_tokens = event.message.usage.input_tokens;
        yield { type: "message_start", messageId: event.message.id };
        break;

      case "content_block_start":
        if (event.content_block.type === "text") {
          contentBlocks[event.index] = { type: "text", text: "" };
        } else if (event.content_block.type === "tool_use") {
          const b = event.content_block;
          contentBlocks[event.index] = {
            type: "tool_use",
            id: b.id,
            name: b.name,
            input: {},
          };
          currentToolInputJson = "";
          yield { type: "tool_use_start", id: b.id, name: b.name };
        }
        break;

      case "content_block_delta":
        if (event.delta.type === "text_delta") {
          (contentBlocks[event.index] as TextBlock).text += event.delta.text;
          yield { type: "text", text: event.delta.text };
        } else if (event.delta.type === "input_json_delta") {
          currentToolInputJson += event.delta.partial_json;
        }
        break;

      case "content_block_stop":
        // 工具参数的 JSON 是碎片化到达的，在 block 结束时才能 parse
        const block = contentBlocks[event.index];
        if (block?.type === "tool_use" && currentToolInputJson) {
          block.input = JSON.parse(currentToolInputJson);
          currentToolInputJson = "";
        }
        break;

      case "message_delta":
        usage.output_tokens = event.usage.output_tokens;
        stopReason = event.delta.stop_reason ?? "";
        break;

      case "message_stop":
        yield { type: "message_done", stopReason, usage };
        break;
    }
  }

  return {
    assistantMessage: { role: "assistant", content: contentBlocks },
    usage,
    stopReason,
  };
}
