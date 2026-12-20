import { Link } from 'react-router-dom';
import { MessageCircle, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import Avatar from '../ui/Avatar';
import FollowButton from './FollowButton';

const reasonOf = (person) => {
  if (person.mutualFollows > 0) return `${person.mutualFollows} mutual follow${person.mutualFollows > 1 ? 's' : ''}`;
  if (person.sharedCommunities > 0) {
    return `${person.sharedCommunities} shared communit${person.sharedCommunities > 1 ? 'ies' : 'y'}`;
  }
  return null;
};

export default function PersonRow({ person, compact = false, onDismiss = null }) {
  const { user } = useAuth();
  const { messageUser } = useChat();
  const isMe = user?.username === person.username;
  const displayName = person.displayName?.trim();
  const label = displayName || `u/${person.username}`;
  const subtitle = reasonOf(person) ?? person.bio;

  return (
    <div className="flex items-center gap-3 rounded-2xl px-2 py-2 hover:bg-hover">
      <Link to={`/user/${person.username}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar name={displayName || person.username} src={person.avatarUrl} size={compact ? 32 : 40} online={Boolean(person.online)} />
        <div className="min-w-0">
          <div className="rtl-aware truncate text-sm font-medium">{label}</div>
          {subtitle && (
            <div className="rtl-aware truncate text-xs text-muted">{subtitle}</div>
          )}
        </div>
      </Link>
      {!compact && !isMe && (
        <button
          onClick={() => messageUser(person.username)}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-line hover:bg-hover"
          aria-label={`Message u/${person.username}`}
        >
          <MessageCircle size={16} />
        </button>
      )}
      <FollowButton username={person.username} />
      {onDismiss && !isMe && (
        <button
          onClick={() => onDismiss(person.username)}
          className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-input hover:text-ink"
          aria-label={`Dismiss u/${person.username}`}
          title="Dismiss suggestion"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
