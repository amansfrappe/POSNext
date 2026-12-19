import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

vi.mock("frappe-ui", () => ({
	createResource: vi.fn(() => ({
		submit: vi.fn(),
		reload: vi.fn(),
		fetch: vi.fn(),
		loading: false,
		data: null,
		error: null,
	})),
	call: vi.fn(),
	Button: {},
	Dialog: {},
}));

vi.mock("@/composables/useToast", () => ({
	useToast: () => ({
		showSuccess: vi.fn(),
		showError: vi.fn(),
		showWarning: vi.fn(),
		showLocked: vi.fn(),
	}),
}));

vi.mock("@/composables/useEditLock", () => ({
	useEditLock: () => ({
		acquire: vi.fn().mockResolvedValue(true),
		release: vi.fn().mockResolvedValue(true),
		lockedBy: { value: null },
	}),
}));

const mockSaveServerDraft = vi.fn();

vi.mock("@/utils/serverDraftManager", () => ({
	getServerDraftById: vi.fn(),
	getAllServerDrafts: vi.fn().mockResolvedValue([]),
	saveServerDraft: (...args) => mockSaveServerDraft(...args),
	deleteServerDraft: vi.fn(),
	getServerDraftStates: vi.fn().mockResolvedValue({}),
	clearAllServerDrafts: vi.fn(),
}));

vi.mock("@/utils/draftManager", () => ({
	getAllDrafts: vi.fn().mockResolvedValue([]),
	getDraftById: vi.fn().mockResolvedValue(null),
	saveDraft: vi.fn(),
	updateDraft: vi.fn(),
	deleteDraft: vi.fn(),
	clearAllDrafts: vi.fn(),
}));

vi.mock("@/utils/offline", () => ({
	isOffline: () => false,
}));

vi.mock("@/utils/offline/sync", () => ({
	getOfflineInvoices: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/stores/posSettings", () => ({
	usePOSSettingsStore: () => ({
		isLoaded: true,
		settings: { pos_profile: "Main" },
		allowServerSideDraftInvoice: true,
		reloadSettings: vi.fn().mockResolvedValue({}),
	}),
}));

vi.mock("@/utils/offline/offlineState", () => ({
	offlineState: { subscribe: vi.fn() },
}));
vi.mock("@/composables/usePermissions", () => ({
	usePermissions: () => ({ checkPermission: vi.fn() }),
}));
vi.mock("@/stores/posOffers", () => ({ usePOSOffersStore: () => ({}) }));
vi.mock("@/stores/serialNumber", () => ({ useSerialNumberStore: () => ({}) }));

vi.mock("@/stores/posCart", () => ({
	usePOSCartStore: () => ({
		posProfile: "Main",
		posOpeningShift: "SHIFT-01",
		customer: { name: "CUST-001" },
		invoiceItems: [{ item_code: "ITEM-001", quantity: 1, rate: 50 }],
		heldInvoiceName: null,
		heldInvoiceModified: null,
		buildInvoicePayload: vi.fn(() => ({
			pos_profile: "Main",
			customer: "CUST-001",
			items: [{ item_code: "ITEM-001", qty: 1, rate: 50 }],
		})),
	}),
}));

vi.mock("@/stores/orderLoss", () => ({
	usePOSOrderLossStore: () => ({
		sessionId: "ol-session-1",
		shortfalls: new Map(),
		flush: vi.fn().mockResolvedValue(undefined),
		bindToInvoice: vi.fn().mockResolvedValue(undefined),
	}),
}));

import { usePOSDraftsStore } from "../posDrafts";

describe("posDrafts hold double-save guard", () => {
	beforeEach(() => {
		setActivePinia(createPinia());
		vi.clearAllMocks();
		globalThis.__ = (text, args) =>
			(args || []).reduce((acc, arg, i) => acc.replaceAll(`{${i}}`, String(arg)), text);
	});

	it("blocks concurrent saveDraftInvoice calls while a hold is already in flight", async () => {
		const started = Promise.withResolvers();
		const pending = Promise.withResolvers();
		mockSaveServerDraft
			.mockImplementationOnce(() => {
				started.resolve();
				return pending.promise;
			})
			.mockResolvedValue({ invoice_name: "duplicate" });
		const store = usePOSDraftsStore();
		const items = [{ item_code: "ITEM-001", quantity: 1, rate: 50 }];

		const firstCall = store.saveDraftInvoice(items, "CUST-001", "Main");
		await started.promise;
		const secondCall = store.saveDraftInvoice(items, "CUST-001", "Main");
		pending.resolve({ draft_id: "SINV-0001", invoice_name: "SINV-0001" });
		expect(await secondCall).toBeNull();
		expect(mockSaveServerDraft).toHaveBeenCalledTimes(1);
		const firstResult = await firstCall;
		expect(firstResult).toEqual({ draft_id: "SINV-0001", invoice_name: "SINV-0001" });
	});

	it("reuses the draft slot after a lost response, even if the cashier edits the cart", async () => {
		mockSaveServerDraft.mockRejectedValueOnce(new Error("response lost"));
		mockSaveServerDraft.mockResolvedValueOnce({ draft_id: "SINV-2", invoice_name: "SINV-2" });
		const store = usePOSDraftsStore();
		const items = [{ item_code: "A", quantity: 1, rate: 50 }];
		expect(await store.saveDraftInvoice(items, "CUST-1", "Main")).toBeNull();
		items[0].quantity = 2;
		await store.saveDraftInvoice(items, "CUST-1", "Main");
		const [first, retry] = mockSaveServerDraft.mock.calls.map(([p]) => p.draft_key);
		expect(first).toMatch(/:d0$/);
		expect(retry).toBe(first);
	});

	describe("offline flush request IDs", () => {
		const offlineDraft = (draftId, extra = {}) => ({
			draft_id: draftId,
			pos_profile: "Main",
			customer: { name: "CUST-001" },
			items: [{ item_code: "ITEM-001", quantity: 1, rate: 50 }],
			...extra,
		});

		async function flushWith(drafts) {
			const draftManager = await import("@/utils/draftManager");
			draftManager.getAllDrafts.mockResolvedValue(drafts);
			draftManager.updateDraft.mockResolvedValue({});
			draftManager.deleteDraft.mockResolvedValue(undefined);
			mockSaveServerDraft.mockResolvedValue({ draft_id: "SINV-9", invoice_name: "SINV-9" });
			return usePOSDraftsStore().flushOfflineDrafts();
		}

		it("gives drafts with the same timestamp ID on different tills different request IDs", async () => {
			await flushWith([offlineDraft("101226120000")]);
			await flushWith([offlineDraft("101226120000")]);
			const { updateDraft } = await import("@/utils/draftManager");
			expect(updateDraft.mock.calls.map(([, row]) => row.draft_key)).toEqual(
				mockSaveServerDraft.mock.calls.map(([payload]) => payload.draft_key)
			);

			const [first, second] = mockSaveServerDraft.mock.calls.map(([p]) => p.draft_key);
			expect(first).toBeTruthy();
			expect(second).toBeTruthy();
			expect(first).not.toBe(second);
		});

		it("reuses the stored request ID when the same draft is retried", async () => {
			await flushWith([offlineDraft("101226120000", { draft_key: "stored-req-1:d0" })]);

			expect(mockSaveServerDraft).toHaveBeenCalledWith(
				expect.objectContaining({ draft_key: "stored-req-1:d0" })
			);
		});
	});
});
