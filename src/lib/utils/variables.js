import { isSensitiveKey } from './redact.js';
import { splitBaseAndQuery, parseQueryParamsFromUrl, buildResolvedUrl, uid } from './requestBuilder.js';

const TEMPLATE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const RAW_BODY_TYPES = ['json', 'text', 'xml', 'html', 'javascript'];

/** Built-in variables, regenerated for every use (same names as Postman). */
const DYNAMIC_VARIABLES = {
	$guid: randomUuid,
	$randomUUID: randomUuid,
	$timestamp: () => String(Math.floor(Date.now() / 1000)),
	$isoTimestamp: () => new Date().toISOString(),
	$randomInt: () => String(Math.floor(Math.random() * 1001))
};

function randomUuid() {
	// crypto.randomUUID only exists in secure contexts; getRandomValues is always available.
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const hex = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createVariable(key = '', value = '') {
	return { id: uid(), enabled: true, key, value, secret: null };
}

/**
 * A variable is secret when the user marked it so or, until they choose
 * (`secret: null`), when its name looks like a credential.
 */
export function isSecretVariable(variable) {
	return variable.secret ?? isSensitiveKey(variable.key);
}

/**
 * Build a resolver from variable scopes.
 * @param {Array<{ label: string, variables: Array }>} scopes lowest priority first
 */
export function createResolver(scopes = []) {
	const entries = new Map();
	for (const { label, variables } of scopes) {
		for (const v of variables) {
			const key = v.key.trim();
			if (!v.enabled || !key) continue;
			entries.set(key, { value: v.value, scope: label, secret: isSecretVariable(v) });
		}
	}

	function expand(text, missing, stack, keepSecrets) {
		return String(text ?? '').replace(TEMPLATE, (match, name) => {
			if (Object.hasOwn(DYNAMIC_VARIABLES, name)) return DYNAMIC_VARIABLES[name]();
			const entry = entries.get(name);
			if (keepSecrets && entry?.secret) return match;
			// Secret values are not persisted, so a blank one means "needs re-entering".
			if (!entry || stack.includes(name) || (entry.secret && entry.value === '')) {
				missing.add(name);
				return match;
			}
			return expand(entry.value, missing, [...stack, name], keepSecrets);
		});
	}

	return {
		/**
		 * Replace {{name}} references; unresolved names are added to `missing` and left as-is.
		 * With `keepSecrets`, references to secret variables are left as-is too.
		 */
		resolve: (text, missing = new Set(), { keepSecrets = false } = {}) => expand(text, missing, [], keepSecrets),
		lookup(name) {
			if (Object.hasOwn(DYNAMIC_VARIABLES, name)) {
				return { value: 'generated on send', scope: 'Built-in', secret: false };
			}
			return entries.get(name) || null;
		}
	};
}

/** Copy of the request with `fn` applied to each piece of text that will actually be sent. */
function mapActiveText(request, fn) {
	const mapRows = (rows) =>
		(rows || []).map((row) =>
			row.enabled ? { ...row, key: fn(row.key), value: row.file ? row.value : fn(row.value) } : row
		);

	const { bodyType, bodyData, authConfig } = request;
	const out = {
		...request,
		url: fn(splitBaseAndQuery(request.url.trim()).baseUrl),
		params: mapRows(request.params),
		headers: mapRows(request.headers)
	};

	if (!['GET', 'HEAD'].includes(request.method)) {
		if (RAW_BODY_TYPES.includes(bodyType)) out.bodyData = { ...bodyData, raw: fn(bodyData.raw) };
		else if (bodyType === 'urlencoded' || bodyType === 'multipart') {
			out.bodyData = { ...bodyData, [bodyType]: mapRows(bodyData[bodyType]) };
		}
	}

	const section = { basic: 'basic', bearer: 'bearer', apikey: 'apiKey', custom: 'customHeader' }[authConfig?.type];
	if (section) {
		const fields = { ...authConfig[section] };
		for (const name of ['username', 'password', 'token', 'key', 'value']) {
			if (typeof fields[name] === 'string') fields[name] = fn(fields[name]);
		}
		out.authConfig = { ...authConfig, [section]: fields };
	}
	return out;
}

/**
 * Substitute variables throughout a request.
 * @returns {{ request: object, missing: string[] }}
 */
export function resolveRequest(request, resolver) {
	const missing = new Set();
	const resolved = mapActiveText(request, (text) => resolver.resolve(text, missing));
	// A base URL variable may carry its own query string; keep it as leading params.
	resolved.params = [...parseQueryParamsFromUrl(resolved.url), ...resolved.params];
	return { request: resolved, missing: [...missing] };
}

/** Final URL (with variables applied) for display and validation. */
export function resolveUrl(url, params, authConfig, resolver) {
	const { request, missing } = resolveRequest(
		{ method: 'GET', url: url || '', params, headers: [], bodyType: 'none', bodyData: {}, authConfig },
		resolver
	);
	return { url: buildResolvedUrl(request.url, request.params, request.authConfig), missing };
}

/** Names of every variable the request refers to, in order of first use. */
export function usedVariables(request) {
	const names = new Set();
	mapActiveText(request, (text) => {
		for (const match of String(text ?? '').matchAll(TEMPLATE)) names.add(match[1]);
		return text;
	});
	return [...names];
}

/**
 * Swap {{refs}} for a same-length JSON-safe filler, so bodies such as
 * {"id": {{userId}}} validate and error positions still line up.
 */
export function maskTemplates(text) {
	return String(text || '').replace(TEMPLATE, (match) => '0'.padEnd(match.length, ' '));
}
