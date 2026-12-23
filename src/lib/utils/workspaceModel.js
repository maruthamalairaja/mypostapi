import { uid } from './requestBuilder.js';
import { redactSnapshot } from './redact.js';
import { isSecretVariable } from './variables.js';
import { BODY_TYPES, HTTP_METHODS } from './constants.js';

const AUTH_TYPES = ['none', 'basic', 'bearer', 'apikey', 'custom'];

const list = (value) => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []);
const text = (value, fallback = '') =>
	typeof value === 'string' ? value : ['number', 'boolean'].includes(typeof value) ? String(value) : fallback;

function normalizeRows(rows) {
	return list(rows).map((r) => ({
		id: uid(),
		enabled: r.enabled !== false,
		key: text(r.key),
		value: text(r.value),
		description: text(r.description)
	}));
}

/**
 * Deep copy of a request in canonical shape, safe to hand to the editors (which mutate in place).
 * Chosen files can't be stored, so they are dropped.
 */
export function normalizeRequest(req) {
	const r = req || {};
	const body = r.bodyData || {};
	const auth = r.authConfig || {};
	return {
		method: HTTP_METHODS.some((m) => m.value === r.method) ? r.method : 'GET',
		url: text(r.url),
		params: normalizeRows(r.params),
		headers: normalizeRows(r.headers),
		bodyType: BODY_TYPES.some((b) => b.id === r.bodyType) ? r.bodyType : 'none',
		bodyData: {
			raw: text(body.raw),
			urlencoded: normalizeRows(body.urlencoded),
			multipart: list(body.multipart).map((m) => {
				const type = m.type === 'file' ? 'file' : 'text';
				return {
					id: uid(),
					enabled: m.enabled !== false,
					key: text(m.key),
					type,
					value: type === 'file' ? '' : text(m.value),
					file: null
				};
			}),
			binaryFile: null
		},
		authConfig: {
			type: AUTH_TYPES.includes(auth.type) ? auth.type : 'none',
			basic: { username: text(auth.basic?.username), password: text(auth.basic?.password) },
			bearer: { token: text(auth.bearer?.token), masked: auth.bearer?.masked ?? true },
			apiKey: {
				key: text(auth.apiKey?.key, 'X-API-Key'),
				value: text(auth.apiKey?.value),
				addTo: auth.apiKey?.addTo === 'query' ? 'query' : 'header'
			},
			customHeader: { key: text(auth.customHeader?.key), value: text(auth.customHeader?.value) }
		},
		timeoutMs: Number.isFinite(r.timeoutMs) && r.timeoutMs >= 0 ? r.timeoutMs : 30000
	};
}

export function createBlankRequest() {
	return normalizeRequest({
		headers: [{ key: 'Accept', value: 'application/json, text/plain, */*', description: 'Default accept header' }]
	});
}

/** Comparable form of a request, ignoring row ids and UI-only state. */
export function requestFingerprint(request) {
	return JSON.stringify(request, (key, value) => {
		if (key === 'id' || key === 'masked') return undefined;
		if (typeof File !== 'undefined' && value instanceof File) return `${value.name}:${value.size}`;
		return value;
	});
}

