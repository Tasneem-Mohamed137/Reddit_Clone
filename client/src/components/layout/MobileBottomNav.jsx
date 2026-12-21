import { NavLink } from 'react-router-dom';
import { Bell, Home, Plus, User } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUnreadNotifications } from '../../hooks/useNotifications';
import Avatar from '../ui/Avatar';

const itemClass = ({ isActive }) =>
  `relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
    isActive ? 'text-ink' : 'text-muted'
  }`;

/** Real Reddit-style bottom navigation bar on mobile phones (< 640px). */
export default function MobileBottomNav() {
  const { user, openAuth, guardLink } = useAuth();
  const { data: unread = 0 } = useUnreadNotifications();

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex h-14 border-t border-line bg-app sm:hidden" aria-label="Mobile navigation">
      <NavLink to="/" end className={itemClass}>
        <Home size={22} />
        <span>Home</span>
      </NavLink>
      <NavLink to="/submit" onClick={guardLink} className={itemClass}>
        <Plus size={22} />
        <span>Create</span>
      </NavLink>
      <NavLink to="/notifications" onClick={guardLink} className={itemClass}>
        <span className="relative">
          <Bell size={22} />
          {unread > 0 && (
            <span className="absolute -right-2 -top-1 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] font-bold leading-4 text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </span>
        <span>Inbox</span>
      </NavLink>
      {user ? (
        <NavLink to={`/user/${user.username}`} className={itemClass}>
          <Avatar name={user.displayName || user.username} src={user.avatarUrl} size={22} />
          <span>You</span>
        </NavLink>
      ) : (
        <button onClick={() => openAuth('login')} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted">
          <User size={22} />
          <span>You</span>
        </button>
      )}
    </nav>
  );
}
