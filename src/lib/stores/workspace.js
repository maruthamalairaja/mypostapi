import { writable, derived, get } from 'svelte/store';
import { historyStore } from '$lib/stores/history.js';
import { WORKSPACE_FILE_NAME } from '$lib/utils/googleDrive.js';
import { uid } from '$lib/utils/requestBuilder.js';
import { createResolver } from '$lib/utils/variables.js';
import {
	emptyWorkspace,
	groupPath,
	groupSubtreeIds,
	mergeWorkspaces,
	normalizeRequest,
	normalizeVariables,
	serializeWorkspace
} from '$lib/utils/workspaceModel.js';

const SYNC_DELAY_MS = 800;

const initialState = {
	...emptyWorkspace(),
	activeRequestId: null,
	connected: false, // true once the Drive copy has been loaded and merged
	syncing: false,
	syncError: null,
	unsaved: false // changes that exist only in this tab
};

/**
 * Groups, saved requests, environments and variables.
 * Lives in memory; while the encrypted Drive vault is unlocked, changes are synced to it
 * with secret values removed.
 */
function createWorkspaceStore() {
	const store = writable(initialState);
	const { subscribe, update } = store;

	let session = 0; // bumped on every connect/disconnect so stale async work is ignored
	let driveFile = null;
	let syncedBase = emptyWorkspace();
	let revision = 0;
	let syncedRevision = 0;
	let timer = null;
	let inFlight = null;

	function mutate(fn, { unsaved = true } = {}) {
		update((s) => ({ ...s, ...fn(s), unsaved: s.unsaved || unsaved }));
		revision++;
		scheduleSync();
	}

	function scheduleSync() {
		if (!get(store).connected) return;
		clearTimeout(timer);
		timer = setTimeout(() => flush().catch(() => {}), SYNC_DELAY_MS);
	}

	function applyRemote(remote) {
		update((s) => {
			const merged = mergeWorkspaces(syncedBase, remote, s);
			const stillOpen = merged.requests.some((r) => r.id === s.activeRequestId);
			return { ...s, ...merged, activeRequestId: stillOpen ? s.activeRequestId : null };
		});
		syncedBase = serializeWorkspace(remote);
	}

	async function connect() {
		const mySession = ++session;
		update((s) => ({ ...s, syncing: true, syncError: null }));
		try {
			const { data, file } = await historyStore.readVaultFile(WORKSPACE_FILE_NAME);
			if (mySession !== session) return;
			driveFile = file;
			syncedBase = emptyWorkspace();
			applyRemote(data);
			const changed = JSON.stringify(serializeWorkspace(get(store))) !== JSON.stringify(syncedBase);
			update((s) => ({ ...s, connected: true, syncing: false, unsaved: changed }));
			if (changed) {
				revision++;
				scheduleSync();
			} else {
				syncedRevision = revision;
			}
		} catch (err) {
			if (mySession !== session) return;
			// Stay disconnected so an unreadable Drive copy is never overwritten.
			update((s) => ({ ...s, syncing: false, syncError: `Could not load saved collections: ${err.message}` }));
		}
	}

	function disconnect() {
		session++;
		clearTimeout(timer);
		driveFile = null;
		syncedBase = emptyWorkspace();
		update((s) => (s.connected ? initialState : { ...s, syncing: false, syncError: null }));
	}

	async function push() {
		const mySession = session;
		update((s) => ({ ...s, syncing: true, syncError: null }));
		try {
			if (driveFile) {
				const checksum = await historyStore.getVaultFileChecksum(driveFile);
				if (mySession !== session) return;
				if (checksum === null) {
					driveFile = null; // deleted or trashed in Drive: write a new file
				} else if (checksum !== driveFile.checksum) {
					// Another tab or device saved since we last synced.
					const { data, file } = await historyStore.readVaultFile(WORKSPACE_FILE_NAME);
					if (mySession !== session) return;
					if (file) applyRemote(data);
					driveFile = file;
				}
			}

			const pushedRevision = revision;
			const payload = serializeWorkspace(get(store));
			const file = await historyStore.writeVaultFile(WORKSPACE_FILE_NAME, driveFile, payload);
			if (mySession !== session) return;
			driveFile = file;
			syncedBase = payload;
			syncedRevision = pushedRevision;
			update((s) => ({ ...s, syncing: false, unsaved: revision !== pushedRevision }));
		} catch (err) {
			if (mySession === session) {
				update((s) => ({ ...s, syncing: false, syncError: `Sync failed: ${err.message}` }));
			}
			throw err;
		}
	}

	/** Write pending changes now. Rejects if they could not be saved. */
	async function flush() {
		clearTimeout(timer);
		while (inFlight) await inFlight.catch(() => {});
		if (!get(store).connected || revision === syncedRevision) return;
		inFlight = push().finally(() => (inFlight = null));
		await inFlight;
	}

	if (typeof window !== 'undefined') {
		let wasUnlocked = false;
		historyStore.subscribe(({ unlocked }) => {
			if (unlocked === wasUnlocked) return;
			wasUnlocked = unlocked;
			if (unlocked) connect();
			else disconnect();
		});
	}

	const patchItem = (items, id, patch) => items.map((item) => (item.id === id ? { ...item, ...patch } : item));

	return {
		subscribe,
		flush,
		retrySync: () => (get(store).connected ? flush().catch(() => {}) : connect()),
		markExported: () => update((s) => ({ ...s, unsaved: false })),

		setActiveRequest: (id) => update((s) => ({ ...s, activeRequestId: id })),
		setActiveEnvironment: (id) => mutate(() => ({ activeEnvironmentId: id || null }), { unsaved: false }),

		addGroup: (name, parentId = null) => {
			const id = uid();
			mutate((s) => ({ groups: [...s.groups, { id, name, parentId, variables: [] }] }));
			return id;
		},
		updateGroup: (id, patch) => mutate((s) => ({ groups: patchItem(s.groups, id, patch) })),
		/** Deletes the group with everything inside it. */
		deleteGroup: (id) =>
			mutate((s) => {
				const ids = groupSubtreeIds(s.groups, id);
				const requests = s.requests.filter((r) => !ids.has(r.groupId));
				return {
					groups: s.groups.filter((g) => !ids.has(g.id)),
					requests,
					activeRequestId: requests.some((r) => r.id === s.activeRequestId) ? s.activeRequestId : null
				};
			}),

		addRequest: (name, groupId, request) => {
			const id = uid();
			mutate((s) => ({
				requests: [...s.requests, { id, name, groupId: groupId || null, request: normalizeRequest(request) }]
			}));
			return id;
		},
		updateRequest: (id, patch) => {
			const clean = patch.request ? { ...patch, request: normalizeRequest(patch.request) } : patch;
			mutate((s) => ({ requests: patchItem(s.requests, id, clean) }));
		},
		deleteRequest: (id) =>
			mutate((s) => ({
				requests: s.requests.filter((r) => r.id !== id),
				activeRequestId: s.activeRequestId === id ? null : s.activeRequestId
			})),

		addEnvironment: (name, variables = []) => {
			const id = uid();
			mutate((s) => ({
				environments: [...s.environments, { id, name, variables: normalizeVariables(variables) }],
				activeEnvironmentId: s.activeEnvironmentId || id
			}));
			return id;
		},
		updateEnvironment: (id, patch) => mutate((s) => ({ environments: patchItem(s.environments, id, patch) })),
		deleteEnvironment: (id) =>
			mutate((s) => ({
				environments: s.environments.filter((e) => e.id !== id),
				activeEnvironmentId: s.activeEnvironmentId === id ? null : s.activeEnvironmentId
			})),
		setGlobals: (variables) => mutate(() => ({ globals: variables })),

		/** Add imported items; anything already present (same id) is left untouched. */
		importData: (data) => {
			const added = {};
			mutate((s) => {
				const next = {};
				for (const name of ['groups', 'requests', 'environments', 'globals']) {
					const existing = new Set(s[name].map((item) => item.id));
					const fresh = data[name].filter((item) => !existing.has(item.id));
					added[name] = fresh.length;
					next[name] = [...s[name], ...fresh];
				}
				return next;
			});
			return added;
		}
	};
}

export const workspaceStore = createWorkspaceStore();

/** Variables in effect for the open request: globals < groups (outer to inner) < environment. */
export const resolverStore = derived(workspaceStore, ($ws) => {
	const groupId = $ws.requests.find((r) => r.id === $ws.activeRequestId)?.groupId;
	const environment = $ws.environments.find((e) => e.id === $ws.activeEnvironmentId);
	return createResolver([
		{ label: 'Globals', variables: $ws.globals },
		...groupPath($ws.groups, groupId).map((g) => ({ label: g.name, variables: g.variables })),
		...(environment ? [{ label: environment.name, variables: environment.variables }] : [])
	]);
});
