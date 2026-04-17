import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool
} from 'openai/resources/chat/completions';
import { ensureMcpConnected } from './mcpClient.js';

const MAX_TOOL_ROUNDS = 16;

function getModel(): string {
  return process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
}

function getOpenAI(): OpenAI {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: key });
}

function mcpToolToOpenAI(t: {
  name: string;
  description?: string;
  inputSchema: { type?: string; properties?: Record<string, unknown>; required?: string[] };
}): ChatCompletionTool {
  return {
    type: 'function',
    function: {
      name: t.name,
      description: t.description ?? `MCP tool: ${t.name}`,
      parameters: {
        type: 'object',
        properties: t.inputSchema.properties ?? {},
        ...(t.inputSchema.required?.length
          ? { required: t.inputSchema.required }
          : {})
      }
    }
  };
}

function formatToolResultContent(result: unknown): string {
  const r = result as {
    isError?: boolean;
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    toolResult?: unknown;
  };
  if (r.structuredContent && Object.keys(r.structuredContent).length > 0) {
    return JSON.stringify(r.structuredContent, null, 2);
  }
  if (r.toolResult !== undefined) {
    return JSON.stringify(r.toolResult, null, 2);
  }
  const blocks = r.content ?? [];
  const text = blocks
    .map((b) => {
      if (b.type === 'text' && b.text !== undefined) {
        return b.text;
      }
      return JSON.stringify(b);
    })
    .join('\n');
  if (r.isError) {
    return JSON.stringify({ isError: true, content: text || '(empty)' });
  }
  return text || JSON.stringify(result);
}

export type ChatReply = {
  role: 'assistant';
  content: string;
  toolCallsSummary: Array<{ name: string; ok: boolean }>;
};

export async function runAgentTurn(
  history: ChatCompletionMessageParam[],
  userMessage: string
): Promise<ChatReply> {
  const mcp = await ensureMcpConnected();
  const toolsList = await mcp.listTools();
  const tools: ChatCompletionTool[] = toolsList.tools.map(mcpToolToOpenAI);

  const messages: ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        'You are a helpful assistant with access to tools from an MCP server. ' +
        'Use tools when they help answer the user. ' +
        'After tool results, give a concise, clear reply to the user.'
    },
    ...history,
    { role: 'user', content: userMessage }
  ];

  const openai = getOpenAI();
  const model = getModel();
  const toolCallsSummary: Array<{ name: string; ok: boolean }> = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const completion = await openai.chat.completions.create({
      model,
      messages,
      tools: tools.length ? tools : undefined,
      tool_choice: tools.length ? 'auto' : undefined
    });

    const choice = completion.choices[0];
    if (!choice?.message) {
      throw new Error('No message in OpenAI response');
    }

    const msg = choice.message;
    messages.push(msg);

    if (choice.finish_reason === 'tool_calls' && msg.tool_calls?.length) {
      for (const tc of msg.tool_calls) {
        if (tc.type !== 'function') {
          continue;
        }
        const name = tc.function.name;
        let args: Record<string, unknown> = {};
        try {
          args = tc.function.arguments
            ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
            : {};
        } catch {
          args = {};
        }
        try {
          const result = await mcp.callTool({ name, arguments: args });
          const textOut = formatToolResultContent(result);
          toolCallsSummary.push({
            name,
            ok: !(result as { isError?: boolean }).isError
          });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: textOut
          });
        } catch (e) {
          const errText =
            e instanceof Error ? e.message : 'Unknown error calling tool';
          toolCallsSummary.push({ name, ok: false });
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ error: errText })
          });
        }
      }
      continue;
    }

    const text = msg.content?.trim() || '';
    return {
      role: 'assistant',
      content: text || '(no text response)',
      toolCallsSummary
    };
  }

  throw new Error(`Stopped after ${MAX_TOOL_ROUNDS} tool rounds (safety limit)`);
}
