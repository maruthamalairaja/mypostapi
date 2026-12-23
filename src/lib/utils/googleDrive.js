const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export const APP_FOLDER_NAME = 'SAM API CLIENT';
export const HISTORY_FILE_NAME = 'history.enc.json';
export const WORKSPACE_FILE_NAME = 'workspace.enc.json';

export class DriveAuthError extends Error {
	constructor(message = 'Google Drive session expired. Please sign in again.') {
		super(message);
		this.name = 'DriveAuthError';
	}
}

async function driveFetch(url, accessToken, options = {}) {
	const res = await fetch(url, {
		...options,
		headers: {
			Authorization: `Bearer ${accessToken}`,
			...(options.headers || {})
		}
	});

	if (res.status === 401) {
		throw new DriveAuthError();
	}

	if (!res.ok) {
		let detail = `Google Drive request failed (${res.status})`;
		try {
			const errBody = await res.json();
			if (errBody?.error?.message) detail = errBody.error.message;
		} catch {
			// Ignore JSON parse error
		}
		const error = new Error(detail);
		error.status = res.status;
		throw error;
	}

	return res;
}

/**
 * Finds or creates the dedicated "SAM API CLIENT" folder in Google Drive.
 */
export async function ensureAppFolder(accessToken) {
	const query = `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
	const searchUrl = `${DRIVE_API}/files?q=${encodeURIComponent(query)}&spaces=drive&fields=files(id,name)&pageSize=5`;

	const searchRes = await driveFetch(searchUrl, accessToken);
	const searchData = await searchRes.json();
	if (searchData.files && searchData.files.length > 0) {
		return searchData.files[0].id;
	}

	const createRes = await driveFetch(`${DRIVE_API}/files?fields=id`, accessToken, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			name: APP_FOLDER_NAME,
			mimeType: 'application/vnd.google-apps.folder'
		})
	});
	const created = await createRes.json();
	return created.id;
}

/**
 * Finds a vault file inside the app folder, or returns null if not created yet.
 * @returns {Promise<{ id: string, checksum: string } | null>}
 */
export async function findVaultFile(accessToken, folderId, fileName) {
	const query = `name = '${fileName}' and '${folderId}' in parents and trashed = false`;
	const searchUrl = `${DRIVE_API}/files?q=${encodeURIComponent(query)}&spaces=drive&fields=files(id,md5Checksum)&pageSize=5`;

	const res = await driveFetch(searchUrl, accessToken);
	const data = await res.json();
	const file = data.files?.[0];
	return file ? { id: file.id, checksum: file.md5Checksum } : null;
}

/**
 * Current content checksum of a file, or null if it was deleted or trashed.
 */
export async function getFileChecksum(accessToken, fileId) {
	try {
		const res = await driveFetch(
			`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=md5Checksum,trashed`,
			accessToken
		);
		const data = await res.json();
		return data.trashed ? null : data.md5Checksum;
	} catch (err) {
		if (err.status === 404) return null;
		throw err;
	}
}

/**
 * Reads and parses an encrypted JSON file from Google Drive.
 */
export async function readVaultFile(accessToken, fileId) {
	const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, accessToken);
	return res.json();
}

/**
 * Creates (fileId null) or updates a vault file inside the SAM API CLIENT folder.
 * @returns {Promise<{ id: string, checksum: string }>}
 */
export async function writeVaultFile(accessToken, folderId, fileName, fileId, payload) {
	const jsonPayload = JSON.stringify(payload);

	if (fileId) {
		const res = await driveFetch(
			`${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id,md5Checksum`,
			accessToken,
			{
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: jsonPayload
			}
		);
		const updated = await res.json();
		return { id: updated.id || fileId, checksum: updated.md5Checksum };
	}

	const boundary = `sam_api_boundary_${Date.now()}`;
	const metadata = JSON.stringify({
		name: fileName,
		parents: [folderId],
		mimeType: 'application/json'
	});

	const multipartBody =
		`--${boundary}\r\n` +
		`Content-Type: application/json; charset=UTF-8\r\n\r\n` +
		`${metadata}\r\n` +
		`--${boundary}\r\n` +
		`Content-Type: application/json\r\n\r\n` +
		`${jsonPayload}\r\n` +
		`--${boundary}--`;

	const res = await driveFetch(
		`${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,md5Checksum`,
		accessToken,
		{
			method: 'POST',
			headers: {
				'Content-Type': `multipart/related; boundary=${boundary}`
			},
			body: multipartBody
		}
	);
	const created = await res.json();
	return { id: created.id, checksum: created.md5Checksum };
}
