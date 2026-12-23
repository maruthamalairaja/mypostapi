<script>
	import Modal from './Modal.svelte';
	import { toast } from '$lib/stores/toast.js';
	import { SNIPPET_FORMATS, generateSnippet } from '$lib/utils/codeSnippets.js';

	export let request;
	export let resolver;
	/** Saved request name, used to name the JavaScript function */
	export let name = '';

	let format = 'curl';
	let includeKeys = true;

	$: ({ code, missing } = generateSnippet(format, request, resolver, { includeKeys, name }));

	async function copy() {
		try {
			await navigator.clipboard.writeText(code);
			toast(`${format === 'curl' ? 'cURL command' : 'JavaScript function'} copied`, 'success', 2000);
		} catch {
			toast('Could not copy. Select the code and copy it manually.', 'error', 3500);
		}
	}
</script>

<Modal title="Copy as code" wide on:close>
	<div class="content">
		<div class="toolbar">
			<div class="formats" role="group" aria-label="Code format">
				{#each SNIPPET_FORMATS as f (f.id)}
					<button type="button" class:active={format === f.id} aria-pressed={format === f.id} on:click={() => (format = f.id)}>
						{f.label}
					</button>
				{/each}
			</div>
			<label class="keys">
				<span class="switch-toggle">
					<input type="checkbox" bind:checked={includeKeys} />
					<span class="switch-track"><span class="switch-thumb"></span></span>
				</span>
				Include keys
			</label>
		</div>

		<!-- svelte-ignore a11y-no-noninteractive-tabindex -->
		<pre tabindex="0" aria-label="Generated code">{code}</pre>

		{#if missing.length}
			<p class="warning">No value set for: {missing.join(', ')}</p>
		{/if}
	</div>

	<footer>
		<p>
			{#if includeKeys}
				Contains your real keys and passwords. Turn off Include keys before sharing.
			{:else}
				Recognized keys are replaced with placeholders. Check the code before sharing.
			{/if}
			{#if format === 'curl'}For Bash, Git Bash, macOS and Linux terminals.{/if}
		</p>
		<button type="button" class="btn btn-primary" data-autofocus on:click={copy}>Copy</button>
	</footer>
</Modal>

<style>
	.content {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 0;
		padding: 16px 18px;
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px;
	}
	.formats {
		display: flex;
		gap: 6px;
	}
	.formats button {
		padding: 6px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border);
		background: transparent;
		color: var(--text-muted);
		font-size: 12.5px;
		cursor: pointer;
	}
	.formats button.active {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
	}
	.keys {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 12.5px;
		cursor: pointer;
	}
	pre {
		margin: 0;
		min-height: 120px;
		padding: 14px;
		overflow: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-inset);
		font-family: var(--font-mono);
		font-size: 12.5px;
		line-height: 1.55;
		tab-size: 2;
	}
	p {
		margin: 0;
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
	}
	.warning {
		color: var(--warning);
	}
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 14px 18px;
		border-top: 1px solid var(--border);
	}
</style>
