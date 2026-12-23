import { buildResolvedUrl, parseQueryParamsFromUrl, splitBaseAndQuery, uid } from './requestBuilder.js';
import { groupSubtreeIds, normalizeRequest, normalizeVariables, normalizeWorkspace, serializeWorkspace } from './workspaceModel.js';
import { isSecretVariable } from './variables.js';

const SCHEMA_V21 = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';
const WORKSPACE_FORMAT = 'sam-api-workspace';
const RAW_LANGUAGES = ['json', 'text', 'xml', 'html', 'javascript'];

const asList = (value) => (Array.isArray(value) ? value : []).filter((v) => v && typeof v === 'object');
const describe = (d) => (typeof d === 'string' ? d : d?.content || '');

function safeDecode(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

/* ---------- Import ---------- */

function importRows(rows) {
	return asList(rows).map((r) => ({
		enabled: !r.disabled,
		key: r.key ?? '',
		value: r.value ?? '',
		description: describe(r.description)
	}));
}

function importVariables(variables) {
	return normalizeVariables(
		asList(variables).map((v) => ({
			enabled: v.enabled !== false && !v.disabled,
			key: v.key ?? v.id ?? '',
			value: v.value ?? '',
			secret: v.type === 'secret' ? true : null
		}))
	);
}

/** v2.1 stores auth fields as [{key, value}], v2.0 as a plain object. */
function authFields(section) {
	if (Array.isArray(section)) return Object.fromEntries(asList(section).map((f) => [f.key, f.value]));
	return section || {};
}

function importAuth(auth, notes) {
	if (!auth?.type || auth.type === 'noauth') return { type: 'none' };
	const f = authFields(auth[auth.type]);
	if (auth.type === 'basic') return { type: 'basic', basic: { username: f.username, password: f.password } };
	if (auth.type === 'bearer') return { type: 'bearer', bearer: { token: f.token } };
	if (auth.type === 'apikey') {
		return { type: 'apikey', apiKey: { key: f.key, value: f.value, addTo: f.in === 'query' ? 'query' : 'header' } };
	}
	notes.add(`"${auth.type}" authorization is not supported and was skipped`);
	return { type: 'none' };
}

function importUrl(url) {
	const parts = url && typeof url === 'object' ? url : {};
	let raw = String((typeof url === 'string' ? url : parts.raw) || '').trim();
	if (!raw && parts.host) {
		const join = (part, sep) => (Array.isArray(part) ? part.map((p) => p?.value ?? p).join(sep) : part || '');
		const path = join(parts.path, '/').replace(/^\//, '');
		raw = `${parts.protocol ? `${parts.protocol}://` : ''}${join(parts.host, '.')}${parts.port ? `:${parts.port}` : ''}${path ? `/${path}` : ''}`;
	}

	let base = splitBaseAndQuery(raw).baseUrl;
	if (base && !/^([a-z][a-z0-9+.-]*:\/\/|\{\{)/i.test(base)) base = `http://${base}`;
	for (const v of asList(parts.variable)) {
		// Path variables (/users/:id) become their value, or a {{id}} reference when blank.
		const name = String(v.key ?? v.id ?? '');
		if (!name) continue;
		base = base
			.split('/')
			.map((segment) => (segment === `:${name}` ? String(v.value || '') || `{{${name}}}` : segment))
			.join('/');
	}

	const params = Array.isArray(parts.query)
		? importRows(parts.query).map((p) => ({ ...p, key: safeDecode(String(p.key)), value: safeDecode(String(p.value)) }))
		: parseQueryParamsFromUrl(raw);
	return { url: buildResolvedUrl(base, params), params };
}

function importBody(body, headers, notes) {
	if (!body?.mode || body.disabled) return { bodyType: 'none' };
	switch (body.mode) {
		case 'raw': {
			const raw = String(body.raw ?? '');
			if (!raw) return { bodyType: 'none' };
			let type = body.options?.raw?.language;
			if (!RAW_LANGUAGES.includes(type)) {
				const contentType = String(headers.find((h) => h.enabled && /^content-type$/i.test(h.key))?.value || '');
				if (/json/i.test(contentType) || (!contentType && /^\s*[[{]/.test(raw))) type = 'json';
				else type = /xml/i.test(contentType) ? 'xml' : 'text';
			}
			return { bodyType: type, bodyData: { raw } };
		}
		case 'urlencoded':
			return { bodyType: 'urlencoded', bodyData: { urlencoded: importRows(body.urlencoded) } };
		case 'formdata':
			return {
				bodyType: 'multipart',
				bodyData: {
					multipart: asList(body.formdata).map((r) => ({
						enabled: !r.disabled,
						key: r.key ?? '',
						type: r.type,
						value: r.value ?? ''
					}))
				}
			};
		case 'file':
			return { bodyType: 'binary' };
		case 'graphql': {
			let variables = {};
			try {
				variables = JSON.parse(body.graphql?.variables || '{}');
			} catch {
				notes.add('Some GraphQL variables were not valid JSON and were skipped');
			}
			return {
				bodyType: 'json',
				bodyData: { raw: JSON.stringify({ query: body.graphql?.query || '', variables }, null, 2) }
			};
		}
		default:
			notes.add(`"${body.mode}" bodies are not supported and were skipped`);
			return { bodyType: 'none' };
	}
}

function importCollection(collection) {
	const groups = [];
	const requests = [];
	const notes = new Set();

	function noteScripts(node) {
		if (asList(node.event).some((e) => [].concat(e.script?.exec || []).join('').trim())) {
			notes.add('Pre-request and test scripts are not supported and were skipped');
		}
	}

	function addGroup(node, name, parentId, inheritedAuth) {
		const id = uid();
		groups.push({ id, name, parentId, variables: importVariables(node.variable) });
		noteScripts(node);
		const auth = node.auth || inheritedAuth;
		for (const item of asList(node.item)) {
			if (Array.isArray(item.item)) addGroup(item, item.name, id, auth);
			else if (item.request) addRequest(item, id, auth);
		}
	}

	function addRequest(item, groupId, inheritedAuth) {
		noteScripts(item);
		const src = typeof item.request === 'string' ? { url: item.request } : item.request;
		const headers = importRows(src.header);
		const body = importBody(src.body, headers, notes);
		const contentType = { json: 'application/json', xml: 'application/xml' }[body.bodyType];
		if (contentType && !headers.some((h) => /^content-type$/i.test(h.key))) {
			headers.push({ enabled: true, key: 'Content-Type', value: contentType, description: 'Auto-set by body format' });
		}
		const method = String(src.method || 'GET').toUpperCase();
		const request = normalizeRequest({
			method,
			...importUrl(src.url),
			headers,
			...body,
			authConfig: importAuth(src.auth || inheritedAuth, notes)
		});
		if (request.method !== method) notes.add(`Method ${method} is not supported and was changed to GET`);
		requests.push({ id: uid(), name: item.name || request.url, groupId, request });
	}

	addGroup(collection, collection.info.name || 'Imported collection', null, null);
	return { data: normalizeWorkspace({ groups, requests }), notes: [...notes] };
}

/**
 * Parse a Postman collection (v2.x), Postman environment/globals, or an exported workspace.
 * @param {string} fileText
 * @returns {{ data: object, notes: string[] }} `notes` lists anything that could not be carried over
 */
export function parseImport(fileText) {
	let json;
	try {
		json = JSON.parse(fileText);
	} catch {
		throw new Error('This file is not valid JSON.');
	}

	if (json?.format === WORKSPACE_FORMAT) return { data: normalizeWorkspace(json), notes: [] };

	const collection = json?.collection || json;
	if (collection?.info && Array.isArray(collection.item)) return importCollection(collection);

	const environment = json?.environment || json;
	if (Array.isArray(environment?.values)) {
		const variables = importVariables(environment.values);
		const data =
			environment._postman_variable_scope === 'globals'
				? { globals: variables }
				: { environments: [{ name: environment.name || 'Imported environment', variables }] };
		return { data: normalizeWorkspace(data), notes: [] };
	}

	throw new Error('Unsupported file. Use a Postman collection (v2.0 or v2.1), a Postman environment, or a workspace export.');
}

/* ---------- Export (secret values are always blanked) ---------- */

const exportRows = (rows) =>
	rows.map((r) => ({
		key: r.key,
		value: r.value,
		...(r.description ? { description: r.description } : {}),
		...(r.enabled ? {} : { disabled: true })
	}));

const exportVariables = (variables) =>
	variables.map((v) => ({
		key: v.key,
		value: v.value,
		type: isSecretVariable(v) ? 'secret' : 'default',
		enabled: v.enabled
	}));

/** Collection and folder variables flag disabled entries differently from environments. */
const exportGroupVariables = (variables) =>
	exportVariables(variables).map(({ enabled, ...v }) => (enabled ? v : { ...v, disabled: true }));

function exportUrl(request) {
	const { baseUrl } = splitBaseAndQuery(request.url);
	const url = { raw: buildResolvedUrl(baseUrl, request.params) };
	const match = baseUrl.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/:@]+)(?::([^/@]+))?(\/.*)?$/i);
	if (match) {
		const [, protocol, host, port, path] = match;
		if (protocol) url.protocol = protocol;
		url.host = host.includes('{{') ? [host] : host.split('.');
		if (port) url.port = port;
		if (path) url.path = path.slice(1).split('/');
	} else {
		url.host = [baseUrl];
	}
	if (request.params.length) url.query = exportRows(request.params);
	return url;
}

function exportBody({ bodyType, bodyData }) {
	if (RAW_LANGUAGES.includes(bodyType)) {
		return { mode: 'raw', raw: bodyData.raw, options: { raw: { language: bodyType } } };
	}
	if (bodyType === 'urlencoded') return { mode: 'urlencoded', urlencoded: exportRows(bodyData.urlencoded) };
	if (bodyType === 'multipart') {
		return {
			mode: 'formdata',
			formdata: bodyData.multipart.map((r) => ({
				key: r.key,
				type: r.type,
				...(r.type === 'file' ? { src: [] } : { value: r.value }),
				...(r.enabled ? {} : { disabled: true })
			}))
		};
	}
	if (bodyType === 'binary') return { mode: 'file', file: {} };
	return undefined;
}

function exportAuth({ type, basic, bearer, apiKey }) {
	const fields = (obj) => Object.entries(obj).map(([key, value]) => ({ key, value, type: 'string' }));
	if (type === 'basic') return { type, basic: fields(basic) };
	if (type === 'bearer') return { type, bearer: fields({ token: bearer.token }) };
	if (type === 'apikey') return { type, apikey: fields({ key: apiKey.key, value: apiKey.value, in: apiKey.addTo }) };
	return { type: 'noauth' };
}

function exportRequest({ name, request }) {
	const header = exportRows(request.headers);
	const { type, customHeader } = request.authConfig;
	if (type === 'custom' && customHeader.key) header.push({ key: customHeader.key, value: customHeader.value });
	return {
		name,
		request: {
			method: request.method,
			header,
			auth: exportAuth(request.authConfig),
			body: exportBody(request),
			url: exportUrl(request)
		},
		response: []
	};
}

/** Export a group (with everything nested in it) as a Postman v2.1 collection. */
export function exportCollection(state, groupId) {
	const ws = serializeWorkspace(state);
	const ids = groupSubtreeIds(ws.groups, groupId);
	const root = ws.groups.find((g) => g.id === groupId);

	const items = (parentId) => [
		...ws.groups
			.filter((g) => ids.has(g.id) && g.parentId === parentId)
			.map((g) => ({
				name: g.name,
				item: items(g.id),
				...(g.variables.length ? { variable: exportGroupVariables(g.variables) } : {})
			})),
		...ws.requests.filter((r) => r.groupId === parentId).map(exportRequest)
	];

	return {
		info: { name: root.name, schema: SCHEMA_V21 },
		item: items(groupId),
		variable: exportGroupVariables(root.variables)
	};
}

export function exportEnvironment(name, variables, scope = 'environment') {
	const { globals: safe } = serializeWorkspace({ globals: variables });
	return { name, values: exportVariables(safe), _postman_variable_scope: scope };
}

export function exportWorkspace(state) {
	return { format: WORKSPACE_FORMAT, version: 1, ...serializeWorkspace(state) };
}
