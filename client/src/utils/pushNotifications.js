// Browser Notification API + Service Worker registration helper (Bug 3.3).
export const registerServiceWorker = async () => {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch {
    return null;
  }
};

export const requestNotificationPermission = async () => {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
};

export const showBrowserNotification = async (title, { body = '', url = '/notifications' } = {}) => {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const reg = await navigator.serviceWorker?.getRegistration('/sw.js');
    if (reg?.showNotification) {
      await reg.showNotification(title, {
        body,
        icon: '/favicon.svg',
        badge: '/favicon.svg',
        data: { url },
      });
      return true;
    }
  } catch {
    // Fall back to in-tab Notification API
  }

  try {
    const n = new Notification(title, { body, icon: '/favicon.svg' });
    n.onclick = () => {
      window.focus();
      if (url) window.location.assign(url);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
};
