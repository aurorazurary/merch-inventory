import { useEffect } from 'react';
import { useStore } from './store';

/** Dots or plain paper behind everything ('stickers' from older versions counts as dots). */
export function useApplyLook() {
  const plain = useStore().settings.look.pattern === 'none';
  useEffect(() => {
    document.documentElement.dataset.paper = plain ? 'none' : 'dots';
    if (plain) document.documentElement.style.setProperty('--paper-image', 'none');
    else document.documentElement.style.removeProperty('--paper-image');
  }, [plain]);
}
