import { useEffect, useState } from 'react';

const EVENT = 'recent-communities-changed';
const keyFor = (userId) => `recent_communities_${userId ?? 'guest'}`;

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? [];
  } catch {
    return [];
  }
};

// Called by the community page every time a community is opened.
export const addRecentCommunity = (community, userId) => {
  const key = keyFor(userId);
  const next = [community, ...read(key).filter((c) => c.name.toLowerCase() !== community.name.toLowerCase())].slice(0, 5);
  localStorage.setItem(key, JSON.stringify(next));
  window.dispatchEvent(new Event(EVENT));
};

// Removes a community that no longer exists (e.g. 404 after a DB reset).
export const removeRecentCommunity = (name, userId) => {
  const key = keyFor(userId);
  const prev = read(key);
  const next = prev.filter((c) => c.name.toLowerCase() !== name.toLowerCase());
  if (next.length !== prev.length) {
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  }
};

export const useRecentCommunities = (userId) => {
  const key = keyFor(userId);
  const [items, setItems] = useState(() => read(key));

  useEffect(() => {
    const sync = () => setItems(read(key));
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [key]);

  return items;
};
