import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
dotenv.config();

export const DEFAULT_MODEL = process.env.MODEL || "MiniMax-M3";
export const DEFAULT_MAX_TOKENS = 8096;

let clientInstance: Anthropic | null = null;

export function getAnthropicClient(options?: {
  apiKey?: string;
  baseURL?: string;
}): Anthropic {
  if (clientInstance && !options) {
    return clientInstance;
  }

  const client = new Anthropic({
    apiKey: options?.apiKey ?? process.env.API_KEY,
    baseURL: options?.baseURL ?? process.env.BASE_URL,
  });

  if (!options) {
    clientInstance = client;
  }

  return client;
}
