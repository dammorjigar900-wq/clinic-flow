import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { TextField, FormErrors } from '../components/Fields';
import { useForm } from '../hooks/useForm';
import { useAuthStore } from '../store/authStore';
import { kanbanApi } from '../api/kanban';
import { schemas } from '../lib/shared';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const token = useAuthStore((s) => s.token);
  const form = useForm({
    initial: { email: '', password: '' },
    schema: schemas.loginSchema,
    onSubmit: async (data) => {
      const res = await kanbanApi.login(data.email, data.password);
      useAuthStore.getState().setSession({ token: res.token, user: res.user });
      navigate(location.state?.from || (['customer', 'worker'].includes(res.user.role) ? '/orders' : '/boards'), { replace: true });
    },
  });
  if (token) return <Navigate to={['customer', 'worker'].includes(useAuthStore.getState().user?.role) ? '/orders' : '/boards'} replace />;
  return (
    <main className="login">
      <h1>Clinic Flow</h1>
      <p className="muted">Sign in to the internal workflow board.</p>
      <form {...form.formProps} aria-label="Sign in">
        <FormErrors errors={form.errors} formError={form.formError} />
        <TextField label="Email" name="email" type="email" autoComplete="username" value={form.values.email} onChange={form.setField} error={form.errors.email} data-autofocus />
        <TextField label="Password" name="password" type="password" autoComplete="current-password" value={form.values.password} onChange={form.setField} error={form.errors.password} />
        <button type="submit" className="btn btn--primary btn--block" disabled={form.submitting}>{form.submitting ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
