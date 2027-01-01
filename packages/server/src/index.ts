// Bug Replay LLM proxy. The OpenRouter key lives in .env and never reaches the browser.
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { OpenRouterProvider } from './llm/openrouter.ts';
import type { LlmProvider } from './llm/provider.ts';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

/** The single place that decides which LLM provider is used. */
function createProvider(): LlmProvider | null {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  return new OpenRouterProvider({
    apiKey,
    model: process.env.OPENROUTER_MODEL?.trim() || undefined,
    referer: process.env.APP_URL ?? 'http://localhost:5173',
  });
}

const provider = createProvider();
const port = Number(process.env.API_PORT ?? 8787);
createApp(provider).listen(port, () => {
  console.log(
    `Bug Replay server on http://localhost:${port} — ${provider ? `AI explanations via OpenRouter (${provider.model})` : 'no OPENROUTER_API_KEY: template explanations only'}`,
  );
});
