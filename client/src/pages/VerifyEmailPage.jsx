import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { user, setUser } = useAuth();
  const toast = useToast();
  const calledRef = useRef(false);
  const [status, setStatus] = useState(
    user?.emailVerified ? 'ok' : token ? 'verifying' : 'missing',
  ); // 'verifying' | 'ok' | 'error' | 'missing'
  const [message, setMessage] = useState('');
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!token || user?.emailVerified || calledRef.current) return;
    calledRef.current = true;
    api
      .post('/auth/verify-email', { token })
      .then((res) => {
        if (res.data?.user) setUser(res.data.user);
        setStatus('ok');
      })
      .catch((err) => {
        setStatus('error');
        setMessage(getErrorMessage(err));
      });
  }, [token, user?.emailVerified, setUser]);

  const resend = async () => {
    setResending(true);
    try {
      await api.post('/auth/resend-verification');
      toast('Verification email sent! Check your inbox and Junk folder.');
    } catch (err) {
      toast(getErrorMessage(err), 'error');
    } finally {
      setResending(false);
    }
  };

  const effectiveStatus = user?.emailVerified ? 'ok' : status;

  return (
    <div className="mx-auto max-w-md rounded-2xl bg-card p-6 text-center ring-1 ring-line">
      <h1 className="text-2xl font-semibold">Email Verification</h1>
      {effectiveStatus === 'verifying' && <p className="mt-3 text-sm text-muted">Verifying your email...</p>}
      {effectiveStatus === 'missing' && <p className="mt-3 text-sm text-danger">Missing verification token.</p>}
      {effectiveStatus === 'ok' && <p className="mt-3 text-sm text-green-500">Your email is verified!</p>}
      {effectiveStatus === 'error' && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-danger">{message}</p>
          {user && !user.emailVerified && (
            <button
              onClick={resend}
              disabled={resending}
              className="rounded-full bg-input px-4 py-2 text-xs font-semibold hover:bg-hover disabled:opacity-50"
            >
              {resending ? 'Sending...' : 'Resend verification email'}
            </button>
          )}
        </div>
      )}
      <div className="mt-5">
        <Link to="/" className="inline-block rounded-full bg-btn px-5 py-2 text-sm font-semibold text-white">
          Go Home
        </Link>
      </div>
    </div>
  );
}
