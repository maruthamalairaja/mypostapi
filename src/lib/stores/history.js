import { writable, get } from 'svelte/store';
import {
	ensureAppFolder,
	findVaultFile,
	getFileChecksum,
	readVaultFile,
	writeVaultFile,
	HISTORY_FILE_NAME,
	WORKSPACE_FILE_NAME,
	DriveAuthError
} from '$lib/utils/googleDrive.js';
import { encryptJson, decryptJson } from '$lib/utils/cryptoVault.js';
import { authStore } from '$lib/stores/auth.js';
import { uid } from '$lib/utils/requestBuilder.js';
import { redactSnapshot } from '$lib/utils/redact.js';

const MAX_HISTORY_ITEMS = 100;

const initialState = {
	items: [],
	unlocked: false,
	hasExistingVault: false,
	folderId: null,
	fileId: null,
	loading: false,
	syncing: false,
	needsPassphrasePrompt: false,
	drawerOpen: false,
	error: null
};

function sanitizeSnapshot(snapshot) {
	const clonedBodyData = {
		raw: snapshot.bodyData?.raw || '',
		urlencoded: structuredCloneSafe(snapshot.bodyData?.urlencoded || []),
		multipart: (snapshot.bodyData?.multipart || []).map((item) => ({
			...item,
			file: null
		})),
		binaryFile: snapshot.bodyData?.binaryFile
			? {
					name: snapshot.bodyData.binaryFile.name || 'binary-file',
					size: snapshot.bodyData.binaryFile.size || 0,
					type: snapshot.bodyData.binaryFile.type || ''
			  }
			: null
	};

	return {
		method: snapshot.method || 'GET',
		url: snapshot.url || '',
		params: structuredCloneSafe(snapshot.params || []),
		headers: structuredCloneSafe(snapshot.headers || []),
		bodyType: snapshot.bodyType || 'none',
		bodyData: clonedBodyData,
		authConfig: structuredCloneSafe(snapshot.authConfig || { type: 'none' }),
		timeoutMs: snapshot.timeoutMs || 30000
	};
}

function structuredCloneSafe(val) {
	try {
		return JSON.parse(JSON.stringify(val));
	} catch {
		return val;
	}
}

