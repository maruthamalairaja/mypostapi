<script>
	import { createEventDispatcher } from 'svelte';
	import { workspaceStore } from '$lib/stores/workspace.js';
	import { groupPath } from '$lib/utils/workspaceModel.js';

	export let dirty = false;
	export let sidebarOpen = true;
	export let canCopyCode = false;

	const dispatch = createEventDispatcher();

	$: active = $workspaceStore.requests.find((r) => r.id === $workspaceStore.activeRequestId);
	$: path = active ? groupPath($workspaceStore.groups, active.groupId) : [];
</script>

<div class="request-bar">
	<button type="button" class="btn btn-sm" aria-expanded={sidebarOpen} on:click={() => (sidebarOpen = !sidebarOpen)}>
		{sidebarOpen ? 'Hide collections' : 'Collections'}
	</button>

	<div class="title">
		{#each path as group (group.id)}
			<span class="crumb">{group.name}</span><span class="crumb" aria-hidden="true">/</span>
		{/each}
		<span class="name">{active ? active.name : 'Unsaved request'}</span>
		{#if active && dirty}<span class="edited">Edited</span>{/if}
	</div>

	<div class="actions">
		<select
			aria-label="Active environment"
			title="Active environment"
			value={$workspaceStore.activeEnvironmentId ?? ''}
			on:change={(e) => workspaceStore.setActiveEnvironment(e.currentTarget.value)}
		>
			<option value="">No environment</option>
			{#each $workspaceStore.environments as env (env.id)}
				<option value={env.id}>{env.name}</option>
			{/each}
		</select>
		<button type="button" class="btn btn-sm" on:click={() => dispatch('code')} disabled={!canCopyCode} title="Copy as cURL or JavaScript">
			Copy as code
		</button>
		<button type="button" class="btn btn-sm" on:click={() => dispatch('new')}>New</button>
		<button type="button" class="btn btn-sm" on:click={() => dispatch('save')} disabled={active && !dirty} title="Save request (Ctrl+S)">
			Save
		</button>
		{#if active}
			<button type="button" class="btn btn-sm" on:click={() => dispatch('saveAs')}>Save as</button>
		{/if}
	</div>
</div>

<style>
	.request-bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 12px;
		flex-shrink: 0;
	}
	.title {
		flex: 1 1 160px;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
	}
	.crumb {
		color: var(--text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.edited {
		font-size: 11.5px;
		color: var(--warning);
	}
	.actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	select {
		height: 30px;
		width: 150px;
		padding: 0 8px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		font-size: 12px;
	}
</style>
