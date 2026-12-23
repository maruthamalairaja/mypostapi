import { writable, get } from 'svelte/store';
import { base } from '$app/paths';

const GOOGLE_SCOPES = 'openid profile email https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const REMEMBER_KEY = 'sam_api_auth';

const initialState = {
	user: null,
	accessToken: null,
	expiresAt: 0,
	remember: false, // keep the sign-in in this browser's localStorage
	loading: false,
	clientId: '',
	error: null
};

function createAuthStore() {
	const store = writable(initialState);
	const { subscribe, update, set } = store;

	let tokenClient = null;
	let gisLoadPromise = null;

	/** Write the sign-in to localStorage, or remove it when "remember me" is off. */
	function persist() {
		const { remember, user, accessToken, expiresAt } = get(store);
		try {
			if (remember && user) {
				localStorage.setItem(REMEMBER_KEY, JSON.stringify({ user, accessToken, expiresAt }));
			} else {
				localStorage.removeItem(REMEMBER_KEY);
			}
		} catch {
			// Storage unavailable: the sign-in lasts for this tab only
		}
	}

	/** Restore a remembered sign-in. An expired token is dropped, but the account is kept. */
	function restore() {
		try {
			const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY));
			if (!saved?.user?.sub || !saved.user.email) return;
			const valid = Boolean(saved.accessToken) && Date.now() < saved.expiresAt;
			update((s) => ({
				...s,
				user: saved.user,
				accessToken: valid ? saved.accessToken : null,
				expiresAt: valid ? saved.expiresAt : 0,
				remember: true
			}));
		} catch {
			// Storage unavailable or unreadable: start signed out
		}
	}

	if (typeof window !== 'undefined') {
		// Signed out or forgotten in another tab: do not write the sign-in back from this one.
		window.addEventListener('storage', (e) => {
			if (e.key === REMEMBER_KEY && !e.newValue) update((s) => ({ ...s, remember: false }));
		});
	}

	async function resolveClientId() {
		const envId = import.meta.env?.VITE_GOOGLE_CLIENT_ID?.trim();
		if (envId) {
			update((s) => ({ ...s, clientId: envId }));
			return envId;
		}

		if (typeof window === 'undefined') return '';
		try {
			const res = await fetch(`${base}/config/auth.json`);
			if (res.ok) {
				const cfg = await res.json();
				const fileId = cfg?.googleClientId?.trim() || '';
				update((s) => ({ ...s, clientId: fileId }));
				return fileId;
			}
		} catch {
			// Ignore missing config file
		}
		return '';
	}

	function ensureGisLoaded() {
		if (typeof window === 'undefined') return Promise.reject(new Error('Browser required'));
		if (window.google?.accounts?.oauth2) return Promise.resolve();
		if (gisLoadPromise) return gisLoadPromise;

		gisLoadPromise = new Promise((resolve, reject) => {
			const existing = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`);
			if (existing) {
				existing.addEventListener('load', () => resolve(), { once: true });
				existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true });
				return;
			}
			const script = document.createElement('script');
			script.src = GIS_SCRIPT_URL;
			script.async = true;
			script.defer = true;
			script.onload = () => resolve();
			script.onerror = () => reject(new Error('Failed to load Google Sign-In script.'));
			document.head.appendChild(script);
		});

		return gisLoadPromise;
	}

	async function fetchUserProfile(accessToken) {
		const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
			headers: { Authorization: `Bearer ${accessToken}` }
		});
		if (!res.ok) {
			throw new Error('Failed to fetch Google user profile.');
		}
		return res.json();
	}

	function requestAccessToken(clientId, promptMode = 'select_account', loginHint = '') {
		return new Promise((resolve, reject) => {
			tokenClient = window.google.accounts.oauth2.initTokenClient({
				client_id: clientId,
				scope: GOOGLE_SCOPES,
				callback: (tokenResponse) => {
					if (tokenResponse?.error) {
						reject(new Error(tokenResponse.error_description || tokenResponse.error));
						return;
					}
					if (!tokenResponse?.access_token) {
						reject(new Error('No access token returned by Google.'));
						return;
					}
					resolve(tokenResponse);
				},
				error_callback: (err) => {
					reject(new Error(err?.message || 'Google Sign-In popup was closed or blocked.'));
				}
			});

			tokenClient.requestAccessToken({
				prompt: promptMode,
				...(loginHint ? { login_hint: loginHint } : {})
			});
		});
	}

	return {
		subscribe,
		init: async () => {
			restore();
			// Load the Google script ahead of time: its popup must open promptly after a click.
			if (get(store).user) ensureGisLoaded().catch(() => {});
			await resolveClientId();
		},
		setRemember: (remember) => {
			update((s) => ({ ...s, remember }));
			persist();
		},
		hasValidToken: () => {
			const { accessToken, expiresAt } = get(store);
			return Boolean(accessToken) && Date.now() < expiresAt;
		},
		/** Pass the email of a remembered account to reconnect it without the account chooser. */
		signIn: async (loginHint = '') => {
			update((s) => ({ ...s, loading: true, error: null }));
			try {
				let clientId = get(store).clientId;
				if (!clientId) {
					clientId = await resolveClientId();
				}
				if (!clientId) {
					throw new Error(
						'Google Client ID is not configured. Set VITE_GOOGLE_CLIENT_ID or static/config/auth.json.'
					);
				}

				await ensureGisLoaded();
				const tokenResponse = await requestAccessToken(
					clientId,
					loginHint ? '' : 'select_account',
					loginHint
				);
				const profile = await fetchUserProfile(tokenResponse.access_token);
				const expiresInMs = (Number(tokenResponse.expires_in) || 3600) * 1000;

				update((s) => ({
					...s,
					user: {
						sub: profile.sub,
						name: profile.name || profile.email,
						email: profile.email,
						picture: profile.picture || ''
					},
					accessToken: tokenResponse.access_token,
					expiresAt: Date.now() + expiresInMs - 60000,
					loading: false,
					error: null
				}));
				persist();

				return tokenResponse.access_token;
			} catch (err) {
				update((s) => ({ ...s, loading: false, error: err.message }));
				throw err;
			}
		},
		refreshToken: async () => {
			const state = get(store);
			if (!state.clientId) throw new Error('Google Client ID missing.');
			await ensureGisLoaded();
			const tokenResponse = await requestAccessToken(state.clientId, '', state.user?.email);
			const expiresInMs = (Number(tokenResponse.expires_in) || 3600) * 1000;
			update((s) => ({
				...s,
				accessToken: tokenResponse.access_token,
				expiresAt: Date.now() + expiresInMs - 60000
			}));
			persist();
			return tokenResponse.access_token;
		},
		getValidToken: async function () {
			const state = get(store);
			if (!state.accessToken) return null;
			if (Date.now() < state.expiresAt) return state.accessToken;
			return this.refreshToken();
		},
		signOut: () => {
			const state = get(store);
			if (state.accessToken && typeof window !== 'undefined' && window.google?.accounts?.oauth2?.revoke) {
				try {
					window.google.accounts.oauth2.revoke(state.accessToken, () => {});
				} catch {
					// Ignore revoke errors
				}
			}
			const clientId = state.clientId;
			set({ ...initialState, clientId });
			persist();
		}
	};
}

export const authStore = createAuthStore();
