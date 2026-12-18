/**
 * Runtime configuration for LastMileIQ frontend.
 * All requests use relative /api URLs proxied by Vite to http://localhost:8000.
 */
export function readConfig(env = import.meta.env) {
  const requestedDataMode = (env.VITE_DATA_MODE || 'hybrid').trim().toLowerCase();
  const dataMode = requestedDataMode === 'api-only' ? 'api-only' : 'hybrid';

  return {
    apiBase: '/api',
    dataMode,
    defaultSlotCapacity: 8,
  };
}

export const appConfig = readConfig();
