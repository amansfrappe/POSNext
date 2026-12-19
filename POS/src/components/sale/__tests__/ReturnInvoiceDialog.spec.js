import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import ReturnInvoiceDialog from "../ReturnInvoiceDialog.vue";

const translate = (text, args = []) => args.reduce((s, arg, i) => s.replace(`{${i}}`, arg), text);
globalThis.__ = translate;
vi.mock("@/composables/useAuthorization", () => ({ useAuthorization: () => ({}) }));
vi.mock("@/composables/useOfflineStatus", () => ({
	useOfflineStatus: () => ({ isOffline: false }),
}));
vi.mock("@/composables/useToast", () => ({ useToast: () => ({}) }));
vi.mock("frappe-ui", () => ({
	Button: { template: "<button><slot /></button>" },
	Dialog: {
		props: ["modelValue"],
		template: '<div v-if="modelValue"><slot name="body-content" /></div>',
	},
	FeatherIcon: { template: "<i />" },
	call: async () => ({ net_balance: 60 }),
	createResource: ({ onSuccess }) => ({
		fetch: () =>
			onSuccess({
				customer: "Customer",
				company: "Company",
				return_against: "INV-1",
				_original_invoice: {
					grand_total: 100,
					outstanding_amount: 60,
					total_received: 40,
					refundable_balance: 40,
					payments: [{ mode_of_payment: "Cash", amount: 40 }],
					paid_amount: 40,
				},
				items: ["Red Apple", "Pear"].map((item_name, i) => ({
					item_name,
					item_code: `Fruit-${i}`,
					remaining_qty: 1,
					rate: 50,
					sales_invoice_item: `ROW-${i}`,
				})),
			}),
	}),
}));

async function openReturn() {
	const wrapper = mount(ReturnInvoiceDialog, {
		props: { modelValue: true, posOpeningShift: "Shift" },
		global: { mocks: { __: translate } },
	});
	wrapper.vm.openReturnModal({ name: "INV-1" });
	await flushPromises();
	return wrapper;
}

describe("Process Return", () => {
	it("shows the actual refund, adjustment and balance for a partial payment", async () => {
		const wrapper = await openReturn();
		await wrapper
			.findAll("button")
			.find((button) => button.text() === "Select All")
			.trigger("click");
		expect(wrapper.vm.refundPayments[0].amount).toBe(40);
		expect(wrapper.text()).toContain("Adjusted on this bill");
		expect(wrapper.text()).toContain("Customer balance after return");
		wrapper.unmount();
	});
	it("searches short bills across code and name and clears only visible selections", async () => {
		const wrapper = await openReturn();
		const search = wrapper.get('input[placeholder="Search items by name or code..."]');
		const click = (label) =>
			wrapper
				.findAll("button")
				.find((b) => b.text() === label)
				.trigger("click");
		await click("Select All");
		await search.setValue("apple FRUIT-0");
		expect(wrapper.text()).toContain("Red Apple");
		expect(wrapper.text()).not.toContain("Pear");
		await click("Clear All");
		expect(wrapper.vm.selectedItems.map((row) => row.item_name)).toEqual(["Pear"]);
		await search.setValue("missing");
		expect(wrapper.text()).toContain('No items match "missing"');
		await search.trigger("keydown.esc");
		expect(wrapper.text()).toContain("Pear");
		wrapper.unmount();
	});
});
