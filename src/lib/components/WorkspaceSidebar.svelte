<script>
	import { createEventDispatcher, tick } from 'svelte';
	import GroupTree from './GroupTree.svelte';
	import NameDialog from './NameDialog.svelte';
	import VariablesDialog from './VariablesDialog.svelte';
	import { workspaceStore } from '$lib/stores/workspace.js';
	import { toast } from '$lib/stores/toast.js';
	import { groupOptions, groupPath, groupSubtreeIds } from '$lib/utils/workspaceModel.js';
	import { exportCollection, exportEnvironment, exportWorkspace, parseImport } from '$lib/utils/postman.js';

	const dispatch = createEventDispatcher();

	let view = 'collections'; // 'collections' | 'environments'
	let query = '';
	let collapsed = new Set();
	let dialog = null; // { component, props, onSubmit }
	let menu = null; // { items, x, y }
	let menuElement;
	let fileInput;

	$: ({ groups, requests, environments, globals, activeRequestId, activeEnvironmentId } = $workspaceStore);
	$: isEmpty = !groups.length && !requests.length && !environments.length && !globals.length;
	$: filtered = filterTree(groups, requests, query.trim().toLowerCase());

	/** Matching requests plus the groups leading to them; a matching group keeps all its contents. */
	function filterTree(allGroups, allRequests, q) {
		if (!q) return { groups: allGroups, requests: allRequests };
		const matchedGroups = new Set(
			allGroups
				.filter((g) => groupPath(allGroups, g.id).some((p) => p.name.toLowerCase().includes(q)))
				.map((g) => g.id)
		);
		const keptRequests = allRequests.filter(
			(r) =>
				matchedGroups.has(r.groupId) ||
				`${r.name} ${r.request.method} ${r.request.url}`.toLowerCase().includes(q)
		);
		const keptGroups = new Set(
			[...matchedGroups, ...keptRequests.map((r) => r.groupId)].flatMap((id) => groupPath(allGroups, id).map((g) => g.id))
		);
		return { groups: allGroups.filter((g) => keptGroups.has(g.id)), requests: keptRequests };
	}

	function toggleGroup(id) {
		if (!collapsed.delete(id)) collapsed.add(id);
		collapsed = collapsed;
	}

	/* ---------- Menu ---------- */

	async function openMenu(event, items) {
		const rect = event.currentTarget.getBoundingClientRect();
		menu = { items, x: rect.left, y: rect.bottom + 2 };
		await tick();
		const { width, height } = menuElement.getBoundingClientRect();
		menu = {
			items,
			x: Math.max(8, Math.min(menu.x, window.innerWidth - width - 8)),
			y: Math.max(8, Math.min(menu.y, window.innerHeight - height - 8))
		};
		menuElement.querySelector('button')?.focus();
	}

	function runMenuItem(item) {
		menu = null;
		item.run();
	}

	function handleTreeMenu(event, type, item) {
		openMenu(event, type === 'group' ? groupMenu(item) : requestMenu(item));
	}

	const groupMenu = (group) => [
		{ label: 'New request', run: () => dispatch('create', group.id) },
		{ label: 'New group inside', run: () => createGroup(group.id) },
		{ label: 'Variables', run: () => editGroupVariables(group) },
		{ label: 'Rename or move', run: () => editGroup(group) },
		{ label: 'Export for Postman', run: () => download(exportCollection($workspaceStore, group.id), `${group.name}.postman_collection`) },
		{ label: 'Delete', danger: true, run: () => deleteGroup(group) }
	];

	const requestMenu = (item) => [
		{ label: 'Rename or move', run: () => editRequest(item) },
		{ label: 'Duplicate', run: () => workspaceStore.addRequest(`${item.name} copy`, item.groupId, item.request) },
		{
			label: 'Delete',
			danger: true,
			run: () => confirm(`Delete request "${item.name}"?`) && workspaceStore.deleteRequest(item.id)
		}
	];

	const environmentMenu = (env) => [
		{ label: 'Edit variables', run: () => editEnvironment(env) },
		{ label: 'Duplicate', run: () => workspaceStore.addEnvironment(`${env.name} copy`, env.variables.map(({ id, ...v }) => v)) },
		{ label: 'Export for Postman', run: () => download(exportEnvironment(env.name, env.variables), `${env.name}.postman_environment`) },
		{
			label: 'Delete',
			danger: true,
			run: () => confirm(`Delete environment "${env.name}"?`) && workspaceStore.deleteEnvironment(env.id)
		}
	];

	/* ---------- Dialogs ---------- */

	function openDialog(component, props, onSubmit) {
		dialog = { component, props, onSubmit };
	}

	function handleDialogSubmit(event) {
		dialog.onSubmit(event.detail);
		dialog = null;
	}

	function createGroup(parentId = null) {
		openDialog(
			NameDialog,
			{ title: 'New group', submitLabel: 'Create', locations: groupOptions(groups), locationId: parentId, locationLabel: 'Inside', rootLabel: 'Top level' },
			({ name, locationId }) => {
				workspaceStore.addGroup(name, locationId);
				collapsed.delete(locationId);
				collapsed = collapsed;
			}
		);
	}

	function editGroup(group) {
		openDialog(
			NameDialog,
			{
				title: 'Rename or move group',
				name: group.name,
				locations: groupOptions(groups, groupSubtreeIds(groups, group.id)),
				locationId: group.parentId,
				locationLabel: 'Inside',
				rootLabel: 'Top level'
			},
			({ name, locationId }) => workspaceStore.updateGroup(group.id, { name, parentId: locationId })
		);
	}

	function deleteGroup(group) {
		const ids = groupSubtreeIds(groups, group.id);
		const count = requests.filter((r) => ids.has(r.groupId)).length;
		if (confirm(`Delete group "${group.name}" and everything in it (${count} request${count === 1 ? '' : 's'})?`)) {
			workspaceStore.deleteGroup(group.id);
		}
	}

	function editRequest(item) {
		openDialog(
			NameDialog,
			{ title: 'Rename or move request', name: item.name, locations: groupOptions(groups), locationId: item.groupId },
			({ name, locationId }) => workspaceStore.updateRequest(item.id, { name, groupId: locationId })
		);
	}

	function editGroupVariables(group) {
		openDialog(
			VariablesDialog,
			{
				title: `Variables: ${group.name}`,
				subtitle: 'Available to every request in this group. The active environment overrides them.',
				variables: group.variables
			},
			({ variables }) => workspaceStore.updateGroup(group.id, { variables })
		);
	}

	function createEnvironment() {
		openDialog(VariablesDialog, { title: 'New environment', name: '' }, ({ name, variables }) =>
			workspaceStore.addEnvironment(name, variables)
		);
	}

	function editEnvironment(env) {
		openDialog(
			VariablesDialog,
			{ title: 'Edit environment', name: env.name, variables: env.variables },
			({ name, variables }) => workspaceStore.updateEnvironment(env.id, { name, variables })
		);
	}

	function editGlobals() {
		openDialog(
			VariablesDialog,
			{
				title: 'Global variables',
				subtitle: 'Available to every request. Group and environment variables with the same name override them.',
				variables: globals
			},
			({ variables }) => workspaceStore.setGlobals(variables)
		);
	}

	/* ---------- Import / export ---------- */

	function download(data, fileName) {
		const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `${fileName.replace(/[\\/:*?"<>|]+/g, '_')}.json`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
		toast('Exported. Passwords, tokens and secret variables were left blank.', 'info', 3500);
	}

	function exportAll() {
		download(exportWorkspace($workspaceStore), 'sam-api-workspace');
		workspaceStore.markExported();
	}

	async function handleImportFiles(event) {
		const files = [...event.currentTarget.files];
		event.currentTarget.value = '';
		for (const file of files) {
			try {
				const { data, notes } = parseImport(await file.text());
				const added = workspaceStore.importData(data);
				const summary = [
					[added.requests, 'request'],
					[added.groups, 'group'],
					[added.environments, 'environment'],
					[added.globals, 'global variable']
				]
					.filter(([count]) => count)
					.map(([count, label]) => `${count} ${label}${count === 1 ? '' : 's'}`);
				toast(summary.length ? `Imported ${summary.join(', ')}` : `${file.name}: nothing new to import`, 'success', 3500);
				for (const note of notes) toast(note, 'warning', 6000);
				if (added.requests || added.groups) view = 'collections';
				else if (added.environments || added.globals) view = 'environments';
			} catch (err) {
				toast(`${file.name}: ${err.message}`, 'error', 5000);
			}
		}
	}
