import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * Remote FastMCP servers typically expose Streamable HTTP at `/mcp` (FastMCP default).
 * If your server uses a custom path, set `MCP_SERVER_URL` to the full MCP endpoint URL.
 */
const DEFAULT_MCP_URL =
  'https://y4drgmvgpb.us-east-1.awsapprunner.com/mcp';

let client: Client | null = null;
let transport: StreamableHTTPClientTransport | null = null;
let connectPromise: Promise<void> | null = null;

function getMcpUrl(): URL {
  const raw = process.env.MCP_SERVER_URL?.trim() || DEFAULT_MCP_URL;
  return new URL(raw);
}

export function getMcpServerUrlString(): string {
  return getMcpUrl().toString();
}

export async function ensureMcpConnected(): Promise<Client> {
  if (client) {
    return client;
  }
  if (connectPromise) {
    await connectPromise;
    if (client) {
      return client;
    }
    throw new Error('MCP connection failed');
  }

  connectPromise = (async () => {
    const url = getMcpUrl();
    const c = new Client(
      { name: 'fast-mcp-client', version: '1.0.0' },
      { capabilities: {} }
    );
    c.onerror = (err) => {
      console.error('[MCP client error]', err);
    };

    const sessionId = transport?.sessionId;
    const t = new StreamableHTTPClientTransport(url, {
      sessionId
    });

    await c.connect(t);
    client = c;
    transport = t;
  })();

  try {
    await connectPromise;
  } finally {
    connectPromise = null;
  }

  if (!client) {
    throw new Error('MCP client not initialized');
  }
  return client;
}

export async function disconnectMcp(): Promise<void> {
  try {
    if (transport) {
      await transport.close();
    }
  } catch (e) {
    console.error('[MCP disconnect]', e);
  } finally {
    client = null;
    transport = null;
  }
}

export function isMcpConnected(): boolean {
  return client !== null;
}

export async function resetMcpConnection(): Promise<void> {
  await disconnectMcp();
  await ensureMcpConnected();
}