function createHistoryStore() {
	const store = writable(initialState);
	const { subscribe, update, set } = store;

	// Held strictly in memory for the current session; never written to localStorage
	let sessionPassphrase = null;

	async function withTokenRetry(fn) {
		let token = await authStore.getValidToken();
		if (!token) throw new DriveAuthError('Not signed in.');
		try {
			return await fn(token);
		} catch (err) {
			if (err instanceof DriveAuthError) {
				token = await authStore.refreshToken();
				return await fn(token);
			}
			throw err;
		}
	}

	async function persistItems(nextItems) {
		if (!sessionPassphrase) return;
		const state = get(store);
		if (!state.folderId) return;

		update((s) => ({ ...s, syncing: true, error: null }));
		try {
			const encrypted = await encryptJson(nextItems, sessionPassphrase);
			const { id: newFileId } = await withTokenRetry((token) =>
				writeVaultFile(token, state.folderId, HISTORY_FILE_NAME, state.fileId, encrypted)
			);
			update((s) => ({
				...s,
				items: nextItems,
				fileId: newFileId,
				hasExistingVault: true,
				syncing: false
			}));
		} catch (err) {
			update((s) => ({ ...s, syncing: false, error: err.message }));
			throw err;
		}
	}

	return {
		subscribe,
		openDrawer: () => update((s) => ({ ...s, drawerOpen: true })),
		closeDrawer: () => update((s) => ({ ...s, drawerOpen: false })),
		openPassphrasePrompt: () => update((s) => ({ ...s, needsPassphrasePrompt: true, error: null })),
		closePassphrasePrompt: () => update((s) => ({ ...s, needsPassphrasePrompt: false, error: null })),

		prepareDriveVault: async () => {
			update((s) => ({ ...s, loading: true, error: null }));
			try {
				const { folderId, fileId } = await withTokenRetry(async (token) => {
					const fId = await ensureAppFolder(token);
					const historyFile = await findVaultFile(token, fId, HISTORY_FILE_NAME);
					return { folderId: fId, fileId: historyFile?.id ?? null };
				});
				if (!get(authStore).user) return; // signed out meanwhile

				update((s) => ({
					...s,
					folderId,
					fileId,
					hasExistingVault: Boolean(fileId),
					unlocked: false,
					needsPassphrasePrompt: true,
					loading: false
				}));
			} catch (err) {
				update((s) => ({ ...s, loading: false, error: err.message }));
				throw err;
			}
		},

		unlockWithPassphrase: async (passphrase) => {
			const state = get(store);
			update((s) => ({ ...s, loading: true, error: null }));

			try {
				let items = [];
				let fileId = state.fileId;

				if (fileId) {
					const encryptedPayload = await withTokenRetry((token) =>
						readVaultFile(token, fileId)
					);
					const decrypted = await decryptJson(encryptedPayload, passphrase);
					items = Array.isArray(decrypted) ? decrypted : [];
				} else {
					const encrypted = await encryptJson([], passphrase);
					const created = await withTokenRetry((token) =>
						writeVaultFile(token, state.folderId, HISTORY_FILE_NAME, null, encrypted)
					);
					fileId = created.id;
				}

				// Migration: scrub secrets from entries saved by earlier versions.
					let migrated = false;
					items = items.map((item) => {
						if (!item?.request) return item;
						const { request, redactedCount } = redactSnapshot(item.request);
						if (redactedCount === 0) return item;
						migrated = true;
						return { ...item, request };
					});

					sessionPassphrase = passphrase;
					if (migrated) {
						// Runs after the store update below, so folderId/fileId are set.
						setTimeout(() => persistItems(items).catch(() => {}), 0);
					}
				update((s) => ({
					...s,
					items,
					fileId,
					hasExistingVault: true,
					unlocked: true,
					needsPassphrasePrompt: false,
					loading: false,
					error: null
				}));
			} catch (err) {
				update((s) => ({ ...s, loading: false, error: err.message }));
				throw err;
			}
		},

		resetVaultWithNewPassphrase: async (newPassphrase) => {
			const state = get(store);
			update((s) => ({ ...s, loading: true, error: null }));
			try {
				// The workspace file used the old passphrase too, so it has to be reset with it.
				const emptyWorkspace = await encryptJson(null, newPassphrase);
				await withTokenRetry(async (token) => {
					const file = await findVaultFile(token, state.folderId, WORKSPACE_FILE_NAME);
					if (file) await writeVaultFile(token, state.folderId, WORKSPACE_FILE_NAME, file.id, emptyWorkspace);
				});

				const encrypted = await encryptJson([], newPassphrase);
				const { id: fileId } = await withTokenRetry((token) =>
					writeVaultFile(token, state.folderId, HISTORY_FILE_NAME, state.fileId, encrypted)
				);
				sessionPassphrase = newPassphrase;
				update((s) => ({
					...s,
					items: [],
					fileId,
					hasExistingVault: true,
					unlocked: true,
					needsPassphrasePrompt: false,
					loading: false,
					error: null
				}));
			} catch (err) {
				update((s) => ({ ...s, loading: false, error: err.message }));
				throw err;
			}
		},

		addEntry: async (requestSnapshot, responseSummary) => {
			const state = get(store);
			if (!state.unlocked || !sessionPassphrase) return;

			// Secrets are stripped before anything is encrypted or uploaded;
			// users re-enter them manually after loading an entry.
			const cleanReq = redactSnapshot(sanitizeSnapshot(requestSnapshot)).request;
			if (!cleanReq.url.trim()) return;

			const entry = {
				id: uid(),
				createdAt: new Date().toISOString(),
				request: cleanReq,
				response: {
					ok: Boolean(responseSummary?.ok),
					success: Boolean(responseSummary?.success),
					status: responseSummary?.status ?? null,
					statusText: responseSummary?.statusText || '',
					durationMs: responseSummary?.responseTimeMs ?? responseSummary?.time ?? responseSummary?.durationMs ?? null,
					errorType: responseSummary?.errorType || null
				}
			};

			const nextItems = [entry, ...state.items].slice(0, MAX_HISTORY_ITEMS);
			await persistItems(nextItems);
		},

		deleteEntry: async (id) => {
			const state = get(store);
			if (!state.unlocked || !sessionPassphrase) return;
			const nextItems = state.items.filter((item) => item.id !== id);
			await persistItems(nextItems);
		},

		clearAll: async () => {
			const state = get(store);
			if (!state.unlocked || !sessionPassphrase) return;
			await persistItems([]);
		},

		// Access to other files in the same vault. The passphrase never leaves this closure.

		/** @returns {Promise<{ data: any, file: { id: string, checksum: string } | null }>} */
		readVaultFile: async (fileName) => {
			const { folderId } = get(store);
			const passphrase = sessionPassphrase;
			const found = await withTokenRetry(async (token) => {
				const file = await findVaultFile(token, folderId, fileName);
				return file && { file, payload: await readVaultFile(token, file.id) };
			});
			if (!found) return { data: null, file: null };
			return { data: await decryptJson(found.payload, passphrase), file: found.file };
		},

		getVaultFileChecksum: (file) => withTokenRetry((token) => getFileChecksum(token, file.id)),

		writeVaultFile: async (fileName, file, data) => {
			const { folderId } = get(store);
			const encrypted = await encryptJson(data, sessionPassphrase);
			return withTokenRetry((token) => writeVaultFile(token, folderId, fileName, file?.id ?? null, encrypted));
		},

		resetSession: () => {
			sessionPassphrase = null;
			set(initialState);
		}
	};
}

export const historyStore = createHistoryStore();
