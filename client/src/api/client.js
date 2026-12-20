import axios from 'axios';

export const api = axios.create({ baseURL: '/api/v1', withCredentials: true });

let refreshPromise = null;
let onAuthExpired = null;

export const setAuthExpiredHandler = (handler) => {
  onAuthExpired = handler;
};

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config;
    const url = original?.url ?? '';
    if (
      err.response?.status === 401 &&
      !original?._retry &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/register') &&
      !url.includes('/auth/refresh') &&
      !url.includes('/auth/oauth/') &&
      !url.includes('/auth/me')
    ) {
      original._retry = true;
      try {
        refreshPromise ??= api.post('/auth/refresh').finally(() => {
          refreshPromise = null;
        });
        await refreshPromise;
        return api(original);
      } catch {
        onAuthExpired?.();
        return Promise.reject(err);
      }
    }
    return Promise.reject(err);
  },
);

// Every backend error has the shape { error: { code, message } }.
export const getErrorMessage = (err) =>
  err.response?.data?.error?.message ?? 'Something went wrong. Please try again.';
