<script>
	import { authStore } from '$lib/stores/auth.js';
	import { historyStore } from '$lib/stores/history.js';
	import { toast } from '$lib/stores/toast.js';

	let passphrase = '';
	let confirmPassphrase = '';
	let localError = '';
	let showResetConfirm = false;

	$: isOpen = $historyStore.needsPassphrasePrompt;
	$: hasExisting = $historyStore.hasExistingVault;
	$: loading = $historyStore.loading;

	function resetFields() {
		passphrase = '';
		confirmPassphrase = '';
		localError = '';
		showResetConfirm = false;
	}

	function handleClose() {
		resetFields();
		historyStore.closePassphrasePrompt();
	}

	async function handleSubmit() {
		localError = '';
		if (passphrase.length < 4) {
			localError = 'Passphrase must be at least 4 characters.';
			return;
		}
		if (!hasExisting && passphrase !== confirmPassphrase) {
			localError = 'Passphrases do not match.';
			return;
		}

		try {
			await historyStore.unlockWithPassphrase(passphrase);
			resetFields();
			toast(
				hasExisting ? 'Encrypted vault unlocked from Google Drive' : 'Encrypted vault created in Google Drive',
				'success',
				3000
			);
		} catch (err) {
			localError = err.message || 'Failed to unlock vault.';
		}
	}

	async function handleResetVault() {
		localError = '';
		if (passphrase.length < 4) {
			localError = 'Enter a new passphrase (at least 4 characters) to reset the vault.';
			return;
		}
		try {
			await historyStore.resetVaultWithNewPassphrase(passphrase);
			resetFields();
			toast('Vault reset with new passphrase in Google Drive', 'info', 3000);
		} catch (err) {
			localError = err.message || 'Failed to reset vault.';
		}
	}
</script>

