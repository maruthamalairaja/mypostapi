<script>
	import { HTTP_METHODS } from '$lib/utils/constants.js';

	/** Renders the groups and requests directly inside `parentId`, recursing into nested groups. */
	export let parentId = null;
	export let groups;
	export let requests;
	export let activeRequestId;
	export let collapsed; // Set of collapsed group ids
	export let onToggle;
	export let onOpen;
	export let onMenu; // (event, 'group' | 'request', item)

	$: childGroups = groups.filter((g) => g.parentId === parentId);
	$: childRequests = requests.filter((r) => r.groupId === parentId);

	const methodColor = (method) => HTTP_METHODS.find((m) => m.value === method)?.color;
</script>

<ul class:nested={parentId !== null}>
	{#each childGroups as group (group.id)}
		{@const open = !collapsed.has(group.id)}
		<li>
			<div class="row">
				<button type="button" class="main" aria-expanded={open} on:click={() => onToggle(group.id)}>
					<svg class="chevron" class:open width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
						<path d="M3 1l4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
					</svg>
					<span class="label group-label" title={group.name}>{group.name}</span>
				</button>
				<button type="button" class="more" on:click={(e) => onMenu(e, 'group', group)} aria-label="Actions for group {group.name}">
					&#8943;
				</button>
			</div>
			{#if open}
				<svelte:self
					parentId={group.id}
					{groups}
					{requests}
					{activeRequestId}
					{collapsed}
					{onToggle}
					{onOpen}
					{onMenu}
				/>
			{/if}
		</li>
	{/each}

	{#each childRequests as item (item.id)}
		<li>
			<div class="row" class:active={item.id === activeRequestId}>
				<button
					type="button"
					class="main"
					aria-current={item.id === activeRequestId ? 'true' : undefined}
					on:click={() => onOpen(item.id)}
				>
					<span class="method" style="color: {methodColor(item.request.method)}">
						{item.request.method === 'OPTIONS' ? 'OPT' : item.request.method === 'DELETE' ? 'DEL' : item.request.method}
					</span>
					<span class="label" title={item.request.url || item.name}>{item.name}</span>
				</button>
				<button type="button" class="more" on:click={(e) => onMenu(e, 'request', item)} aria-label="Actions for request {item.name}">
					&#8943;
				</button>
			</div>
		</li>
	{/each}

	{#if parentId !== null && childGroups.length === 0 && childRequests.length === 0}
		<li class="empty">Empty group</li>
	{/if}
</ul>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	ul.nested {
		margin-left: 12px;
		padding-left: 6px;
		border-left: 1px solid var(--border);
	}
	.row {
		display: flex;
		align-items: center;
		border-radius: var(--radius-sm);
	}
	.row:hover {
		background: var(--bg-surface);
	}
	.row.active {
		background: var(--accent-soft);
	}
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 4px 6px 8px;
		background: transparent;
		border: 0;
		text-align: left;
		cursor: pointer;
	}
	.chevron {
		flex-shrink: 0;
		color: var(--text-muted);
		transition: transform 0.12s ease;
	}
	.chevron.open {
		transform: rotate(90deg);
	}
	.label {
		font-size: 12.5px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.group-label {
		font-weight: 600;
	}
	.method {
		flex-shrink: 0;
		width: 38px;
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 700;
	}
	.more {
		flex-shrink: 0;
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
	@media (hover: hover) {
		.more {
			opacity: 0;
		}
		.row:hover .more,
		.row:focus-within .more {
			opacity: 1;
		}
	}
	.empty {
		padding: 5px 8px;
		font-size: 11.5px;
		color: var(--text-muted);
	}
</style>
