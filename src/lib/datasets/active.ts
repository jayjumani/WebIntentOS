'use client';

import { useEffect, useState } from 'react';

const key = 'webintentos-active-dataset';
const eventName = 'webintentos-active-dataset-changed';
export function setActiveDataset(value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(eventName));
}
export function useActiveDataset() {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    const sync = () => setActive(localStorage.getItem(key) || 'commerce');
    sync();
    window.addEventListener(eventName, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(eventName, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return active;
}
