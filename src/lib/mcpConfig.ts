/**
 * Configuración local de conexión MCP para Agentes IA.
 * El token se guarda únicamente en el navegador del administrador (`localStorage`)
 * y nunca se publica en la vitrina pública (#tienda) ni en Firestore.
 */

export interface McpClientSettings {
  token: string;
  serverUrl: string;
  createdAt: number;
}

const LS_MCP_CFG = 'cgs_mcp_config_v1';

export function generateBrowserMcpToken(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `cgs_mcp_${hex}`;
}

export function getMcpClientSettings(defaultToken?: string): McpClientSettings {
  try {
    const raw = localStorage.getItem(LS_MCP_CFG);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<McpClientSettings>;
      if (parsed && typeof parsed.token === 'string' && parsed.token.trim().length >= 12) {
        return {
          token: parsed.token.trim(),
          serverUrl: (parsed.serverUrl || 'http://localhost:8787').trim().replace(/\/+$/, ''),
          createdAt: Number(parsed.createdAt) || Date.now()
        };
      }
    }
  } catch {
    /* ignorar */
  }
  const fresh: McpClientSettings = {
    token: (defaultToken && defaultToken.trim()) || generateBrowserMcpToken(),
    serverUrl: 'http://localhost:8787',
    createdAt: Date.now()
  };
  saveMcpClientSettings(fresh);
  return fresh;
}

export function saveMcpClientSettings(cfg: McpClientSettings): void {
  try {
    localStorage.setItem(
      LS_MCP_CFG,
      JSON.stringify({
        token: cfg.token.trim(),
        serverUrl: (cfg.serverUrl || 'http://localhost:8787').trim().replace(/\/+$/, ''),
        createdAt: cfg.createdAt || Date.now()
      })
    );
  } catch {
    /* ignorar */
  }
}

export function rotateBrowserMcpToken(currentUrl?: string): McpClientSettings {
  const next: McpClientSettings = {
    token: generateBrowserMcpToken(),
    serverUrl: (currentUrl || getMcpClientSettings().serverUrl || 'http://localhost:8787')
      .trim()
      .replace(/\/+$/, ''),
    createdAt: Date.now()
  };
  saveMcpClientSettings(next);
  return next;
}

export function buildMcpHttpSnippet(cfg: McpClientSettings): string {
  return JSON.stringify(
    {
      mcpServers: {
        'creativos-pos': {
          url: `${cfg.serverUrl.replace(/\/+$/, '')}/mcp`,
          headers: {
            Authorization: `Bearer ${cfg.token}`
          }
        }
      }
    },
    null,
    2
  );
}

export function buildMcpStartCommand(cfg: McpClientSettings): string {
  return `MCP_TOKEN="${cfg.token}" npm run mcp:http`;
}
