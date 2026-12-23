<script>
	/** Shows which variables the current request uses and what they resolve to. */
	export let names = [];
	export let resolver;

	$: hints = names.map((name) => {
		const entry = resolver.lookup(name);
		if (!entry) return { name, missing: true, text: 'not set' };
		if (entry.secret) {
			return { name, missing: !entry.value, text: entry.value ? '••••••' : 'enter value', scope: entry.scope };
		}
		return { name, missing: false, text: entry.value || '(empty)', scope: entry.scope };
	});
</script>

{#if hints.length > 0}
	<ul aria-label="Variables used in this request">
		{#each hints as hint (hint.name)}
			<li class:missing={hint.missing} title={hint.scope ? `From: ${hint.scope}` : 'Not defined in the active environment, group or globals'}>
				<span class="name">{hint.name}</span>
				<span class="value">{hint.text}</span>
			</li>
		{/each}
	</ul>
{/if}

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		flex-shrink: 0;
		max-height: 58px;
		overflow-y: auto;
	}
	li {
		display: inline-flex;
		gap: 7px;
		max-width: 280px;
		padding: 2px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-inset);
		font-family: var(--font-mono);
		font-size: 11px;
	}
	.name {
		color: var(--text);
		white-space: nowrap;
	}
	.value {
		color: var(--text-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	li.missing {
		border-color: var(--warning);
	}
	li.missing .value {
		color: var(--warning);
	}
</style>
