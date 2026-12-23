<script>
	import { onMount, tick } from 'svelte';
	import RequestBuilder from '$lib/components/RequestBuilder.svelte';
	import ResponseViewer from '$lib/components/ResponseViewer.svelte';
	import RequestBar from '$lib/components/RequestBar.svelte';
	import WorkspaceSidebar from '$lib/components/WorkspaceSidebar.svelte';
	import CodeDialog from '$lib/components/CodeDialog.svelte';
	import NameDialog from '$lib/components/NameDialog.svelte';
	import { executeApiRequest } from '$lib/utils/apiClient.js';
	import { toast } from '$lib/stores/toast.js';
	import { layoutStore } from '$lib/stores/layout.js';
	import { authStore } from '$lib/stores/auth.js';
	import { historyStore } from '$lib/stores/history.js';
	import { workspaceStore, resolverStore } from '$lib/stores/workspace.js';
	import { resolveRequest } from '$lib/utils/variables.js';
	import { createBlankRequest, groupOptions, normalizeRequest, requestFingerprint } from '$lib/utils/workspaceModel.js';

	// The request being edited. In memory only until saved to the workspace.
	let { method, url, params, headers, bodyType, bodyData, authConfig, timeoutMs } = createBlankRequest();

	// Response state
	let loading = false;
	let response = null;
	let abortController = null;

	// Workspace state
	let sidebarOpen = false;
	let saveDialog = null; // { name, locationId }
	let codeDialogOpen = false;

	$: draft = { method, url, params, headers, bodyType, bodyData, authConfig, timeoutMs };
	let savedFingerprint = requestFingerprint(createBlankRequest());
	$: dirty = requestFingerprint(draft) !== savedFingerprint;

	onMount(() => {
		sidebarOpen = window.matchMedia('(min-width: 1024px)').matches;
	});

	async function handleSend() {
		if (loading) return;

		const sent = structuredClone(draft); // the editors mutate rows in place while we wait
		const { request, missing } = resolveRequest(sent, $resolverStore);
		const urlOnly = resolveRequest({ ...sent, headers: [], bodyType: 'none', authConfig: null }, $resolverStore);
		if (urlOnly.missing.length) {
			toast(`Set a value for: ${urlOnly.missing.join(', ')}`, 'error', 4000);
			return;
		}
		if (missing.length) {
			toast(`Sent without a value for: ${missing.join(', ')}`, 'warning', 4500);
		}

		const controller = new AbortController();
		abortController = controller;
		loading = true;

		try {
			const res = await executeApiRequest({ ...request, externalSignal: controller.signal });

			// Another request was opened meanwhile; this response no longer belongs on screen.
			if (abortController !== controller) return;
			response = res;

			if ($authStore.user && $historyStore.unlocked && res.errorType !== 'CANCELLED') {
				historyStore.addEntry(sent, res).catch((syncErr) => {
					toast(`History sync failed: ${syncErr.message}`, 'warning', 3500);
				});
			}

			if (res.success) {
				if (res.ok) {
					toast(`${sent.method} ${res.status} ${res.statusText}`, 'success', 2500);
				} else {
					toast(`${sent.method} ${res.status} ${res.statusText}`, 'warning', 3500);
				}
			} else if (res.errorType === 'CANCELLED') {
				toast('Request cancelled', 'info', 2000);
			} else if (res.errorType === 'TIMEOUT') {
				toast(res.message, 'error', 3500);
			} else {
				toast(res.message || 'Request failed', 'error', 4000);
			}
		} catch (e) {
			toast(e.message || 'An unexpected error occurred', 'error', 3500);
		} finally {
			if (abortController === controller) {
				loading = false;
				abortController = null;
			}
		}
	}

	function handleCancel() {
		if (abortController) {
			abortController.abort();
		}
	}

	function handleClearResponse() {
		response = null;
		toast('Response cleared', 'info', 1500);
	}

	/** Put a request in the editor. `requestId` links it to a saved request; null for a new one. */
	async function showRequest(request, requestId = null) {
		abortController?.abort();
		abortController = null;
		loading = false;
		response = null;
		({ method, url, params, headers, bodyType, bodyData, authConfig, timeoutMs } = normalizeRequest(request));
		workspaceStore.setActiveRequest(requestId);
		await markSaved();
	}

	async function markSaved() {
		await tick(); // let `draft` catch up
		savedFingerprint = requestFingerprint(draft);
	}

	function canLeaveRequest() {
		return !dirty || confirm('This request has unsaved changes. Discard them?');
	}

	function handleResetAll() {
		showRequest(createBlankRequest());
		toast('Request and response cleared', 'info', 2500);
	}

	function handleLoadHistoryRequest(event) {
		if (event.detail) showRequest(event.detail);
	}

	function handleOpen(event) {
		const item = $workspaceStore.requests.find((r) => r.id === event.detail);
		if (!item || item.id === $workspaceStore.activeRequestId || !canLeaveRequest()) return;
		showRequest(item.request, item.id);
	}

	function handleNew() {
		if (canLeaveRequest()) showRequest(createBlankRequest());
	}

	function handleCreateInGroup(event) {
		if (!canLeaveRequest()) return;
		const blank = createBlankRequest();
		showRequest(blank, workspaceStore.addRequest('New request', event.detail, blank));
	}

	function handleSave() {
		const id = $workspaceStore.activeRequestId;
		if (!id) {
			openSaveDialog();
			return;
		}
		if (!dirty) return;
		workspaceStore.updateRequest(id, { request: draft });
		markSaved();
		toast('Request saved', 'success', 1800);
	}

	function openSaveDialog() {
		const active = $workspaceStore.requests.find((r) => r.id === $workspaceStore.activeRequestId);
		const path = url.split('?')[0].replace(/^[a-z]+:\/\/[^/]*|^\{\{[^{}]*\}\}/i, '');
		saveDialog = {
			name: active ? `${active.name} copy` : path.length > 1 ? `${method} ${path}` : '',
			locationId: active?.groupId ?? null
		};
	}

	function handleSaveAs(event) {
		const { name, locationId } = event.detail;
		saveDialog = null;
		workspaceStore.setActiveRequest(workspaceStore.addRequest(name, locationId, draft));
		markSaved();
		toast('Request saved', 'success', 1800);
	}

	function handleKeydown(e) {
		if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
			e.preventDefault();
			if (!document.querySelector('[role="dialog"]')) handleSave();
		}
	}

	function handleBeforeUnload(e) {
		if ($workspaceStore.unsaved) {
			e.preventDefault();
			e.returnValue = '';
		}
	}
