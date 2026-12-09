import { resolveLlmConfig, type LlmConfig } from "./config";
import { callProvider } from "./loop";

interface OpenAiResponse {
  choices?: { message?: { content?: string | null } }[];
}
interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
}

/**
 * One prompt in, text out, with the server's default model and no tools. For background jobs
 * (the morning briefing) rather than the chat. Returns null when no model is configured.
 */
export async function completeText(system: string, user: string, config: LlmConfig = resolveLlmConfig(process.env)): Promise<string | null> {
  if (config.provider === "mock" || !config.apiKey) return null;
  if (config.provider === "google") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`;
    const data = await callProvider<GeminiResponse>("Gemini API", url, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      // Thinking models spend output tokens on thoughts first, so leave room for them.
      generationConfig: { temperature: 0.4, maxOutputTokens: 2048 },
    }, { "x-goog-api-key": config.apiKey });
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    return parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim() || null;
  }
  if (!config.baseUrl) return null;
  const data = await callProvider<OpenAiResponse>(`LLM provider (${config.provider}, ${config.model})`, config.baseUrl, {
    model: config.model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.4,
    max_tokens: 400,
    ...config.requestOptions,
  }, { Authorization: `Bearer ${config.apiKey}` });
  return data.choices?.[0]?.message?.content?.trim() || null;
}
