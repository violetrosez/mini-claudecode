import { useState, useCallback } from "react";
import { useApp, useInput, Box, Text } from "ink";
import type Anthropic from "@anthropic-ai/sdk";
import { streamMessage, type StreamEvent } from "../services/api/streaming.js";
import { Spinner } from "./components/Spinner.js";

interface AppProps {
  model: string;
  system?: string;
}

// 对话历史中的一轮
interface Turn {
  id: string;
  role: "user" | "assistant";
  content: string;
  pending?: boolean; // assistant 还在流式
  error?: string;
}

function newId(): string {
  // Node 22+ 自带 globalThis.crypto.randomUUID
  return globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random()}`;
}

export function App({ model, system }: AppProps): React.ReactElement {
  const { exit } = useApp();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || isStreaming) return;

      const userId = newId();
      const assistantId = newId();
      setErrorText(null);

      // 把 user turn 和一个空的 assistant turn 一起推入
      setTurns((prev) => [
        ...prev,
        { id: userId, role: "user", content: trimmed },
        { id: assistantId, role: "assistant", content: "", pending: true },
      ]);
      setInput("");
      setIsStreaming(true);

      // 用闭包里的 turns（旧值，不含刚才推入的两个）拼历史
      const history: Anthropic.MessageParam[] = turns
        .filter((t) => !t.pending && !t.error)
        .map((t) => ({ role: t.role, content: t.content }));
      history.push({ role: "user", content: trimmed });

      const applyAssistant = (patch: Partial<Turn>) => {
        setTurns((prev) =>
          prev.map((t) => (t.id === assistantId ? { ...t, ...patch } : t)),
        );
      };

      try {
        const gen = streamMessage({ model, system, messages: history });
        let buffer = "";

        while (true) {
          const { value, done } = await gen.next();
          if (done) break;
          const ev = value as StreamEvent;
          if (ev.type === "text") {
            buffer += ev.text;
            applyAssistant({ content: buffer });
          } else if (ev.type === "message_done") {
            applyAssistant({ pending: false });
          } else if (ev.type === "error") {
            applyAssistant({ pending: false, error: ev.error.message });
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setErrorText(msg);
        applyAssistant({ pending: false, error: msg });
      } finally {
        setIsStreaming(false);
      }
    },
    [turns, isStreaming, model, system],
  );

  useInput(
    (value, key) => {
      // Ctrl+C 直接退出（按用户决定，不做软取消）
      if (key.ctrl && value === "c") {
        exit();
        return;
      }
      // 流式进行中锁住输入
      if (isStreaming) return;
      if (key.return) {
        void send(input);
        return;
      }
      if (key.backspace || key.delete) {
        setInput((s) => s.slice(0, -1));
        return;
      }
      if (value && !key.ctrl && !key.meta) {
        setInput((s) => s + value);
      }
    },
    // 非 TTY 环境（CI、管道）跳过 raw mode，避免启动崩溃
    { isActive: process.stdin.isTTY === true },
  );

  return (
    <Box flexDirection="column" paddingX={1}>
      {turns.length === 0 && (
        <Text dimColor>Type a message and press Enter. Ctrl+C to exit.</Text>
      )}
      {turns.map((t) => (
        <Box key={t.id} flexDirection="column" marginBottom={1}>
          <Text color={t.role === "user" ? "green" : "cyan"} bold>
            {t.role === "user" ? "You" : "Assistant"}
          </Text>
          {t.error ? (
            <Text color="red">{t.error}</Text>
          ) : t.pending && t.content === "" ? (
            <Text dimColor>…</Text>
          ) : (
            <Text wrap="wrap">{t.content}</Text>
          )}
        </Box>
      ))}
      {isStreaming && <Spinner label="Thinking" />}
      <Box marginTop={1}>
        <Text color="gray">{"> "}</Text>
        <Text>{input}</Text>
        {!isStreaming && <Text color="gray">▎</Text>}
      </Box>
      {errorText && (
        <Box marginTop={1}>
          <Text color="red">{errorText}</Text>
        </Box>
      )}
    </Box>
  );
}
