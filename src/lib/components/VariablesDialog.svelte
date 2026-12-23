<script>
	import { createEventDispatcher } from 'svelte';
	import Modal from './Modal.svelte';
	import { createVariable, isSecretVariable } from '$lib/utils/variables.js';

	export let title;
	export let subtitle = '';
	/** Environment name; null hides the field */
	export let name = null;
	export let variables = [];

	const dispatch = createEventDispatcher();
	const hasName = name !== null;

	// Edit a copy so Cancel discards changes
	let rows = variables.length ? variables.map((v) => ({ ...v })) : [createVariable()];
	$: canSave = !hasName || Boolean(name.trim());

	function addRow() {
		rows = [...rows, createVariable()];
	}

	function removeRow(id) {
		rows = rows.filter((r) => r.id !== id);
	}

	function toggleSecret(row) {
		row.secret = !isSecretVariable(row);
		rows = rows;
	}

	function handleSubmit() {
		if (!canSave) return;
		dispatch('submit', {
			name: hasName ? name.trim() : null,
			variables: rows.filter((r) => r.key.trim() || r.value).map((r) => ({ ...r, key: r.key.trim() }))
		});
	}
</script>

<Modal {title} {subtitle} wide on:close>
	<form on:submit|preventDefault={handleSubmit}>
		<div class="scroll">
			{#if hasName}
				<label class="name-field">
					<span>Environment name</span>
					<input type="text" class="text-input" bind:value={name} placeholder="e.g. Staging" data-autofocus autocomplete="off" />
				</label>
			{/if}

			<div class="rows">
				{#each rows as row (row.id)}
					{@const secret = isSecretVariable(row)}
					<div class="row" class:disabled={!row.enabled}>
						<label class="switch-toggle" title="Enable or disable variable">
							<input type="checkbox" bind:checked={row.enabled} aria-label="Variable enabled" />
							<span class="switch-track"><span class="switch-thumb"></span></span>
						</label>
						<input
							type="text"
							class="text-input mono"
							placeholder="Variable"
							aria-label="Variable name"
							bind:value={row.key}
							spellcheck="false"
							autocomplete="off"
						/>
						{#if secret}
							<input
								type="password"
								class="text-input mono"
								placeholder="Enter value (not saved)"
								aria-label="Secret value"
								bind:value={row.value}
								autocomplete="new-password"
							/>
						{:else}
							<input
								type="text"
								class="text-input mono"
								placeholder="Value"
								aria-label="Value"
								bind:value={row.value}
								spellcheck="false"
								autocomplete="off"
							/>
						{/if}
						<button
							type="button"
							class="secret-btn"
							class:active={secret}
							aria-pressed={secret}
							on:click={() => toggleSecret(row)}
							title={secret ? 'Secret: masked and never saved or exported' : 'Mark as secret'}
						>
							Secret
						</button>
						<button type="button" class="remove" on:click={() => removeRow(row.id)} aria-label="Delete variable">
							&times;
						</button>
					</div>
				{/each}
			</div>
			<button type="button" class="btn btn-ghost btn-sm" on:click={addRow}>+ Add variable</button>
		</div>

		<footer>
			<p>
				Use a variable as <code>{'{{name}}'}</code> in URLs, params, headers, body and authorization. Secret values
				stay in this tab only and must be re-entered next time.
			</p>
			<div class="actions">
				<button type="button" class="btn" on:click={() => dispatch('close')}>Cancel</button>
				<button type="submit" class="btn btn-primary" disabled={!canSave}>Save</button>
			</div>
		</footer>
	</form>
</Modal>

<style>
	form {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	.scroll {
		padding: 16px 18px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
	}
	.name-field {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted);
	}
	.rows {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.row {
		display: grid;
		grid-template-columns: auto minmax(0, 2fr) minmax(0, 3fr) auto auto;
		align-items: center;
		gap: 8px;
	}
	.row.disabled .text-input {
		opacity: 0.55;
	}
	.text-input {
		width: 100%;
		height: 34px;
		padding: 0 10px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		color: var(--text);
		font-size: 13px;
	}
	.mono {
		font-family: var(--font-mono);
		font-size: 12.5px;
	}
	.secret-btn {
		height: 34px;
		padding: 0 10px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		background: transparent;
		color: var(--text-muted);
		font-size: 11.5px;
		cursor: pointer;
	}
	.secret-btn.active {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
	}
	.remove {
		background: transparent;
		border: 0;
		color: var(--text-muted);
		font-size: 18px;
		line-height: 1;
		padding: 6px;
		cursor: pointer;
	}
	.remove:hover {
		color: var(--danger);
	}
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 14px 18px;
		border-top: 1px solid var(--border);
	}
	footer p {
		margin: 0;
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
	}
	code {
		font-family: var(--font-mono);
		color: var(--accent);
	}
	.actions {
		display: flex;
		gap: 8px;
	}
	@media (max-width: 600px) {
		.row {
			grid-template-columns: auto minmax(0, 1fr) auto auto;
		}
		.row > .text-input:nth-of-type(2) {
			grid-column: 2 / -1;
			grid-row: 2;
		}
		footer {
			flex-direction: column;
			align-items: stretch;
		}
		.actions {
			justify-content: flex-end;
		}
	}
</style>
