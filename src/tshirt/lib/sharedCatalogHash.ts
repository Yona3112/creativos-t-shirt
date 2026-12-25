import {
  buildPublicCatalog,
  DEFAULT_CAMPAIGNS,
  parseStorefrontHash,
  resolveCampaignName,
  type SharedCatalogPayload
} from './publicCatalog';
import { getState } from './store';

export function readWebOrderImportHash(): string | null {
  const m = location.hash.match(/pedido=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

function decodeCatalog(token: string): SharedCatalogPayload | null {
  try {
    const b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const parsed = JSON.parse(json) as SharedCatalogPayload;
    if (Array.isArray(parsed.colors) && parsed.colors.length > 0) return parsed;
  } catch {
    /* enlace inválido */
  }
  return null;
}

export function readSharedCatalogHash(): SharedCatalogPayload | null {
  const parsed = parseStorefrontHash(location.hash);
  if (!parsed.isPublic) return null;
  if (parsed.legacyToken) {
    return decodeCatalog(parsed.legacyToken) || buildPublicCatalog(getState());
  }
  const base = buildPublicCatalog(getState());
  if (parsed.campaign) {
    base.activeCampaign =
      resolveCampaignName(parsed.campaign, base.campaigns || DEFAULT_CAMPAIGNS) || parsed.campaign;
    base.lockedCampaign = true;
  } else {
    base.activeCampaign = 'all';
    base.lockedCampaign = false;
  }
  return base;
}
