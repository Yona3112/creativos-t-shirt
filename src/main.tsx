import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

function isChunkError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  return /MIME type|dynamically imported module|module script|ChunkLoadError|Loading chunk/i.test(msg);
}

async function healReloadWithoutWipingData(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* ignore */
  }
  window.location.replace(window.location.pathname + '?v=' + Date.now() + window.location.hash);
}

function triggerSafeChunkHeal(): void {
  try {
    const key = 'cgs_chunk_heal_at';
    const prev = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - prev > 15000) {
      sessionStorage.setItem(key, String(Date.now()));
      void healReloadWithoutWipingData();
    }
  } catch {
    void healReloadWithoutWipingData();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerSafeChunkHeal();
  });
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: unknown }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('Uncaught app error:', error, info);
    if (isChunkError(error)) {
      try {
        const key = 'cgs_chunk_heal_at';
        const prev = Number(sessionStorage.getItem(key) || '0');
        if (Date.now() - prev > 15000) {
          sessionStorage.setItem(key, String(Date.now()));
          void healReloadWithoutWipingData();
        }
      } catch {
        void healReloadWithoutWipingData();
      }
    }
  }

  handleHardReset = () => {
    if (
      window.confirm(
        '¿Estás seguro? Esto borrará los datos locales del navegador para corregir el error. Si tienes respaldo en Firebase, podrás bajarlos después.'
      )
    ) {
      localStorage.clear();
      indexedDB.deleteDatabase('CreativosGiftDB');
      void healReloadWithoutWipingData();
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const isChunk = isChunkError(this.state.error);
    const errMsg = String((this.state.error as any)?.message || this.state.error || 'Error inesperado');
    return (
      <div
        style={{
          padding: 32,
          textAlign: 'center',
          fontFamily: 'sans-serif',
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isChunk ? '#EFF6FF' : '#FEF2F2',
          color: '#111'
        }}
      >
        <h1 style={{ color: isChunk ? '#1D4ED8' : '#DC2626', fontSize: 22, marginBottom: 10, fontWeight: 700 }}>
          {isChunk ? 'Nueva versión disponible' : '¡Algo salió mal!'}
        </h1>
        <p style={{ color: isChunk ? '#1E3A8A' : '#7F1D1D', marginBottom: 20, maxWidth: 420 }}>
          {isChunk
            ? 'El sistema se actualizó en la nube. Toca el botón para cargar la versión más reciente sin borrar ninguno de tus datos.'
            : 'El sistema encontró un error inesperado. Primero intenta recargar sin borrar datos.'}
        </p>
        {!isChunk && (
          <div
            style={{
              background: '#fff',
              padding: 15,
              borderRadius: 8,
              border: '1px solid #FECACA',
              marginBottom: 20,
              maxWidth: 600,
              textAlign: 'left',
              overflow: 'auto',
              maxHeight: 180,
              width: '100%'
            }}
          >
            <code style={{ color: '#B91C1C', fontSize: 12, display: 'block' }}>{errMsg}</code>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%', maxWidth: 340 }}>
          <button
            onClick={() => void healReloadWithoutWipingData()}
            style={{
              padding: '15px 24px',
              background: '#2563EB',
              color: 'white',
              border: 'none',
              borderRadius: 12,
              cursor: 'pointer',
              fontSize: 16,
              fontWeight: 700
            }}
          >
            {isChunk ? '🔄 Actualizar versión (sin borrar datos)' : '🔄 Recargar sin borrar datos'}
          </button>
          {!isChunk && (
            <button
              onClick={this.handleHardReset}
              style={{
                padding: '12px 20px',
                background: '#FEE2E2',
                color: '#991B1B',
                border: '1px solid #FCA5A5',
                borderRadius: 12,
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 700
              }}
            >
              Reiniciar caché local (solo si persiste)
            </button>
          )}
        </div>
      </div>
    );
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>
  );
}
