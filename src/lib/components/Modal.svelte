<script>
	import { createEventDispatcher, onMount } from 'svelte';

	export let title;
	export let subtitle = '';
	export let wide = false;

	const dispatch = createEventDispatcher();
	let card;

	onMount(() => {
		const opener = document.activeElement;
		(card.querySelector('[data-autofocus]') || card).focus();
		return () => opener?.focus?.();
	});

	function handleKeydown(e) {
		if (e.key === 'Escape') dispatch('close');
	}
</script>

<svelte:window on:keydown={handleKeydown} />

<!-- mousedown, so dragging a text selection out of the dialog doesn't close it -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="backdrop" on:mousedown|self={() => dispatch('close')}>
	<div class="dialog" class:wide role="dialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={card}>
		<header>
			<div>
				<h2>{title}</h2>
				{#if subtitle}<p>{subtitle}</p>{/if}
			</div>
			<button type="button" class="close" on:click={() => dispatch('close')} aria-label="Close">&times;</button>
		</header>
		<slot />
	</div>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 110;
		background: rgba(10, 6, 7, 0.72);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}
	.dialog {
		width: 100%;
		max-width: 440px;
		max-height: calc(100vh - 32px);
		overflow: hidden;
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--card-shadow-hover);
		outline: none;
	}
	.dialog.wide {
		max-width: 760px;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 12px;
		padding: 16px 18px;
		border-bottom: 1px solid var(--border);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 16px;
		overflow-wrap: anywhere;
	}
	p {
		margin: 3px 0 0;
		font-size: 12px;
		line-height: 1.45;
		color: var(--text-muted);
	}
	.close {
		background: transparent;
		border: 0;
		color: var(--text-muted);
		font-size: 20px;
		line-height: 1;
		cursor: pointer;
		padding: 2px 6px;
	}
	.close:hover {
		color: var(--text);
	}
</style>
