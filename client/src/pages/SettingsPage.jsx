import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getErrorMessage } from '../api/client';
import RequireAuth from '../components/auth/RequireAuth';
import Avatar from '../components/ui/Avatar';
import ImageUploadField from '../components/ui/ImageUploadField';
import PasswordInput from '../components/ui/PasswordInput';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { timeAgo } from '../utils/format';

const input = 'w-full rounded-2xl border border-line bg-transparent px-4 text-sm outline-none placeholder:text-muted focus:border-link';

const SECURITY_EVENT_LABELS = {
  'session.created': 'Signed in (new session)',
  'session.revoked': 'Session revoked',
  'session.reuse_detected': 'Suspicious token reuse detected',
  'auth.register': 'Account created',
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.login_locked': 'Account temporarily locked',
  'auth.logout': 'Signed out',
  'auth.logout_all': 'Signed out of all devices',
  'auth.email_verified': 'Email verified',
  'auth.verification_resent': 'Verification email resent',
  'auth.password_changed': 'Password changed',
  'auth.password_reset_requested': 'Password reset requested',
  'auth.password_reset_completed': 'Password reset completed',
  'auth.oauth_google': 'Signed in with Google',
};

function ProfileForm() {
  const { user, setUser, logout } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    displayName: user.displayName,
    bio: user.bio,
    avatarUrl: user.avatarUrl ?? '',
    birthDate: user.birthDate ? String(user.birthDate).slice(0, 10) : '',
  });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const save = useMutation({
    mutationFn: async () =>
      (
        await api.patch('/users/me', {
          displayName: form.displayName,
          bio: form.bio,
          avatarUrl: form.avatarUrl || null,
          birthDate: form.birthDate || null,
        })
      ).data.user,
    onSuccess: (updated) => {
      setUser(updated);
      queryClient.invalidateQueries({ queryKey: ['profile'] });
      toast('Profile updated');
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const resendVerification = useMutation({
    mutationFn: () => api.post('/auth/resend-verification'),
    onSuccess: () => toast('Verification email sent'),
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const sendPasswordReset = useMutation({
    mutationFn: () => api.post('/auth/forgot-password', { email: user.email }),
    onSuccess: () => toast(`Password setup/reset link sent to ${user.email}`),
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const changePassword = useMutation({
    mutationFn: async () => (await api.post('/auth/change-password', pw)).data.user,
    onSuccess: (updated) => {
      setUser(updated);
      setPw({ currentPassword: '', newPassword: '' });
      queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      toast('Password changed');
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  const sessions = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: async () => (await api.get('/auth/sessions')).data.items,
  });

  const revokeSession = useMutation({
    mutationFn: (id) => api.delete(`/auth/sessions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
  });

  const logoutAll = useMutation({
    mutationFn: () => api.post('/auth/logout-all'),
    onSuccess: () => {
      logout();
      toast('Logged out of all devices');
    },
  });

  const securityEvents = useQuery({
    queryKey: ['auth', 'security-events'],
    queryFn: async () => (await api.get('/auth/security-events')).data.items,
  });

  const blocked = useQuery({
    queryKey: ['social', 'blocked'],
    queryFn: async () => (await api.get('/users/me/blocked')).data.items,
  });

  const unblock = useMutation({
    mutationFn: (username) => api.delete(`/users/${username}/block`),
    onSuccess: (_res, username) => {
      queryClient.invalidateQueries({ queryKey: ['social', 'blocked'] });
      queryClient.invalidateQueries({ queryKey: ['profile', username] });
      queryClient.invalidateQueries({ queryKey: ['posts'] });
      toast(`Unblocked u/${username}`);
    },
    onError: (err) => toast(getErrorMessage(err), 'error'),
  });

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <h1 className="text-2xl font-semibold">Edit profile</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <span>u/{user.username}</span>
          <span>• {user.email}</span>
          {user.emailVerified ? (
            <span className="rounded-full bg-green-500/15 px-2.5 py-0.5 text-xs font-semibold text-green-500">Verified</span>
          ) : (
            <button
              onClick={() => resendVerification.mutate()}
              disabled={resendVerification.isPending}
              className="rounded-full bg-brand/15 px-2.5 py-0.5 text-xs font-semibold text-brand hover:underline"
            >
              Unverified — Resend email
            </button>
          )}
        </div>

        <div className="mt-5 space-y-5">
          <ImageUploadField
            label="Avatar"
            value={form.avatarUrl}
            onChange={async (url) => {
              setForm((f) => ({ ...f, avatarUrl: url }));
              try {
                const updated = (await api.patch('/users/me', { avatarUrl: url || null })).data.user;
                setUser(updated);
                queryClient.invalidateQueries({ queryKey: ['profile'] });
                toast(url ? 'Avatar updated' : 'Avatar removed');
              } catch (err) {
                toast(getErrorMessage(err), 'error');
              }
            }}
          />
          <input value={form.displayName} onChange={set('displayName')} maxLength={30} placeholder="Display name" className={`${input} rtl-aware h-12`} />
          <div>
            <textarea value={form.bio} onChange={set('bio')} maxLength={200} rows={3} placeholder="About you" className={`${input} rtl-aware resize-y py-3`} />
            <p className="px-2 text-right text-xs text-muted">{form.bio.length}/200</p>
          </div>
          <div>
            <label htmlFor="birth-date" className="mb-1 block px-1 text-xs font-medium text-muted">
              Cake day / Birth date
            </label>
            <input
              id="birth-date"
              type="date"
              value={form.birthDate}
              onChange={set('birthDate')}
              className={`${input} h-11`}
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button onClick={() => save.mutate()} disabled={!form.displayName.trim() || save.isPending} className="h-10 rounded-full bg-btn px-6 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40">
            {save.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <h2 className="text-lg font-semibold">Change password</h2>
        {user.googleLinked && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-input/60 px-3 py-2 text-xs text-muted">
            <span>Signed in with Google and don&apos;t have a password yet? We can email you a link to set one.</span>
            <button
              type="button"
              onClick={() => sendPasswordReset.mutate()}
              disabled={sendPasswordReset.isPending}
              className="shrink-0 rounded-full bg-btn px-3 py-1 font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {sendPasswordReset.isPending ? 'Sending...' : 'Email reset link'}
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.currentPassword && pw.newPassword && !changePassword.isPending) changePassword.mutate();
          }}
          className="mt-4 space-y-3"
        >
          <PasswordInput
            id="current-password"
            name="currentPassword"
            autoComplete="current-password"
            value={pw.currentPassword}
            onChange={(e) => setPw((p) => ({ ...p, currentPassword: e.target.value }))}
            placeholder="Current password"
            className={`${input} h-11`}
          />
          <PasswordInput
            id="new-password"
            name="newPassword"
            autoComplete="new-password"
            value={pw.newPassword}
            onChange={(e) => setPw((p) => ({ ...p, newPassword: e.target.value }))}
            placeholder="New password (8+ chars, A-z, 0-9)"
            className={`${input} h-11`}
          />
          <div className="flex justify-end">
            <button type="submit" disabled={!pw.currentPassword || !pw.newPassword || changePassword.isPending} className="h-9 rounded-full bg-btn px-5 text-sm font-semibold text-white disabled:opacity-40">
              Update password
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Active sessions</h2>
          <button
            onClick={() => window.confirm('Log out from all devices?') && logoutAll.mutate()}
            className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-red-500 hover:bg-hover"
          >
            Log out all devices
          </button>
        </div>
        <div className="mt-4 space-y-2">
          {sessions.isLoading && <div className="skeleton h-12" />}
          {sessions.data?.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl px-2 py-2 text-xs hover:bg-hover">
              <div className="min-w-0">
                <div className="truncate font-medium">{s.browser} on {s.os} ({s.device})</div>
                <div className="text-muted">{s.ip} • last active {timeAgo(s.lastUsedAt)}</div>
              </div>
              <button onClick={() => revokeSession.mutate(s.id)} className="rounded-full border border-line px-3 py-1 font-semibold hover:bg-input">
                Revoke
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <h2 className="text-lg font-semibold">Connected accounts</h2>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span>Google</span>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${user.googleLinked ? 'bg-green-500/15 text-green-500' : 'bg-input text-muted'}`}>
            {user.googleLinked ? 'Connected' : 'Not connected'}
          </span>
        </div>
      </div>

      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <h2 className="text-lg font-semibold">Recent security activity</h2>
        <div className="mt-3 space-y-2">
          {securityEvents.isLoading && <div className="skeleton h-12" />}
          {securityEvents.data?.slice(0, 10).map((ev) => (
            <div key={ev.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-xs hover:bg-hover">
              <div>
                <span className="font-medium">{SECURITY_EVENT_LABELS[ev.event] ?? ev.event}</span>
                {ev.suspicious && <span className="ml-2 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-500">Suspicious</span>}
                <div className="text-muted">{ev.ip} • {timeAgo(ev.createdAt)}</div>
              </div>
              <span className={ev.success ? 'text-green-500' : 'text-red-500'}>{ev.success ? 'OK' : 'Failed'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-card p-6 ring-1 ring-line">
        <h2 className="text-lg font-semibold">Blocked users</h2>
        <p className="mt-1 text-xs text-muted">Blocked users cannot message or follow you, and their posts and comments are hidden.</p>
        <div className="mt-4 space-y-2">
          {blocked.isLoading && <div className="skeleton h-12" />}
          {blocked.data?.length === 0 && <p className="py-4 text-sm text-muted">You haven&apos;t blocked anyone.</p>}
          {blocked.data?.map((person) => (
            <div key={person.id} className="flex items-center justify-between gap-3 rounded-xl px-2 py-2 hover:bg-hover">
              <Link to={`/user/${person.username}`} className="flex min-w-0 items-center gap-3">
                <Avatar name={person.username} src={person.avatarUrl} size={32} />
                <span className="truncate text-sm font-medium">u/{person.username}</span>
              </Link>
              <button
                onClick={() => unblock.mutate(person.username)}
                disabled={unblock.isPending}
                className="rounded-full border border-line px-3 py-1 text-xs font-semibold hover:bg-input"
              >
                Unblock
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <RequireAuth>
      <ProfileForm />
    </RequireAuth>
  );
}
