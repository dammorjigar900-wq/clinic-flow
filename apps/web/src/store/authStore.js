import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const MANAGER_ROLES = ['admin', 'outlet_manager']; // may create boards and change WIP limits

export const useAuthStore = create(
  persist(
    (set) => ({
      token: null,
      user: null,
      setSession: ({ token, user }) => set({ token, user }),
      logout: () => { globalThis.caches?.delete('api-v1'); set({ token: null, user: null }); }, // no cached data for the next user
    }),
    { name: 'clinic-flow-auth' },
  ),
);

export const useCanManage = () => useAuthStore((s) => Boolean(s.user && MANAGER_ROLES.includes(s.user.role)));