</script>

<svelte:window
	on:keydown={(e) => e.key === 'Escape' && (menu = null)}
	on:resize={() => (menu = null)}
	on:scroll={() => (menu = null)}
/>

<aside class="sidebar card" aria-label="Collections and environments">
	<div class="view-tabs">
		<button type="button" class:active={view === 'collections'} aria-pressed={view === 'collections'} on:click={() => (view = 'collections')}>
			Collections
		</button>
		<button type="button" class:active={view === 'environments'} aria-pressed={view === 'environments'} on:click={() => (view = 'environments')}>
			Environments
		</button>
	</div>

	<div class="toolbar">
		{#if view === 'collections'}
			<button type="button" class="btn btn-sm" on:click={() => createGroup()}>+ Group</button>
		{:else}
			<button type="button" class="btn btn-sm" on:click={createEnvironment}>+ Environment</button>
		{/if}
		<span class="spacer"></span>
		<button type="button" class="btn btn-ghost btn-sm" on:click={() => fileInput.click()} title="Import a Postman collection, environment or workspace file">
			Import
		</button>
		<button type="button" class="btn btn-ghost btn-sm" on:click={exportAll} disabled={isEmpty} title="Export everything to one file">
			Export
		</button>
		<input type="file" accept=".json,application/json" multiple hidden bind:this={fileInput} on:change={handleImportFiles} />
	</div>

	{#if view === 'collections'}
		{#if requests.length || groups.length}
			<input type="search" class="search" placeholder="Search requests" aria-label="Search requests" bind:value={query} />
		{/if}
		<div class="scroll">
			{#if !requests.length && !groups.length}
				<p class="empty">Save a request to keep it here, or import a Postman collection.</p>
			{:else if !filtered.requests.length && !filtered.groups.length}
				<p class="empty">No requests match "{query}".</p>
			{:else}
				<GroupTree
					groups={filtered.groups}
					requests={filtered.requests}
					{activeRequestId}
					collapsed={query.trim() ? new Set() : collapsed}
					onToggle={toggleGroup}
					onOpen={(id) => dispatch('open', id)}
					onMenu={handleTreeMenu}
				/>
			{/if}
		</div>
	{:else}
		<div class="scroll">
			<button type="button" class="env-main globals" on:click={editGlobals}>
				<span class="env-name">Globals</span>
				<span class="env-count">{globals.length}</span>
			</button>
			{#each environments as env (env.id)}
				<div class="env-row" class:active={env.id === activeEnvironmentId}>
					<button type="button" class="env-main" on:click={() => editEnvironment(env)} title="Edit {env.name}">
						<span class="env-name">{env.name}</span>
						{#if env.id === activeEnvironmentId}<span class="env-active">Active</span>{/if}
						<span class="env-count">{env.variables.length}</span>
					</button>
					<button type="button" class="more" on:click={(e) => openMenu(e, environmentMenu(env))} aria-label="Actions for environment {env.name}">
						&#8943;
					</button>
				</div>
			{:else}
				<p class="empty">Create an environment for each server you use, such as Dev and Production, then switch between them.</p>
			{/each}
		</div>
	{/if}

	<div class="status" class:error={$workspaceStore.syncError} aria-live="polite">
		{#if $workspaceStore.syncError}
			<span>{$workspaceStore.syncError}</span>
			<button type="button" class="link" on:click={() => workspaceStore.retrySync()}>Retry</button>
		{:else if $workspaceStore.syncing}
			Syncing with Google Drive...
		{:else if $workspaceStore.connected}
			{$workspaceStore.unsaved ? 'Saving soon...' : 'Saved to Google Drive, encrypted'}
		{:else if $workspaceStore.unsaved}
			Kept in this tab only. Sign in or export to save.
		{:else}
			Sign in to sync, or export to a file.
		{/if}
	</div>
</aside>

{#if menu}
	<!-- svelte-ignore a11y-no-static-element-interactions -->
	<div class="menu-overlay" on:mousedown={() => (menu = null)}></div>
	<div class="menu" bind:this={menuElement} style="left: {menu.x}px; top: {menu.y}px">
		{#each menu.items as item (item.label)}
			<button type="button" class:danger={item.danger} on:click={() => runMenuItem(item)}>{item.label}</button>
		{/each}
	</div>
{/if}

{#if dialog}
	<svelte:component this={dialog.component} {...dialog.props} on:submit={handleDialogSubmit} on:close={() => (dialog = null)} />
{/if}

<style>
	.sidebar {
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
	}
	.view-tabs {
		display: flex;
		border-bottom: 1px solid var(--border);
		flex-shrink: 0;
	}
	.view-tabs button {
		flex: 1;
		padding: 11px 6px;
		background: transparent;
		border: 0;
		border-bottom: 2px solid transparent;
		font-family: var(--font-display);
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted);
		cursor: pointer;
	}
	.view-tabs button:hover {
		color: var(--text);
	}
	.view-tabs button.active {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}
	.toolbar {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 10px 10px 8px;
		flex-shrink: 0;
	}
	.spacer {
		flex: 1;
	}
	.search {
		margin: 0 10px 8px;
		height: 32px;
		padding: 0 10px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		font-size: 12.5px;
		flex-shrink: 0;
	}
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 8px 10px;
	}
	.empty {
		margin: 8px 6px;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--text-muted);
	}
	.env-row {
		display: flex;
		align-items: center;
		border-radius: var(--radius-sm);
	}
	.env-row:hover,
	.globals:hover {
		background: var(--bg-surface);
	}
	.env-row.active {
		background: var(--accent-soft);
	}
	.env-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px;
		background: transparent;
		border: 0;
		border-radius: var(--radius-sm);
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.globals {
		width: 100%;
		margin-bottom: 4px;
	}
	.env-name {
		flex: 1;
		min-width: 0;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.env-active {
		font-size: 11px;
		color: var(--accent);
	}
	.env-count {
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text-muted);
	}
	.more {
		padding: 2px 8px;
		background: transparent;
		border: 0;
		color: var(--text-muted);
		font-size: 15px;
		cursor: pointer;
	}
	.more:hover {
		color: var(--accent);
	}
	.status {
		flex-shrink: 0;
		padding: 8px 12px;
		border-top: 1px solid var(--border);
		font-size: 11.5px;
		line-height: 1.4;
		color: var(--text-muted);
	}
	.status.error {
		color: var(--danger);
	}
	.link {
		padding: 0;
		background: none;
		border: 0;
		color: var(--accent);
		font-size: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	.menu-overlay {
		position: fixed;
		inset: 0;
		z-index: 90;
	}
	.menu {
		position: fixed;
		z-index: 91;
		min-width: 170px;
		padding: 5px;
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-sm);
		box-shadow: var(--card-shadow-hover);
	}
	.menu button {
		padding: 7px 10px;
		background: transparent;
		border: 0;
		border-radius: 4px;
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.menu button:hover {
		background: var(--accent-soft);
	}
	.menu button.danger {
		color: var(--danger);
	}
</style>
