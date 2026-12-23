import { prepareHeaders, prepareRequestBody, buildResolvedUrl } from './requestBuilder.js';
import { redactSnapshot } from './redact.js';
import { resolveRequest } from './variables.js';

export const SNIPPET_FORMATS = [
	{ id: 'curl', label: 'cURL' },
	{ id: 'js', label: 'JavaScript function' }
];

const KEY_PLACEHOLDER = 'YOUR_KEY';

/**
 * Turn the request being edited into runnable code.
 * @param {'curl'|'js'} format
 * @param {object} request
 * @param {object} resolver
 * @param {{ includeKeys?: boolean, name?: string }} [options] without keys, secret variables stay
 *   as {{name}} and credentials typed into the request become a placeholder
 * @returns {{ code: string, missing: string[] }}
 */
export function generateSnippet(format, request, resolver, { includeKeys = true, name = '' } = {}) {
	const source = includeKeys ? resolver : { resolve: (text, missing) => resolver.resolve(text, missing, { keepSecrets: true }) };
	const { request: resolved, missing } = resolveRequest(request, source);
	const final = includeKeys ? resolved : redactSnapshot(resolved, KEY_PLACEHOLDER).request;
	const parts = describeRequest(final);
	return { code: format === 'js' ? toJavaScript(parts, name) : toCurl(parts), missing };
}

/** The same URL, headers and body that Send would use. */
function describeRequest({ method, url, params, headers, bodyType, bodyData, authConfig }) {
	// Basic credentials are kept readable instead of Base64 encoded.
	const { username = '', password = '' } = (authConfig?.type === 'basic' && authConfig.basic) || {};
	const basic = username || password ? `${username}:${password}` : null;

	const prepared = prepareHeaders(headers, bodyType, basic ? null : authConfig);
	if (basic) prepared.delete('Authorization');

	const body = prepareRequestBody(method, bodyType, bodyData);
	if (body !== null && !(body instanceof FormData) && !prepared.has('Content-Type')) {
		// fetch adds this itself; curl would claim the body is a URL-encoded form.
		prepared.set('Content-Type', body instanceof Blob ? body.type || 'application/octet-stream' : 'text/plain;charset=UTF-8');
	}

	// The Headers API lowercases names; show them the way they were typed.
	const typedNames = ['Authorization', 'Content-Type', authConfig?.apiKey?.key, authConfig?.customHeader?.key, ...headers.map((h) => h.key)];
	const nameFor = new Map(typedNames.filter(Boolean).map((n) => [n.trim().toLowerCase(), n.trim()]));

	return {
		method: method.toUpperCase(),
		url: buildResolvedUrl(url, params, authConfig),
		headers: [...prepared].map(([key, value]) => [nameFor.get(key) || key, value]),
		basic,
		body,
		bodyType
	};
}

const shellQuote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

function toCurl({ method, url, headers, basic, body }) {
	const args = [];
	if (method === 'HEAD') args.push('--head');
	// curl already uses POST when there is a body; forcing it would repeat the POST after a redirect.
	else if (method !== 'GET' && !(method === 'POST' && body !== null)) args.push(`--request ${method}`);

	args.push(shellQuote(url));
	if (/[[\]{}]/.test(url)) args.push('--globoff');
	if (basic) args.push(`--user ${shellQuote(basic)}`);
	for (const [key, value] of headers) {
		// "Name;" is how curl sends a header with an empty value
		args.push(`--header ${shellQuote(value ? `${key}: ${value}` : `${key};`)}`);
	}

	if (body instanceof FormData) {
		for (const [key, value] of body) {
			args.push(
				value instanceof Blob
					? `--form ${shellQuote(`${key}=@"${value.name.replace(/["\\]/g, '\\$&')}"`)}`
					: `--form-string ${shellQuote(`${key}=${value}`)}`
			);
		}
	} else if (body instanceof Blob) {
		args.push(`--data-binary ${shellQuote(`@${body.name}`)}`);
	} else if (body !== null) {
		args.push(`--data-raw ${shellQuote(body)}`);
	}
	return `curl --location ${args.join(' \\\n  ')}`;
}

const jsString = (text) => JSON.stringify(String(text));

/** "Get /users" -> getUsers. A single word gets a suffix, so "Delete" isn't a reserved word. */
function functionName(name) {
	const words = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
	if (!words.length) return 'callApi';
	if (words.length === 1) words.push('request');
	if (/^\d/.test(words[0])) words.unshift('request');
	return words
		.map((w, i) => (i ? w[0].toUpperCase() : w[0].toLowerCase()) + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1)))
		.join('');
}

/** Body as a JS expression: an object literal for JSON when that reproduces it exactly. */
function bodyExpression(body, bodyType) {
	if (bodyType === 'json') {
		try {
			const data = JSON.parse(body);
			const compact = body.replace(/("(?:\\.|[^"\\])*")|\s+/g, '$1');
			if (JSON.stringify(data) === compact) {
				return `JSON.stringify(${JSON.stringify(data, null, 2).replace(/\n/g, '\n    ')})`;
			}
		} catch {
			// Not plain JSON (e.g. an unresolved {{variable}}): send the text as it is.
		}
	}
	return jsString(body);
}

function toJavaScript({ method, url, headers, basic, body, bodyType }, name) {
	const setup = [];
	const args = [];
	const options = [`method: ${jsString(method)}`];

	const headerLines = headers.map(([key, value]) => `${jsString(key)}: ${jsString(value)}`);
	if (basic) headerLines.unshift(`"Authorization": "Basic " + btoa(${jsString(basic)})`);
	if (headerLines.length) options.push(`headers: {\n      ${headerLines.join(',\n      ')}\n    }`);

	if (body instanceof FormData) {
		setup.push('const form = new FormData();');
		for (const [key, value] of body) {
			if (value instanceof Blob) args.push(`file${args.length + 1}`);
			setup.push(`form.append(${jsString(key)}, ${value instanceof Blob ? args.at(-1) : jsString(value)});`);
		}
		options.push('body: form');
	} else if (body instanceof Blob) {
		args.push('file');
		options.push('body: file');
	} else if (body !== null) {
		options.push(`body: ${bodyExpression(body, bodyType)}`);
	}

	return `async function ${functionName(name)}(${args.join(', ')}) {
${setup.map((line) => `  ${line}\n`).join('')}  const response = await fetch(${jsString(url)}, {
    ${options.join(',\n    ')}
  });
  if (!response.ok) throw new Error(\`Request failed: \${response.status}\`);

  const isJson = response.headers.get("content-type")?.includes("json");
  return isJson ? response.json() : response.text();
}`;
}
