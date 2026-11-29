export function registerSW(): void {
  if (import.meta.env.PROD && location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('sw register failed', err));
  }
}
