import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      toast('Password reset! You can now log in.');
      navigate('/');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md rounded-2xl bg-card p-6 ring-1 ring-line">
      <h1 className="text-2xl font-semibold">Reset Password</h1>
      {!token ? (
        <p className="mt-3 text-sm text-danger">Missing reset token.</p>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-3">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (8+ chars, upper/lower/number)"
            required
            className="h-12 w-full rounded-full bg-input px-5 text-sm outline-none focus:ring-1 focus:ring-link"
          />
          {error && <p className="px-3 text-sm text-danger">{error}</p>}
          <button disabled={submitting} className="h-11 w-full rounded-full bg-btn font-semibold text-white disabled:opacity-50">
            {submitting ? 'Resetting...' : 'Reset Password'}
          </button>
        </form>
      )}
    </div>
  );
}