</script>

<svelte:window
	on:resetAll={handleResetAll}
	on:sam:loadHistoryRequest={handleLoadHistoryRequest}
	on:keydown={handleKeydown}
	on:beforeunload={handleBeforeUnload}
/>

<div class="workspace-container" class:row-view={$layoutStore === 'row'}>
	<RequestBar
		{dirty}
		bind:sidebarOpen
		canCopyCode={Boolean(url.trim())}
		on:code={() => (codeDialogOpen = true)}
		on:new={handleNew}
		on:save={handleSave}
		on:saveAs={openSaveDialog}
	/>

	<div class="workspace-body" class:with-sidebar={sidebarOpen}>
		<!-- Hidden rather than removed, so search and expanded groups survive toggling -->
		<div class="sidebar-pane" hidden={!sidebarOpen}>
			<WorkspaceSidebar on:open={handleOpen} on:create={handleCreateInGroup} />
		</div>

		<div class="workspace-grid" class:layout-row={$layoutStore === 'row'} class:layout-column={$layoutStore === 'column'}>
			<div class="grid-pane builder-pane">
				<!-- Request Builder Section -->
				<RequestBuilder
					bind:method
					bind:url
					bind:params
					bind:headers
					bind:bodyType
					bind:bodyData
					bind:authConfig
					bind:timeoutMs
					resolver={$resolverStore}
					{loading}
					on:send={handleSend}
					on:cancel={handleCancel}
				/>
			</div>

			<div class="grid-pane viewer-pane">
				<!-- Response Viewer Section -->
				<ResponseViewer
					{response}
					{loading}
					on:clear={handleClearResponse}
				/>
			</div>
		</div>
	</div>
</div>

{#if codeDialogOpen}
	<CodeDialog
		request={draft}
		resolver={$resolverStore}
		name={$workspaceStore.requests.find((r) => r.id === $workspaceStore.activeRequestId)?.name}
		on:close={() => (codeDialogOpen = false)}
	/>
{/if}

{#if saveDialog}
	<NameDialog
		title="Save request"
		subtitle={'Passwords and tokens typed directly into a request stay in this tab only. Use a {{variable}} to keep the reference.'}
		name={saveDialog.name}
		locationId={saveDialog.locationId}
		locations={groupOptions($workspaceStore.groups)}
		on:submit={handleSaveAs}
		on:close={() => (saveDialog = null)}
	/>
{/if}

<style>
	.workspace-container {
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.workspace-body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 20px;
	}
	.sidebar-pane {
		min-width: 0;
	}
	.sidebar-pane[hidden] {
		display: none;
	}
	.sidebar-pane > :global(.sidebar) {
		max-height: 50vh;
	}
	.workspace-grid {
		display: flex;
		flex-direction: column;
		gap: 22px;
		width: 100%;
		min-width: 0;
		transition: all 0.2s ease;
	}
	.workspace-grid.layout-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		align-items: stretch;
		gap: 20px;
	}
	.grid-pane {
		min-width: 0;
		width: 100%;
	}
	@media (min-width: 1024px) {
		.workspace-body.with-sidebar {
			grid-template-columns: 270px minmax(0, 1fr);
		}
		/* Column view: the page scrolls, so keep the sidebar in view below the header */
		.sidebar-pane > :global(.sidebar) {
			position: sticky;
			top: 80px;
			height: calc(100vh - 150px);
			max-height: none;
		}
		.workspace-container.row-view {
			flex: 1;
			min-height: 0;
			height: 100%;
		}
		.row-view .workspace-body {
			flex: 1;
			min-height: 0;
			grid-template-rows: minmax(0, 1fr);
		}
		.row-view .sidebar-pane > :global(.sidebar) {
			position: static;
			height: 100%;
		}
		.workspace-grid.layout-row {
			flex: 1;
			min-height: 0;
			height: 100%;
		}
		.workspace-grid.layout-row .grid-pane {
			height: 100%;
			min-height: 0;
			display: flex;
			flex-direction: column;
		}
	}
	@media (max-width: 1023px) {
		.workspace-grid.layout-row {
			grid-template-columns: 1fr;
		}
	}
</style>
