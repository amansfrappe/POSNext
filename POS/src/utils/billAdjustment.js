import { roundCurrency } from "@/utils/currency";
const ROUNDING_TOLERANCE = 0.5;

const positive = (value) => Math.max(0, Number(value) || 0);

export function describeReturn({ returnTotal, refund, outstanding }) {
	const total = positive(returnTotal);
	const refunded = Math.min(positive(refund), total);
	const unrefunded = roundCurrency(total - refunded);
	const owed = positive(outstanding);
	// Linked returns reduce the original invoice first on v16.
	const adjustedOnBill = Math.min(unrefunded, owed);

	return {
		refund: refunded,
		adjustedOnBill,
		leftOnBill: roundCurrency(owed - adjustedOnBill),
		keptAsCredit: roundCurrency(unrefunded - adjustedOnBill),
		balanceChange: -unrefunded,
	};
}

export function describePayment({ billTotal, outstanding, paying }) {
	const owed = positive(outstanding);
	const payingNow = Math.min(positive(paying), owed);
	const settled = roundCurrency(positive(billTotal) - owed);

	return {
		alreadySettled: settled > ROUNDING_TOLERANCE ? settled : 0,
		payingNow,
		leftOnBill: roundCurrency(owed - payingNow),
		balanceChange: -payingNow,
	};
}

export function describeBalance(netBalance) {
	const net = roundCurrency(Number(netBalance) || 0);
	if (net > 0) return { label: "Customer owes", amount: net };
	if (net < 0) return { label: "Customer has credit", amount: -net };
	return { label: "Customer balance", amount: 0 };
}
