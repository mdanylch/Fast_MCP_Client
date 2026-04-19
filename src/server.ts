import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';

import {
  ensureMcpConnected,
  getMcpServerUrlString,
  isApiKeyConfigured,
  isMcpConnected,
  resetMcpConnection
} from './mcpClient.js';
import { runAgentTurn } from './openaiChat.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MAX_MESSAGES = 40;
const conversations = new Map<string, ChatCompletionMessageParam[]>();

function getHistory(id: string): ChatCompletionMessageParam[] {
  let h = conversations.get(id);
  if (!h) {
    h = [];
    conversations.set(id, h);
  }
  return h;
}

function trimHistory(h: ChatCompletionMessageParam[]): void {
  while (h.length > MAX_MESSAGES) {
    h.shift();
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '512kb' }));

const apiLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/', apiLimiter);

const publicDir = join(__dirname, '..', 'public');
app.use(express.static(publicDir));

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    mcpConnected: isMcpConnected(),
    mcpUrl: getMcpServerUrlString(),
    apiKeyConfigured: isApiKeyConfigured()
  });
});

app.get('/api/mcp/status', async (_req, res) => {
  try {
    const client = await ensureMcpConnected();
    const tools = await client.listTools();
    res.json({
      connected: true,
      url: getMcpServerUrlString(),
      apiKeyConfigured: isApiKeyConfigured(),
      toolCount: tools.tools.length,
      tools: tools.tools.map((t) => ({
        name: t.name,
        description: t.description ?? null
      }))
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    res.status(503).json({
      connected: false,
      url: getMcpServerUrlString(),
      apiKeyConfigured: isApiKeyConfigured(),
      error: msg
    });
  }
});

app.post('/api/mcp/reconnect', async (_req, res) => {
  try {
    await resetMcpConnection();
    const client = await ensureMcpConnected();
    const tools = await client.listTools();
    res.json({
      ok: true,
      apiKeyConfigured: isApiKeyConfigured(),
      toolCount: tools.tools.length,
      tools: tools.tools.map((t) => ({
        name: t.name,
        description: t.description ?? null
      }))
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    res.status(503).json({
      ok: false,
      error: msg,
      apiKeyConfigured: isApiKeyConfigured()
    });
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const body = req.body as { message?: string; conversationId?: string };
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'message is required' });
      return;
    }

    const conversationId =
      typeof body.conversationId === 'string' && body.conversationId.length > 0
        ? body.conversationId
        : 'default';

    const history = getHistory(conversationId);
    const reply = await runAgentTurn(history, message);

    history.push({ role: 'user', content: message });
    history.push({ role: 'assistant', content: reply.content });
    trimHistory(history);

    res.json({
      reply: reply.content,
      toolCalls: reply.toolCallsSummary,
      conversationId
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    console.error('[chat]', e);
    res.status(500).json({ error: msg });
  }
});

app.post('/api/chat/clear', (req, res) => {
  const body = req.body as { conversationId?: string };
  const conversationId =
    typeof body.conversationId === 'string' && body.conversationId.length > 0
      ? body.conversationId
      : 'default';
  conversations.delete(conversationId);
  res.json({ ok: true });
});

const port = Number.parseInt(process.env.PORT ?? '8080', 10);

app.listen(port, '0.0.0.0', () => {
  console.log(`Listening on 0.0.0.0:${port}`);
  console.log(`MCP_SERVER_URL=${getMcpServerUrlString()}`);
});
