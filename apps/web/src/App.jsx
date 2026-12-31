import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth } from './components/RequireAuth';
import { AppLayout } from './components/AppLayout';
import { Toasts, LiveRegion } from './components/Toasts';
import LoginPage from './pages/LoginPage';
import NotFound from './pages/NotFound';
const BoardsPage = lazy(() => import('./pages/BoardsPage'));const BoardPage = lazy(() => import('./features/BoardPage'));const OrdersPage = lazy(() => import('./features/agency/OrdersPage'));const OrderPage = lazy(() => import('./features/agency/OrderPage'));const ReportsPage = lazy(() => import('./features/agency/ReportsPage'));
export default function App() {
  return (
    <>
      <Suspense fallback={<p className="page">Loading…</p>}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
          <Route path="/boards" element={<BoardsPage />} />
          <Route path="/boards/:boardId" element={<BoardPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:orderId" element={<OrderPage />} />
          <Route path="/reports" element={<ReportsPage />} />
        </Route>
        <Route path="/" element={<Navigate to="/boards" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      <Toasts />
      <LiveRegion />
    </>
  );
}
