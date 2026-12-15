import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function GoogleOAuthCallbackPage() {
  const [params] = useSearchParams();
  const code = params.get('code') ?? '';
  const state = params.get('state') ?? '';
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const calledRef = useRef(false);
  const [error, setError] = useState(code && state ? '' : 'Missing Google authorization parameters.');

  useEffect(() => {
    if (!code || !state || calledRef.current) return;
    calledRef.current = true;
    api
      .post('/auth/oauth/google/callback', { code, state })
      .then((res) => {
        setUser(res.data.user);
        toast('Signed in with Google');
        navigate('/', { replace: true });
      })
      .catch((err) => setError(getErrorMessage(err)));
  }, [code, state, setUser, navigate, toast]);

  return (
    <div className="mx-auto max-w-md rounded-2xl bg-card p-6 text-center ring-1 ring-line">
      <h1 className="text-2xl font-semibold">Google Sign-In</h1>
      {!error ? (
        <p className="mt-3 text-sm text-muted">Completing sign-in with Google...</p>
      ) : (
        <>
          <p className="mt-3 text-sm text-danger">{error}</p>
          <Link to="/" className="mt-5 inline-block rounded-full bg-btn px-5 py-2 text-sm font-semibold text-white">
            Go Home
          </Link>
        </>
      )}
    </div>
  );
}
