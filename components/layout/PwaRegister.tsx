'use client';

import { useEffect } from 'react';

export function PwaRegister() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const enablePwa = process.env.NEXT_PUBLIC_ENABLE_PWA === 'true';

    // Default behavior: disable SW to avoid stale chunk/cache hangs.
    if (!enablePwa) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          void registration.unregister();
        }
      });
      void caches.keys().then((keys) => {
        for (const key of keys) {
          void caches.delete(key);
        }
      });
      return;
    }

    void navigator.serviceWorker.register('/sw.js').then((registration) => {
      void registration.update();
    });
  }, []);

  return null;
}