function uniqueById(items) {
	const seen = new Set();
	return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

export function normalizeVariables(variables) {
	return uniqueById(
		list(variables).map((v) => ({
			id: text(v.id) || uid(),
			enabled: v.enabled !== false,
			key: text(v.key),
			value: text(v.value),
			secret: typeof v.secret === 'boolean' ? v.secret : null
		}))
	);
}

export function emptyWorkspace() {
	return { groups: [], requests: [], environments: [], globals: [], activeEnvironmentId: null };
}

/** Coerce untrusted data (Drive, imported files) into a valid workspace with no dangling references. */
export function normalizeWorkspace(data) {
	const src = data && typeof data === 'object' ? data : {};
	const groups = uniqueById(
		list(src.groups).map((g) => ({
			id: text(g.id) || uid(),
			name: text(g.name) || 'Untitled group',
			parentId: text(g.parentId) || null,
			variables: normalizeVariables(g.variables)
		}))
	);
	const byId = new Map(groups.map((g) => [g.id, g]));
	for (const group of groups) {
		if (!byId.has(group.parentId)) group.parentId = null;
		// Break parent cycles, which would make the groups unreachable in the tree.
		const seen = new Set([group.id]);
		for (let id = group.parentId; id; id = byId.get(id)?.parentId) {
			if (seen.has(id)) {
				group.parentId = null;
				break;
			}
			seen.add(id);
		}
	}

	const environments = uniqueById(
		list(src.environments).map((e) => ({
			id: text(e.id) || uid(),
			name: text(e.name) || 'Untitled environment',
			variables: normalizeVariables(e.variables)
		}))
	);

	return {
		groups,
		requests: uniqueById(
			list(src.requests).map((r) => ({
				id: text(r.id) || uid(),
				name: text(r.name) || 'Untitled request',
				groupId: byId.has(r.groupId) ? r.groupId : null,
				request: normalizeRequest(r.request)
			}))
		),
		environments,
		globals: normalizeVariables(src.globals),
		activeEnvironmentId: environments.some((e) => e.id === src.activeEnvironmentId) ? src.activeEnvironmentId : null
	};
}

const stripVariables = (variables) => variables.map((v) => (isSecretVariable(v) ? { ...v, value: '' } : v));
const dropIds = (rows) => rows.map(({ id, ...row }) => row);

/** Copy of the workspace that is safe to store or share: every secret value is blanked. */
export function serializeWorkspace(state) {
	const ws = normalizeWorkspace(state);
	return {
		groups: ws.groups.map((g) => ({ ...g, variables: stripVariables(g.variables) })),
		requests: ws.requests.map((r) => {
			const { request } = redactSnapshot(r.request);
			return {
				...r,
				request: {
					...request,
					params: dropIds(request.params),
					headers: dropIds(request.headers),
					bodyData: {
						...request.bodyData,
						urlencoded: dropIds(request.bodyData.urlencoded),
						multipart: dropIds(request.bodyData.multipart)
					}
				}
			};
		}),
		environments: ws.environments.map((e) => ({ ...e, variables: stripVariables(e.variables) })),
		globals: stripVariables(ws.globals),
		activeEnvironmentId: ws.activeEnvironmentId
	};
}

/**
 * Three-way merge, item by item. `base` is the last synced (serialized) workspace.
 * Items changed here win; items untouched here follow the remote copy, deletions included.
 * In-memory secrets survive for items the remote did not change.
 */
export function mergeWorkspaces(base, remote, local) {
	const remoteWs = normalizeWorkspace(remote);
	const localWs = normalizeWorkspace(local);
	const remoteSafe = serializeWorkspace(remoteWs);
	const localSafe = serializeWorkspace(localWs);
	const index = (items) => new Map(items.map((i) => [i.id, i]));
	const snapshot = (items) => new Map(items.map((i) => [i.id, JSON.stringify(i)]));
	const merged = {};

	for (const name of ['groups', 'requests', 'environments', 'globals']) {
		const localItems = index(localWs[name]);
		const remoteItems = index(remoteWs[name]);
		const baseJson = snapshot(base[name]);
		const localJson = snapshot(localSafe[name]);
		const remoteJson = snapshot(remoteSafe[name]);

		merged[name] = [...new Set([...localItems.keys(), ...remoteItems.keys()])]
			.map((id) => {
				const changedHere = localJson.get(id) !== baseJson.get(id);
				const changedThere = remoteJson.get(id) !== baseJson.get(id);
				return changedHere || !changedThere ? localItems.get(id) : remoteItems.get(id);
			})
			.filter(Boolean);
	}

	return normalizeWorkspace({
		...merged,
		activeEnvironmentId: localWs.activeEnvironmentId || remoteWs.activeEnvironmentId
	});
}

/** Groups containing `groupId`, outermost first. */
export function groupPath(groups, groupId) {
	const path = [];
	let current = groups.find((g) => g.id === groupId);
	while (current) {
		path.unshift(current);
		const { parentId } = current;
		current = groups.find((g) => g.id === parentId);
	}
	return path;
}

/** Ids of a group and everything nested inside it. */
export function groupSubtreeIds(groups, groupId) {
	return new Set(groups.filter((g) => groupPath(groups, g.id).some((p) => p.id === groupId)).map((g) => g.id));
}

/** Groups as <select> options labelled with their full path. */
export function groupOptions(groups, excludeIds = new Set()) {
	return groups
		.filter((g) => !excludeIds.has(g.id))
		.map((g) => ({ id: g.id, label: groupPath(groups, g.id).map((p) => p.name).join(' / ') }))
		.sort((a, b) => a.label.localeCompare(b.label));
}
