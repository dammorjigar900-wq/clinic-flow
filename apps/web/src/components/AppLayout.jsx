import { useEffect } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { realtime } from '../realtime/client';
import { ConnectionStatus } from './ConnectionStatus';
import { PwaBar } from './PwaBar';
import { BroadcastBanner } from './BroadcastBanner';

const ROLE = { admin: 'Administrator', outlet_manager: 'Clinic manager', staff: 'Staff', procurement: 'Procurement', customer: 'Customer', worker: 'Staff member' };
const AGENCY_ROLES = ['admin', 'customer', 'worker'];

export function AppLayout() {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const logout = useAuthStore((s) => s.logout);
  const agency = AGENCY_ROLES.includes(user?.role);

  // One socket per signed-in session; torn down on sign-out.
  useEffect(() => { if (token) realtime.start(); return () => realtime.stop(); }, [token]);

  return (
    <>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <Link to={agency ? '/orders' : '/boards'} className="brand">Clinic Flow <span>Ahmedabad</span></Link>
        <nav aria-label="Main">
          {!['customer', 'worker'].includes(user?.role) && <NavLink to="/boards">Boards</NavLink>}
          {agency && <NavLink to="/orders">Orders</NavLink>}
          {agency && <NavLink to="/reports">Reports</NavLink>}
        </nav>
        <ConnectionStatus />
        <PwaBar />
        <div className="who">
          <span>{user?.name} <small>({ROLE[user?.role] || user?.role})</small></span>
          <button type="button" className="btn btn--ghost btn--small" onClick={logout}>Sign out</button>
        </div>
      </header>
      <BroadcastBanner />
      <main id="main" tabIndex={-1}><Outlet /></main>
    </>
  );
}
