import { create } from 'zustand';

/** Connection state + admin broadcasts. status: offline | connecting | live | reconnecting */
export const useRealtimeStore = create((set) => ({
  status: 'offline',
  broadcasts: [],
  setStatus: (status) => set({ status }),
  addBroadcast: (b) => set((s) => (s.broadcasts.some((x) => x.seq === b.seq) ? s : { broadcasts: [b, ...s.broadcasts].slice(0, 20) })),
  dismissBroadcast: (seq) => set((s) => ({ broadcasts: s.broadcasts.filter((b) => b.seq !== seq) })),
  reset: () => set({ status: 'offline', broadcasts: [] }),
}));