{#if isOpen}
	<!-- svelte-ignore a11y-click-events-have-key-events -->
	<!-- svelte-ignore a11y-no-static-element-interactions -->
	<div class="modal-backdrop" on:click|self={handleClose}>
		<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="vault-modal-title">
			<div class="modal-header">
				<div class="modal-title-wrap">
					<span class="vault-icon" aria-hidden="true">
						<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
							<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
							<path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
						</svg>
					</span>
					<div>
						<h2 id="vault-modal-title">
							{hasExisting ? 'Unlock Encrypted Vault' : 'Set Encryption Passphrase'}
						</h2>
						<p class="modal-sub">
							{hasExisting
								? 'Enter your passphrase to decrypt your history, collections and environments'
								: 'Your history, collections and environments are encrypted locally (AES-GCM) before saving to Google Drive'}
						</p>
					</div>
				</div>
				<button type="button" class="close-btn" on:click={handleClose} aria-label="Close modal">
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
						<line x1="18" y1="6" x2="6" y2="18"></line>
						<line x1="6" y1="6" x2="18" y2="18"></line>
					</svg>
				</button>
			</div>

			<form class="modal-body" on:submit|preventDefault={showResetConfirm ? handleResetVault : handleSubmit}>
				<label class="field-label">
					<span>{showResetConfirm ? 'New Vault Passphrase' : 'Vault Passphrase'}</span>
					<input
						type="password"
						class="field-input"
						bind:value={passphrase}
						placeholder="Enter secret passphrase..."
						autocomplete={hasExisting ? 'current-password' : 'new-password'}
						disabled={loading}
					/>
				</label>

				{#if !hasExisting && !showResetConfirm}
					<label class="field-label">
						<span>Confirm Passphrase</span>
						<input
							type="password"
							class="field-input"
							bind:value={confirmPassphrase}
							placeholder="Re-enter passphrase..."
							autocomplete="new-password"
							disabled={loading}
						/>
					</label>
				{/if}

				{#if localError}
					<div class="error-banner" role="alert">{localError}</div>
				{/if}

				<label class="remember-row">
					<input
						type="checkbox"
						checked={$authStore.remember}
						on:change={(e) => authStore.setRemember(e.currentTarget.checked)}
					/>
					<span>
						Remember my Google sign-in on this browser
						<small>Use only on a device you trust. Signing out forgets it.</small>
					</span>
				</label>

				<div class="info-note">
					Passphrase is kept in memory for this tab session only and is never sent to Google or saved to disk.
				</div>

				<div class="modal-actions">
					<button type="button" class="btn-secondary" on:click={handleClose} disabled={loading}>
						Skip for now
					</button>
					<button type="submit" class="btn-primary" disabled={loading}>
						{#if loading}
							{hasExisting ? 'Decrypting...' : 'Creating...'}
						{:else if showResetConfirm}
							Overwrite & Reset Vault
						{:else}
							{hasExisting ? 'Unlock Vault' : 'Create & Sync'}
						{/if}
					</button>
				</div>

				{#if hasExisting}
					<div class="reset-row">
						{#if !showResetConfirm}
							<button
								type="button"
								class="link-btn"
								on:click={() => {
									showResetConfirm = true;
									localError = '';
								}}
							>
								Forgot passphrase? Reset encrypted Drive vault
							</button>
						{:else}
							<span class="reset-warn">
								Warning: This permanently replaces your encrypted history, collections and environments in Drive with an empty vault.
								<button type="button" class="link-btn" on:click={() => (showResetConfirm = false)}>
									Cancel reset
								</button>
							</span>
						{/if}
					</div>
				{/if}
			</form>
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 120;
		background: rgba(10, 6, 7, 0.72);
		backdrop-filter: blur(6px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}
	.modal-card {
		width: 100%;
		max-width: 440px;
		background: var(--bg-elevated);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--card-shadow-hover);
		overflow: hidden;
	}
	.modal-header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 18px 20px 14px;
		border-bottom: 1px solid var(--border);
	}
	.modal-title-wrap {
		display: flex;
		align-items: flex-start;
		gap: 12px;
	}
	.vault-icon {
		width: 34px;
		height: 34px;
		border-radius: var(--radius-sm);
		background: var(--accent-soft);
		border: 1px solid var(--border-strong);
		color: var(--accent);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 16px;
		font-weight: 700;
		color: var(--text);
	}
	.modal-sub {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--text-muted);
		line-height: 1.4;
	}
	.close-btn {
		background: transparent;
		border: 0;
		color: var(--text-muted);
		cursor: pointer;
		padding: 4px;
		border-radius: 4px;
	}
	.close-btn:hover {
		color: var(--text);
		background: var(--bg-surface);
	}
	.modal-body {
		padding: 18px 20px 20px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.field-label {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted);
	}
	.field-input {
		width: 100%;
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		color: var(--text);
		font-family: var(--font-mono);
		font-size: 13px;
		outline: none;
	}
	.field-input:focus {
		border-color: var(--accent);
		box-shadow: 0 0 0 2px var(--accent-soft);
	}
	.error-banner {
		padding: 9px 12px;
		border-radius: var(--radius-sm);
		background: rgba(239, 68, 68, 0.12);
		border: 1px solid rgba(239, 68, 68, 0.35);
		color: var(--danger);
		font-size: 12.5px;
	}
	.remember-row {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		font-size: 12.5px;
		color: var(--text);
		cursor: pointer;
	}
	.remember-row input {
		margin: 2px 0 0;
		accent-color: var(--accent);
	}
	.remember-row small {
		display: block;
		margin-top: 2px;
		font-size: 11.5px;
		color: var(--text-faint);
	}
	.info-note {
		font-size: 11.5px;
		color: var(--text-faint);
		line-height: 1.45;
	}
	.modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
		margin-top: 2px;
	}
	.btn-secondary {
		padding: 8px 14px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		color: var(--text-muted);
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.btn-secondary:hover:not(:disabled) {
		color: var(--text);
		background: var(--bg-surface);
	}
	.btn-primary {
		padding: 8px 16px;
		border-radius: var(--radius-sm);
		border: 0;
		background: var(--accent);
		color: #ffffff;
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.btn-primary:hover:not(:disabled) {
		background: var(--accent-hover);
	}
	.btn-primary:disabled,
	.btn-secondary:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.reset-row {
		padding-top: 6px;
		border-top: 1px solid var(--border);
		font-size: 11.5px;
	}
	.link-btn {
		background: transparent;
		border: 0;
		padding: 0;
		color: var(--text-muted);
		text-decoration: underline;
		font-size: 11.5px;
		cursor: pointer;
	}
	.link-btn:hover {
		color: var(--accent);
	}
	.reset-warn {
		color: var(--warning);
		display: flex;
		flex-direction: column;
		gap: 4px;
		align-items: flex-start;
	}
</style>
