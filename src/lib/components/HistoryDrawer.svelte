<script>
	import { historyStore } from '$lib/stores/history.js';
	import { toast } from '$lib/stores/toast.js';
	import { HTTP_METHODS } from '$lib/utils/constants.js';

	let searchQuery = '';

	$: isOpen = $historyStore.drawerOpen;
	$: items = $historyStore.items || [];
	$: syncing = $historyStore.syncing;

	$: filteredItems = items.filter((item) => {
		if (!searchQuery.trim()) return true;
		const q = searchQuery.trim().toLowerCase();
		const url = (item.request?.url || '').toLowerCase();
		const method = (item.request?.method || '').toLowerCase();
		return url.includes(q) || method.includes(q);
	});

	function methodMeta(method) {
		return (
			HTTP_METHODS.find((m) => m.value === method) || {
				color: 'var(--text-muted)',
				bg: 'var(--bg-surface)'
			}
		);
	}

	function formatTime(iso) {
		if (!iso) return '';
		try {
			const d = new Date(iso);
			return d.toLocaleString(undefined, {
				month: 'short',
				day: 'numeric',
				hour: '2-digit',
				minute: '2-digit'
			});
		} catch {
			return '';
		}
	}

	function handleSelect(item) {
		if (typeof window !== 'undefined') {
			window.dispatchEvent(new CustomEvent('sam:loadHistoryRequest', { detail: item.request }));
		}
		historyStore.closeDrawer();
		toast(
			`Loaded ${item.request.method} request. Tokens, passwords and API keys are not saved. Re-enter them manually.`,
			'info',
			4500
		);
	}

	async function handleDelete(e, id) {
		e.stopPropagation();
		try {
			await historyStore.deleteEntry(id);
			toast('Removed from history', 'info', 1800);
		} catch (err) {
			toast(err.message || 'Failed to delete history entry', 'error', 3000);
		}
	}

	async function handleClearAll() {
		if (items.length === 0) return;
		if (!confirm('Clear all saved API history from your Google Drive vault?')) return;
		try {
			await historyStore.clearAll();
			toast('History cleared from Google Drive', 'info', 2200);
		} catch (err) {
			toast(err.message || 'Failed to clear history', 'error', 3000);
		}
	}
</script>

