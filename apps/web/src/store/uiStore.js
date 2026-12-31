import { create } from 'zustand';

let seq = 0;
/** Toasts (visible) + a polite live-region message (screen readers). */
export const useUiStore = create((set) => ({
  toasts: [],
  announcement: '',
  toast: (t) => {
    const id = ++seq;
    set((s) => ({ toasts: [...s.toasts, { id, kind: 'info', ...t }] }));
    return id;
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  // A trailing non-breaking space alternates so repeating the same message is still announced.
  announce: (message) => set((s) => ({ announcement: s.announcement.endsWith('\u00a0') ? message : `${message}\u00a0` })),
  clear: () => set({ toasts: [], announcement: '' }),
}));
