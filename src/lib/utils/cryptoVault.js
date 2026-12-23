const DEFAULT_ITERATIONS = 150000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export class InvalidPassphraseError extends Error {
	constructor(message = 'Incorrect passphrase. Unable to decrypt saved data.') {
		super(message);
		this.name = 'InvalidPassphraseError';
	}
}

function bytesToBase64(bytes) {
	let binary = '';
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

function base64ToBytes(base64) {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

async function deriveAesKey(passphrase, salt, iterations = DEFAULT_ITERATIONS) {
	if (!passphrase || typeof passphrase !== 'string') {
		throw new InvalidPassphraseError('Passphrase is required.');
	}
	if (typeof crypto === 'undefined' || !crypto.subtle) {
		throw new Error('Web Crypto API is unavailable in this browser context.');
	}

	const encoder = new TextEncoder();
	const keyMaterial = await crypto.subtle.importKey(
		'raw',
		encoder.encode(passphrase),
		'PBKDF2',
		false,
		['deriveKey']
	);

	return crypto.subtle.deriveKey(
		{
			name: 'PBKDF2',
			salt,
			iterations,
			hash: 'SHA-256'
		},
		keyMaterial,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt']
	);
}

/**
 * Encrypts any JSON-serializable value with AES-GCM using a PBKDF2-derived key.
 * @param {*} value
 * @param {string} passphrase
 */
export async function encryptJson(value, passphrase) {
	const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const key = await deriveAesKey(passphrase, salt, DEFAULT_ITERATIONS);

	const encoded = new TextEncoder().encode(JSON.stringify(value));
	const encryptedBuffer = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv },
		key,
		encoded
	);

	return {
		version: 1,
		kdf: 'PBKDF2-SHA256',
		iterations: DEFAULT_ITERATIONS,
		salt: bytesToBase64(salt),
		iv: bytesToBase64(iv),
		ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer))
	};
}

/**
 * Decrypts an encrypted vault payload back into the original value.
 * Throws InvalidPassphraseError if decryption or JSON parsing fails.
 * @param {object} payload
 * @param {string} passphrase
 */
export async function decryptJson(payload, passphrase) {
	if (!payload || payload.version !== 1 || !payload.salt || !payload.iv || !payload.ciphertext) {
		throw new InvalidPassphraseError('Unrecognized encrypted vault format.');
	}

	const salt = base64ToBytes(payload.salt);
	const iv = base64ToBytes(payload.iv);
	const ciphertext = base64ToBytes(payload.ciphertext);
	const iterations = Number(payload.iterations) || DEFAULT_ITERATIONS;

	const key = await deriveAesKey(passphrase, salt, iterations);

	let decryptedBuffer;
	try {
		decryptedBuffer = await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv },
			key,
			ciphertext
		);
	} catch {
		throw new InvalidPassphraseError();
	}

	try {
		const json = new TextDecoder().decode(decryptedBuffer);
		return JSON.parse(json);
	} catch {
		throw new InvalidPassphraseError('Decrypted vault data is invalid.');
	}
}