{#if isOpen}
	<!-- svelte-ignore a11y-click-events-have-key-events -->
	<!-- svelte-ignore a11y-no-static-element-interactions -->
	<div class="drawer-backdrop" on:click|self={() => historyStore.closeDrawer()}>
		<aside class="drawer-panel" aria-label="Encrypted API History">
			<div class="drawer-header">
				<div>
					<h2>API History</h2>
					<p class="drawer-sub">
						{items.length} saved · Encrypted in Google Drive · Secrets never saved
						{#if syncing}· Syncing...{/if}
					</p>
				</div>
				<div class="drawer-header-actions">
					{#if items.length > 0}
						<button type="button" class="clear-btn" on:click={handleClearAll} disabled={syncing}>
							Clear All
						</button>
					{/if}
					<button
						type="button"
						class="close-btn"
						on:click={() => historyStore.closeDrawer()}
						aria-label="Close history drawer"
					>
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>
			</div>

			<div class="search-wrap">
				<input
					type="search"
					class="search-input"
					bind:value={searchQuery}
					placeholder="Filter by method or URL..."
				/>
			</div>

			<div class="history-list">
				{#if filteredItems.length === 0}
					<div class="empty-state">
						{items.length === 0
							? 'No saved API requests yet. Send a request while signed in to save it automatically.'
							: 'No matching requests found.'}
					</div>
				{:else}
					{#each filteredItems as item (item.id)}
						{@const meta = methodMeta(item.request?.method)}
						<div
							class="history-item"
							role="button"
							tabindex="0"
							on:click={() => handleSelect(item)}
							on:keydown={(e) => e.key === 'Enter' && handleSelect(item)}
						>
							<div class="item-top">
								<span class="method-pill" style="color: {meta.color}; background: {meta.bg};">
									{item.request?.method || 'GET'}
								</span>
								{#if item.response?.status}
									<span class="status-pill" class:ok={item.response.ok} class:err={!item.response.ok}>
										{item.response.status}
									</span>
								{:else if item.response?.errorType}
									<span class="status-pill err">{item.response.errorType}</span>
								{/if}
								{#if item.response?.durationMs != null}
									<span class="meta-text">{item.response.durationMs} ms</span>
								{/if}
								<span class="meta-time">{formatTime(item.createdAt)}</span>
								<button
									type="button"
									class="delete-btn"
									title="Delete entry"
									aria-label="Delete entry"
									on:click={(e) => handleDelete(e, item.id)}
								>
									<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
										<polyline points="3 6 5 6 21 6"></polyline>
										<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
										<path d="M10 11v6M14 11v6"></path>
									</svg>
								</button>
							</div>
							<div class="item-url" title={item.request?.url}>
								{item.request?.url || '(No URL)'}
							</div>
						</div>
					{/each}
				{/if}
			</div>
		</aside>
	</div>
{/if}

<style>
	.drawer-backdrop {
		position: fixed;
		inset: 0;
		z-index: 100;
		background: rgba(10, 6, 7, 0.55);
		backdrop-filter: blur(4px);
		display: flex;
		justify-content: flex-end;
	}
	.drawer-panel {
		width: 100%;
		max-width: 440px;
		height: 100%;
		background: var(--bg-elevated);
		border-left: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		box-shadow: -8px 0 30px rgba(0, 0, 0, 0.45);
	}
	.drawer-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 16px 18px;
		border-bottom: 1px solid var(--border);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 16px;
		font-weight: 700;
		color: var(--text);
	}
	.drawer-sub {
		margin: 2px 0 0;
		font-size: 11.5px;
		color: var(--text-muted);
	}
	.drawer-header-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.clear-btn {
		background: transparent;
		border: 1px solid var(--border-strong);
		color: var(--text-muted);
		border-radius: var(--radius-sm);
		padding: 4px 9px;
		font-size: 11.5px;
		cursor: pointer;
	}
	.clear-btn:hover:not(:disabled) {
		color: var(--danger);
		border-color: var(--danger);
	}
	.close-btn {
		background: transparent;
		border: 0;
		color: var(--text-muted);
		cursor: pointer;
		padding: 5px;
		border-radius: 4px;
	}
	.close-btn:hover {
		color: var(--text);
		background: var(--bg-surface);
	}
	.search-wrap {
		padding: 12px 18px;
		border-bottom: 1px solid var(--border);
	}
	.search-input {
		width: 100%;
		padding: 8px 11px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-inset);
		color: var(--text);
		font-size: 12.5px;
		outline: none;
	}
	.search-input:focus {
		border-color: var(--accent);
	}
	.history-list {
		flex: 1;
		overflow-y: auto;
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.empty-state {
		padding: 36px 16px;
		text-align: center;
		font-size: 13px;
		color: var(--text-muted);
		line-height: 1.5;
	}
	.history-item {
		padding: 10px 12px;
		border-radius: var(--radius-md);
		border: 1px solid var(--border);
		background: var(--bg-inset);
		cursor: pointer;
		transition: all 0.15s ease;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.history-item:hover {
		border-color: var(--accent);
		background: var(--bg-surface);
	}
	.item-top {
		display: flex;
		align-items: center;
		gap: 7px;
	}
	.method-pill {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 4px;
	}
	.status-pill {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 600;
		padding: 2px 6px;
		border-radius: 4px;
	}
	.status-pill.ok {
		color: var(--success);
		background: rgba(16, 185, 129, 0.12);
	}
	.status-pill.err {
		color: var(--danger);
		background: rgba(239, 68, 68, 0.12);
	}
	.meta-text,
	.meta-time {
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--text-faint);
	}
	.meta-time {
		margin-left: auto;
	}
	.delete-btn {
		background: transparent;
		border: 0;
		color: var(--text-faint);
		cursor: pointer;
		padding: 3px;
		border-radius: 4px;
		display: inline-flex;
	}
	.delete-btn:hover {
		color: var(--danger);
		background: rgba(239, 68, 68, 0.12);
	}
	.item-url {
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>
