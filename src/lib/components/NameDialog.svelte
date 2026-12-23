<script>
	import { createEventDispatcher } from 'svelte';
	import Modal from './Modal.svelte';

	export let title;
	export let subtitle = '';
	export let name = '';
	export let submitLabel = 'Save';
	/** Pass [{ id, label }] to let the user pick a location; null hides the field */
	export let locations = null;
	export let locationLabel = 'Group';
	export let rootLabel = 'No group';
	export let locationId = null;

	const dispatch = createEventDispatcher();

	function handleSubmit() {
		const trimmed = name.trim();
		if (trimmed) dispatch('submit', { name: trimmed, locationId: locationId || null });
	}
</script>

<Modal {title} {subtitle} on:close>
	<form on:submit|preventDefault={handleSubmit}>
		<label>
			<span>Name</span>
			<input type="text" bind:value={name} data-autofocus autocomplete="off" />
		</label>
		{#if locations}
			<label>
				<span>{locationLabel}</span>
				<select bind:value={locationId}>
					<option value={null}>{rootLabel}</option>
					{#each locations as location (location.id)}
						<option value={location.id}>{location.label}</option>
					{/each}
				</select>
			</label>
		{/if}
		<div class="actions">
			<button type="button" class="btn" on:click={() => dispatch('close')}>Cancel</button>
			<button type="submit" class="btn btn-primary" disabled={!name.trim()}>{submitLabel}</button>
		</div>
	</form>
</Modal>

<style>
	form {
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-muted);
	}
	input,
	select {
		width: 100%;
		height: 38px;
		padding: 0 11px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		color: var(--text);
		font-size: 13px;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
