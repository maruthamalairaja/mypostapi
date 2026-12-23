/**
 * Secret redaction for saved history.
 * Secrets are never stored in the Drive backup; users re-enter them after loading an entry.
 */

const SENSITIVE_KEY =
	/auth|token|secret|passw|pwd|api[-_]?key|apikey|key|cookie|session|signature|credential|bearer|jwt|sig$|otp|pin$/i;

export const isSensitiveKey = (name) => SENSITIVE_KEY.test(String(name || ''));

/**
 * True for values made only of {{variable}} references (optionally "Bearer {{x}}"):
 * they name a secret rather than contain one.
 */
function isTemplateOnly(value) {
	const text = String(value ?? '');
	const rest = text.replace(/\{\{[^{}]+\}\}/g, '');
	return rest !== text && /^\s*(?:(?:bearer|basic|token)\s+)?[\s:]*$/i.test(rest);
}

/** Blank the value of key/value rows (headers, params, urlencoded) whose key looks sensitive. */
function redactRows(rows, counter) {
	return (Array.isArray(rows) ? rows : []).map((row) => {
		if (row && row.value && isSensitiveKey(row.key) && !isTemplateOnly(row.value)) {
			counter.n++;
			return { ...row, value: counter.mask };
		}
		return { ...row };
	});
}

/** Strip user:pass@ and sensitive query-string values from a URL string (works on partial/templated URLs). */
function redactUrl(url, counter) {
	let out = String(url || '');
	out = out.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#@\s]+)@/i, (m, scheme, userInfo) => {
		if (isTemplateOnly(userInfo)) return m;
		counter.n++;
		return scheme;
	});
	out = out.replace(/([?&])([^=&#]+)=([^&#]*)/g, (m, sep, key, val) => {
		if (val && isSensitiveKey(decodeURIComponentSafe(key)) && !isTemplateOnly(val)) {
			counter.n++;
			return `${sep}${key}=${counter.mask}`;
		}
		return m;
	});
	return out;
}

function decodeURIComponentSafe(s) {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

function redactJsonValue(node, counter) {
	if (Array.isArray(node)) return node.map((n) => redactJsonValue(n, counter));
	if (node && typeof node === 'object') {
		const out = {};
		for (const [k, v] of Object.entries(node)) {
			if (isSensitiveKey(k) && v !== null && v !== '' && typeof v !== 'object' && !isTemplateOnly(v)) {
				counter.n++;
				out[k] = counter.mask;
			} else {
				out[k] = redactJsonValue(v, counter);
			}
		}
		return out;
	}
	return node;
}

/** Raw body: redact sensitive JSON keys when parsable; otherwise redact key=value / "key": "value" patterns. */
function redactRawBody(raw, counter) {
	if (!raw) return '';
	try {
		const before = counter.n;
		const redacted = redactJsonValue(JSON.parse(raw), counter);
		// Keep the author's formatting when there was nothing to remove.
		return counter.n === before ? String(raw) : JSON.stringify(redacted, null, 2);
	} catch {
		return String(raw).replace(
			/((?:^|[\s&,{(])["']?[\w.-]*(?:auth|token|secret|passw|pwd|key|cookie|session|signature|credential|bearer|jwt)[\w.-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\{\{[^{}]+\}\}|[^\s&,;)}]+)/gim,
			(m, prefix, value) => {
				if (isTemplateOnly(value.replace(/^["']|["']$/g, ''))) return m;
				counter.n++;
				return `${prefix}"${counter.mask}"`;
			}
		);
	}
}

function redactSecret(value, counter) {
	if (!value) return '';
	if (isTemplateOnly(value)) return value;
	counter.n++;
	return counter.mask;
}

/**
 * Returns a copy of a sanitized request snapshot with every secret removed.
 * `redactedCount` tells the caller how many values were removed.
 * `mask` is written in place of each one (blank by default).
 */
export function redactSnapshot(snap, mask = '') {
	const counter = { n: 0, mask };
	const auth = snap.authConfig || { type: 'none' };

	const authConfig = { ...auth };
	if (auth.basic) {
		authConfig.basic = { ...auth.basic, password: redactSecret(auth.basic.password, counter) };
	}
	if (auth.bearer) {
		authConfig.bearer = { ...auth.bearer, token: redactSecret(auth.bearer.token, counter) };
	}
	if (auth.apiKey) {
		authConfig.apiKey = { ...auth.apiKey, value: redactSecret(auth.apiKey.value, counter) };
	}
	if (auth.customHeader) {
		authConfig.customHeader = { ...auth.customHeader, value: redactSecret(auth.customHeader.value, counter) };
	}

	const request = {
		...snap,
		url: redactUrl(snap.url, counter),
		params: redactRows(snap.params, counter),
		headers: redactRows(snap.headers, counter),
		bodyData: {
			...snap.bodyData,
			raw: redactRawBody(snap.bodyData?.raw, counter),
			urlencoded: redactRows(snap.bodyData?.urlencoded, counter),
			multipart: (snap.bodyData?.multipart || []).map((row) =>
				row && row.value && isSensitiveKey(row.key) && !isTemplateOnly(row.value) ? ((counter.n++), { ...row, value: counter.mask }) : { ...row }
			)
		},
		authConfig
	};

	return { request, redactedCount: counter.n };
}
