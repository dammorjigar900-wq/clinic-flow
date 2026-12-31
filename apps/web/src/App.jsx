import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth } from './components/RequireAuth';
import { AppLayout } from './components/AppLayout';
import { Toasts, LiveRegion } from './components/Toasts';
import LoginPage from './pages/LoginPage';
import BoardsPage from './pages/BoardsPage';
import BoardPage from './features/BoardPage';
import OrdersPage from './features/agency/OrdersPage';
import OrderPage from './features/agency/OrderPage';
import ReportsPage from './features/agency/ReportsPage';
import NotFound from './pages/NotFound';

export default function App() {
  return (
    <>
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
      <Toasts />
      <LiveRegion />
    </>
  );
}
