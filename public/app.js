const messagesEl = document.getElementById('messages');
const form = document.getElementById('chat-form');
const input = document.getElementById('input');
const sendBtn = document.getElementById('send');
const mcpPill = document.getElementById('mcp-pill');
const btnTools = document.getElementById('btn-tools');
const btnReconnect = document.getElementById('btn-reconnect');
const btnClear = document.getElementById('btn-clear');
const toolsDialog = document.getElementById('tools-dialog');
const toolsDialogList = document.getElementById('tools-dialog-list');

let conversationId = crypto.randomUUID();
let cachedTools = [];

function bubble(role, text, meta) {
  const wrap = document.createElement('div');
  wrap.className = `bubble ${role}`;
  if (meta) {
    const m = document.createElement('div');
    m.className = 'bubble-meta';
    m.textContent = meta;
    wrap.appendChild(m);
  }
  const t = document.createElement('div');
  t.textContent = text;
  wrap.appendChild(t);
  messagesEl.appendChild(wrap);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function refreshMcpStatus() {
  mcpPill.textContent = 'MCP: …';
  mcpPill.className = 'pill pill-unknown';
  btnTools.disabled = true;
  try {
    const r = await fetch('/api/mcp/status');
    const data = await r.json();
    if (data.connected) {
      const keyHint = data.apiKeyConfigured ? ' · key' : '';
      mcpPill.textContent = `MCP: connected (${data.toolCount} tools)${keyHint}`;
      mcpPill.className = 'pill pill-ok';
      mcpPill.title = data.apiKeyConfigured
        ? 'API key is configured on the server (API_KEY)'
        : 'No API_KEY set on server (add if your gateway requires it)';
      btnTools.disabled = false;
      cachedTools = data.tools || [];
      renderToolsDialog();
    } else {
      mcpPill.textContent = `MCP: error`;
      mcpPill.className = 'pill pill-bad';
      mcpPill.title = [data.error, data.apiKeyConfigured ? 'key set' : 'no key']
        .filter(Boolean)
        .join(' · ');
    }
  } catch (e) {
    mcpPill.textContent = 'MCP: unreachable';
    mcpPill.className = 'pill pill-bad';
    mcpPill.title = String(e);
  }
}

function renderToolsDialog() {
  toolsDialogList.innerHTML = '';
  for (const t of cachedTools) {
    const li = document.createElement('li');
    li.innerHTML = `<strong>${escapeHtml(t.name)}</strong>${
      t.description ? ` — ${escapeHtml(t.description)}` : ''
    }`;
    toolsDialogList.appendChild(li);
  }
}

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;

  input.value = '';
  bubble('user', text);
  sendBtn.disabled = true;

  try {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, conversationId })
    });
    const data = await r.json();
    if (!r.ok) {
      bubble('assistant', data.error || 'Request failed', 'Error');
      return;
    }
    const meta =
      data.toolCalls?.length > 0
        ? `Tools: ${data.toolCalls.map((x) => x.name).join(', ')}`
        : null;
    bubble('assistant', data.reply, meta);
  } catch (err) {
    bubble('assistant', String(err), 'Error');
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
});

btnReconnect.addEventListener('click', async () => {
  btnReconnect.disabled = true;
  try {
    const r = await fetch('/api/mcp/reconnect', { method: 'POST' });
    const data = await r.json();
    if (!r.ok) {
      bubble('assistant', data.error || 'Reconnect failed', 'MCP');
    } else {
      bubble('assistant', `MCP reconnected. ${data.toolCount} tools available.`, 'MCP');
    }
  } catch (e) {
    bubble('assistant', String(e), 'MCP');
  } finally {
    btnReconnect.disabled = false;
    await refreshMcpStatus();
  }
});

btnClear.addEventListener('click', async () => {
  const previousId = conversationId;
  await fetch('/api/chat/clear', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: previousId })
  });
  conversationId = crypto.randomUUID();
  messagesEl.innerHTML = '';
  bubble('assistant', 'New conversation started.', 'System');
});

btnTools.addEventListener('click', () => {
  if (toolsDialog.open) {
    toolsDialog.close();
  } else {
    toolsDialog.showModal();
  }
});

toolsDialog.addEventListener('click', (e) => {
  if (e.target === toolsDialog) {
    toolsDialog.close();
  }
});

toolsDialog.querySelector('[data-close]')?.addEventListener('click', () => {
  toolsDialog.close();
});

refreshMcpStatus();
input.focus();
