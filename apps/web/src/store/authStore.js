import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const MANAGER_ROLES = ['admin', 'outlet_manager']; // may create boards and change WIP limits

export const useAuthStore = create(
  persist(
    (set) => ({
      token: null,
      user: null,
      setSession: ({ token, user }) => set({ token, user }),
      logout: () => set({ token: null, user: null }),
    }),
    { name: 'clinic-flow-auth' },
  ),
);

export const useCanManage = () => useAuthStore((s) => Boolean(s.user && MANAGER_ROLES.includes(s.user.role)));
