const mongoose = require("mongoose");
// Staff see only their allowed days: an earlier (or missing) start date moves up to their limit
const staffFrom = (req, fromDate) => (
  req.visibilityBoundary && (!fromDate || fromDate < req.visibilityBoundary) ? req.visibilityBoundary : fromDate
);
const Boulder = require("../models/Boulder");
const Expense = require("../models/Expense");
const MaterialUsed = require("../models/MaterialUsed");
const Party = require("../models/Party");
const Payment = require("../models/Payment");
const Purchase = require("../models/Purchase");
const PurchaseReturn = require("../models/PurchaseReturn");
const Receipt = require("../models/Receipt");
const Sales = require("../models/Sales");
const SaleReturn = require("../models/SaleReturn");
const Stock = require("../models/Stock");
const StockAdjustment = require("../models/StockAdjustment");
const Transport = require("../models/Transport");
const User = require("../models/User");
const Vehicle = require("../models/Vehicle");
const MeterReading = require("../models/MeterReading");
const { ensureDieselStock, usedForOf } = require("../utils/diesel");
const { scopedFilter, scopedIdFilter } = require("../utils/ownership");
const { isBilledInSale } = require("../utils/transport");
const { describeTransportBasis } = require("../utils/transportBasis");

const toDateBoundary = (value, endOfDay = false) => {
  const parsed = value ? new Date(value) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return null;

  if (endOfDay) {
    parsed.setHours(23, 59, 59, 999);
  } else {
    parsed.setHours(0, 0, 0, 0);
  }

  return parsed;
};

const formatPurchaseNumber = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return "-";
  return `PUR-${String(parsed).padStart(2, "0")}`;
};

const formatPaymentNumber = (value) => {
  const normalized = String(value || "").trim();
  if (!normalized) return "-";
  if (/^PAY-\d{4}-\d{2,}$/i.test(normalized)) return normalized.toUpperCase();
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return "-";
  return `PAY-${String(parsed).padStart(2, "0")}`;
};

const formatReceiptNumber = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return "-";
  return `REC-${String(parsed).padStart(2, "0")}`;
};

// "40MM 2 ton, 20MM 1 ton"
const buildReturnSummary = (entry) => (entry.items || [])
  .map((item) => `${item.productName || "Item"} ${toNumber(item.quantity)}${item.unit ? ` ${item.unit === "m3" ? "cft" : item.unit}` : ""}`)
  .join(", ");

const sumReturnQty = (entry) => (entry.items || []).reduce((sum, item) => sum + toNumber(item.quantity), 0);

const withinRange = (dateValue, fromDate, toDate) => {
  const date = dateValue ? new Date(dateValue) : null;
  if (!date || Number.isNaN(date.getTime())) return false;
  if (fromDate && date < fromDate) return false;
  if (toDate && date > toDate) return false;
  return true;
};

const toObjectId = (value) => {
  if (!value || !mongoose.Types.ObjectId.isValid(value)) return null;
  return new mongoose.Types.ObjectId(value);
};

const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const formatAmount = (value) => `Rs ${toNumber(value).toLocaleString("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;

// "Rate Rs 500.00/Ton" or "Rate Rs 4,000.00/Trip", plus the supplier's transport when it has any
const describeBoulderRates = (boulder) => {
  const rate = boulder?.boulderRateBasis === "per_trip"
    ? `Rate ${formatAmount(boulder.boulderRatePerTrip)}/Trip`
    : `Rate ${formatAmount(boulder?.boulderRatePerTon)}/Ton`;
  if (toNumber(boulder?.transportAmount) <= 0) return rate;
  return `${rate} | Transport ${formatAmount(boulder.transportRate)}/${boulder.transportRateBasis === "per_trip" ? "Trip" : "Ton"}`;
};

// "30 ton x Rs 15.00/Ton": the blasting charged on a boulder entry
const describeBlasting = (boulder) => `${Math.round((toNumber(boulder?.netWeight) / 1000) * 1000) / 1000} ton x ${formatAmount(boulder?.blastingRatePerTon)}/Ton`;

const hasBlasting = (boulder) => Boolean(boulder?.blastingPartyId) && toNumber(boulder?.blastingAmount) > 0;

const getSaleTypeLabel = (total, paid) => {
  const totalAmount = toNumber(total);
  const paidAmount = toNumber(paid);

  if (paidAmount === 0) return "Credit Sale";
  if (paidAmount >= totalAmount && totalAmount > 0) return "Cash Sale";
  return "Partial Sale";
};

const getPurchaseTypeLabel = (total, paid) => {
  const totalAmount = toNumber(total);
  const paidAmount = toNumber(paid);
  
  if (paidAmount === 0) return "Credit Purchase";
  if (paidAmount >= totalAmount && totalAmount > 0) return "Cash Purchase";
  return "Partial Purchase";
};

const getEntryDisplayType = (baseType, entryType = "") => {
  if (baseType === "sale") {
    return "Sale"; // Usually overridden by getSaleTypeLabel(total, paid)
  }

  if (baseType === "purchase") {
    return "Purchase"; // Default, usually overridden by getPurchaseTypeLabel
  }
  if (baseType === "receipt") return "Receipt";
  if (baseType === "payment") return "Payment";
  if (baseType === "opening") return "Opening";
  if (baseType === "expense") return "Expense";
  if (baseType === "boulder") return "Boulder";
  if (baseType === "blasting") return "Blasting";
  if (baseType === "materialUsed") return "Material Issued";
  if (baseType === "purchaseReturn") return "Purchase Return";
  if (baseType === "saleReturn") return "Sale Return";
  if (baseType === "transport") return entryType === "payable" ? "Transport Hire" : "Transport Income";

  return String(baseType || "").trim() || "-";
};

// "Vehicle CG04AB1234 | 120 km x Rs 40"
// A monthly hire row reads "Rs 30,000/month"; its note says which days and any adjustments
const buildTransportSummary = (entry) => [
  entry.vehicleNo ? `Vehicle ${entry.vehicleNo}` : "",
  entry.source === "monthly_hire" ? `${formatAmount(entry.rate)}/month` : describeTransportBasis(entry),
].filter(Boolean).join(" | ");

const getTransportDisplayType = (entry) => (entry.source === "monthly_hire"
  ? entry.direction === "payable" ? "Monthly Hire" : "Monthly Rent"
  : getEntryDisplayType("transport", entry.direction));

const getSaleAmounts = (sale) => {
  const totalAmount = Math.max(0, toNumber(sale?.totalAmount));
  const paidAmount = Math.max(0, toNumber(sale?.paidAmount));
  const appliedAmount = Math.min(totalAmount, paidAmount);
  const pendingAmount = Math.max(0, totalAmount - paidAmount);
  const excessAmount = Math.max(0, paidAmount - totalAmount);

  return {
    totalAmount,
    paidAmount,
    appliedAmount,
    pendingAmount,
    excessAmount,
  };
};

// Transport charged to the party on a sale; none when the party carried it in its own vehicle
const getSaleTransportCharge = (sale) => (sale?.transportMode && sale.transportMode !== "party"
  ? Math.min(Math.max(0, toNumber(sale.totalAmount)), Math.max(0, toNumber(sale.transportCharge)))
  : 0);

const getPartyOpeningImpact = (party) => {
  const openingBalance = Math.abs(toNumber(party?.openingBalance));
  if (openingBalance <= 0) return 0;
  return party?.openingBalanceType === "payable" ? -openingBalance : openingBalance;
};

const buildSaleSummary = (sale) => {
  const parts = [];
  if (sale.vehicleNo) parts.push(`Vehicle ${sale.vehicleNo}`);
  parts.push(`Type ${getSaleTypeLabel(sale.totalAmount, sale.paidAmount)}`);
  const amounts = getSaleAmounts(sale);
  if (amounts.paidAmount > 0) parts.push(`Paid ${formatAmount(amounts.paidAmount)}`);
  if (amounts.pendingAmount > 0) parts.push(`Due ${formatAmount(amounts.pendingAmount)}`);
  if (amounts.excessAmount > 0) parts.push(`Excess ${formatAmount(amounts.excessAmount)}`);
  return parts.join(" | ");
};

const buildPurchaseSummary = (purchase) => (purchase?.fillVehicleNo ? `Pump fill · ${purchase.fillVehicleNo} · ` : "") + (
  Array.isArray(purchase?.items)
    ? purchase.items
        .map((item) => {
          const productName = String(item?.productName || "").trim();
          const quantity = toNumber(item?.quantity);
          return productName ? `${productName}${quantity > 0 ? ` x ${quantity}` : ""}` : "";
        })
        .filter(Boolean)
        .join(", ")
    : ""
);

// "5 cft" for a sale by volume, "16200 kg (16.20 ton)" by weight, and both when a sale by volume was weighed too
const saleQuantityLabel = (sale) => {
  const cubic = toNumber(sale?.cubicMeterQty);
  const weight = toNumber(sale?.netWeight || sale?.materialWeight);
  const weightLabel = weight > 0 ? `${weight} kg (${(weight / 1000).toFixed(2)} ton)` : "";
  if (sale?.pricingMode !== "per_cubic_meter") return weightLabel;
  return [cubic > 0 ? `${cubic} cft` : "", weightLabel].filter(Boolean).join(" · ");
};

const buildSaleMaterialSummary = (sale) => {
  const materialType = String(sale?.stoneSize || "Uncategorized").trim();
  const quantityLabel = saleQuantityLabel(sale);

  return [materialType, quantityLabel]
    .filter(Boolean)
    .join(" / ") || "-";
};

const buildLedgerRowsForParty = ({ party, sales, purchases, receipts, payments, boulders, transports = [], expenses = [], saleReturns = [], purchaseReturns = [], fromDate, toDate }) => {
  const openingImpact = getPartyOpeningImpact(party);
  const openingDate = party?.createdAt || new Date(0);
  const rows = [];

  if (!fromDate && openingImpact !== 0) {
    rows.push({
      type: "opening",
      displayType: getEntryDisplayType("opening"),
      refId: `opening-${party._id}`,
      partyId: party._id,
      partyName: party.name || "-",
      date: openingDate,
      entryCreatedAt: openingDate,
      refNumber: "OPENING",
      itemSummary: "Opening balance",
      note: "",
      method: "",
      quantity: 0,
      amount: Math.abs(openingImpact),
      impact: openingImpact,
    });
  }

  rows.push(
    ...sales
      .filter((item) => String(item.partyId?._id || item.partyId) === String(party._id))
      .filter((item) => withinRange(item.saleDate || item.createdAt, fromDate, toDate))
      .map((item) => {
        const saleAmounts = getSaleAmounts(item);
        const saleImpact = saleAmounts.totalAmount - saleAmounts.paidAmount;

        return {
          type: "sale",
          displayType: getSaleTypeLabel(item.totalAmount, item.paidAmount),
          materialType: item.stoneSize || "Material",
          refId: item._id,
          partyId: party._id,
          partyName: party.name || "-",
          vehicleNo: item.vehicleNo || "-",
          // Where the material was sent, printed on the party statement
          dispatchLocation: String(item.dispatchLocation || "").trim(),
          date: item.saleDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          refNumber: item.invoiceNumber || "-",
          itemSummary: buildSaleSummary(item),
          note: String(item.notes || "").trim(),
          method: item.vehicleNo || "-",
          quantity: item.pricingMode === "per_cubic_meter"
            ? toNumber(item.cubicMeterQty)
            : toNumber(item.netWeight || item.materialWeight),
          pricingMode: item.pricingMode || "per_ton",
          rate: toNumber(item.rate),
          // Weight of a sale by volume that was weighed too
          weight: toNumber(item.netWeight || item.materialWeight),
          // A GST sale's total already holds the GST: show the taxable value and the GST apart
          isGst: Boolean(item.isGst) && toNumber(item.gstAmount) > 0,
          gstRate: item.isGst ? toNumber(item.gstRate) : 0,
          gstAmount: item.isGst ? toNumber(item.gstAmount) : 0,
          // Transport charged to the party carries no GST, so it stays outside the taxable value
          transportCharge: getSaleTransportCharge(item),
          taxableAmount: Math.max(0, saleAmounts.totalAmount - (item.isGst ? toNumber(item.gstAmount) : 0) - getSaleTransportCharge(item)),
          // Royalty charged on the sale, already inside the amount (and inside the taxable value)
          isRoyalty: Boolean(item.isRoyalty) && toNumber(item.royaltyAmount) > 0,
          royaltyNo: item.isRoyalty ? item.royaltyNo || "" : "",
          royaltyAmount: item.isRoyalty ? toNumber(item.royaltyAmount) : 0,
          amount: saleAmounts.totalAmount,
          paidAmount: saleAmounts.paidAmount,
          impact: saleImpact,
        };
      }),
    ...purchases
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.purchaseDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "purchase",
        displayType: getPurchaseTypeLabel(item.totalAmount, item.paidAmount),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        date: item.purchaseDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: formatPurchaseNumber(item.purchaseNumber),
        itemSummary: buildPurchaseSummary(item),
        note: String(item.notes || "").trim(),
        method: item.supplierInvoice || "-",
        quantity: Array.isArray(item.items)
          ? item.items.reduce((sum, row) => sum + toNumber(row.quantity), 0)
          : 0,
        amount: toNumber(item.totalAmount),
        paidAmount: toNumber(item.paidAmount),
        impact: -(toNumber(item.totalAmount) - toNumber(item.paidAmount)),
      })),
    ...receipts
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.receiptDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "receipt",
        displayType: getEntryDisplayType("receipt"),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        date: item.receiptDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: formatReceiptNumber(item.receiptNumber),
        itemSummary: item.refType === "sale" ? "Against sale" : "",
        note: String(item.notes || "").trim(),
        method: item.method || "-",
        quantity: 0,
        amount: toNumber(item.amount),
        impact: -toNumber(item.amount),
      })),
    ...payments
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.paymentDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "payment",
        displayType: getEntryDisplayType("payment"),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        date: item.paymentDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: formatPaymentNumber(item.paymentNumber),
        itemSummary: item.refType === "purchase" ? "Against purchase" : "",
        note: String(item.notes || "").trim(),
        method: item.method || "-",
        quantity: 0,
        amount: toNumber(item.amount),
        impact: toNumber(item.amount),
      })),
    ...boulders
      .filter((item) => String(item.partyId?._id || item.partyId) === String(party._id))
      .filter((item) => withinRange(item.boulderDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "boulder",
        displayType: getEntryDisplayType("boulder"),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        materialType: "Boulder",
        vehicleNo: item.vehicleNo || "-",
        date: item.boulderDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: item.boulderNumber || item.vehicleNo || "-",
        itemSummary: [
          item.vehicleNo ? `Vehicle ${item.vehicleNo}` : "",
          item.entryMode === "bulk"
            ? `${toNumber(item.tripCount)} trips x ${toNumber(item.averageWeight)} kg`
            : "",
          `Net ${toNumber(item.netWeight)} kg`,
        ].filter(Boolean).join(" | "),
        note: "",
        method: describeBoulderRates(item),
        entryMode: item.entryMode || "single",
        tripCount: toNumber(item.tripCount),
        averageWeight: toNumber(item.averageWeight),
        quantity: toNumber(item.netWeight),
        amount: toNumber(item.amount),
        impact: -toNumber(item.amount),
      })),
    // Blasting of a boulder load done by this party: money I owe them, apart from the supplier's boulder amount
    ...boulders
      .filter((item) => String(item.blastingPartyId?._id || item.blastingPartyId) === String(party._id))
      .filter(hasBlasting)
      .filter((item) => withinRange(item.boulderDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "blasting",
        displayType: getEntryDisplayType("blasting"),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        materialType: "Blasting",
        vehicleNo: item.vehicleNo || "-",
        date: item.boulderDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: item.boulderNumber || item.vehicleNo || "-",
        itemSummary: [
          item.vehicleNo ? `Vehicle ${item.vehicleNo}` : "",
          item.partyName ? `Supplier ${item.partyName}` : "",
          describeBlasting(item),
        ].filter(Boolean).join(" | "),
        note: "",
        method: `Blasting ${formatAmount(item.blastingRatePerTon)}/Ton`,
        entryMode: item.entryMode || "single",
        tripCount: toNumber(item.tripCount),
        averageWeight: toNumber(item.averageWeight),
        quantity: toNumber(item.netWeight),
        rate: toNumber(item.blastingRatePerTon),
        amount: toNumber(item.blastingAmount),
        impact: -toNumber(item.blastingAmount),
      })),
    // The unpaid part of an expense is money I owe the party. Older expenses have no paidAmount and were fully paid.
    ...expenses
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.expenseDate || item.createdAt, fromDate, toDate))
      .map((item) => {
        const amount = toNumber(item.amount);
        const paidAmount = item.paidAmount == null ? amount : Math.min(amount, toNumber(item.paidAmount));

        return {
          type: "expense",
          displayType: paidAmount >= amount ? "Cash Expense" : paidAmount > 0 ? "Partial Expense" : "Credit Expense",
          materialType: (item.expenseGroup?.name || item.customType) || "Expense",
          refId: item._id,
          partyId: party._id,
          partyName: party.name || "-",
          date: item.expenseDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          refNumber: item.expenseNumber || "-",
          itemSummary: (item.expenseGroup?.name || item.customType) || "",
          note: String(item.notes || "").trim(),
          method: item.account?.name || "-",
          quantity: 0,
          amount,
          paidAmount,
          impact: -(amount - paidAmount),
        };
      }),
    // A hired vehicle is money I owe the party; my vehicle given to them is money they owe me.
    // Charges billed inside a sale are skipped: the sale row already carries them.
    ...transports
      .filter((item) => String(item.partyId?._id || item.partyId) === String(party._id))
      .filter((item) => !isBilledInSale(item))
      .filter((item) => withinRange(item.entryDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "transport",
        displayType: getTransportDisplayType(item),
        materialType: "Transport",
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        vehicleNo: item.vehicleNo || "-",
        date: item.entryDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: item.entryNumber || "-",
        itemSummary: buildTransportSummary(item),
        note: String(item.notes || "").trim(),
        method: item.vehicleNo || "-",
        quantity: toNumber(item.quantity),
        quantityLabel: item.source === "monthly_hire" ? `${formatAmount(item.rate)}/month` : describeTransportBasis(item),
        amount: toNumber(item.amount),
        impact: item.direction === "payable" ? -toNumber(item.amount) : toNumber(item.amount),
      })),
    // Goods the customer sent back: they owe me less
    ...saleReturns
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.voucherDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "saleReturn",
        displayType: getEntryDisplayType("saleReturn"),
        materialType: item.items?.[0]?.productName || "Material",
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        date: item.voucherDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: item.voucherNumber || "-",
        itemSummary: `Against invoice ${item.sale?.invoiceNumber || "-"} | ${buildReturnSummary(item)}`,
        note: String(item.notes || "").trim(),
        method: item.sale?.invoiceNumber || "-",
        pricingMode: item.pricingMode || "per_ton",
        // Same unit as sale rows: kg for per-ton sales, m3 otherwise
        quantity: item.pricingMode === "per_cubic_meter" ? sumReturnQty(item) : sumReturnQty(item) * 1000,
        amount: toNumber(item.totalAmount),
        impact: -toNumber(item.totalAmount),
      })),
    // Goods I sent back to the supplier: I owe them less
    ...purchaseReturns
      .filter((item) => String(item.party?._id || item.party) === String(party._id))
      .filter((item) => withinRange(item.voucherDate || item.createdAt, fromDate, toDate))
      .map((item) => ({
        type: "purchaseReturn",
        displayType: getEntryDisplayType("purchaseReturn"),
        refId: item._id,
        partyId: party._id,
        partyName: party.name || "-",
        date: item.voucherDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        refNumber: item.voucherNumber || "-",
        itemSummary: `Against ${formatPurchaseNumber(item.purchase?.purchaseNumber)} | ${buildReturnSummary(item)}`,
        note: String(item.notes || "").trim(),
        method: formatPurchaseNumber(item.purchase?.purchaseNumber),
        quantity: sumReturnQty(item),
        amount: toNumber(item.totalAmount),
        impact: toNumber(item.totalAmount),
      }))
  );

  const sortedRows = rows.sort((firstRow, secondRow) => {
    const firstTime = new Date(firstRow.entryCreatedAt || firstRow.date).getTime() || 0;
    const secondTime = new Date(secondRow.entryCreatedAt || secondRow.date).getTime() || 0;
    if (firstTime !== secondTime) return firstTime - secondTime;
    return String(firstRow.refId || "").localeCompare(String(secondRow.refId || ""));
  });

  let runningBalance = 0;

  return sortedRows.map((row) => {
    runningBalance += toNumber(row.impact);
    return {
      ...row,
      runningBalance,
    };
  });
};

const buildOutstandingResponse = (parties, ledgerRows) => {
  const partyOutstanding = parties.map((party) => {
    const partyRows = ledgerRows.filter((row) => String(row.partyId) === String(party._id));
    const closingBalance = partyRows.length > 0
      ? toNumber(partyRows[partyRows.length - 1].runningBalance)
      : getPartyOpeningImpact(party);

    return {
      partyId: party._id,
      partyName: party.name || "-",
      receivable: closingBalance > 0 ? closingBalance : 0,
      payable: closingBalance < 0 ? Math.abs(closingBalance) : 0,
      netBalance: closingBalance,
    };
  });

  return {
    partyOutstanding,
    totalReceivable: partyOutstanding.reduce((sum, row) => sum + toNumber(row.receivable), 0),
    totalPayable: partyOutstanding.reduce((sum, row) => sum + toNumber(row.payable), 0),
  };
};

const buildSummary = (entries) => entries.reduce((acc, entry) => {
  const amount = Number(entry.amount || 0);
  const inAmount = Number(entry.inAmount || 0);
  const outAmount = Number(entry.outAmount || 0);

  acc.entryCount += 1;
  acc.totalInward += inAmount;
  acc.totalOutward += outAmount;

  if (entry.type === "sale") acc.sales += amount;
  if (entry.type === "purchase") acc.purchases += amount;
  if (entry.type === "receipt") acc.receipts += amount;
  if (entry.type === "payment") acc.payments += amount;
  if (entry.type === "expense") acc.expenses += amount;
  if (entry.type === "purchaseReturn") acc.purchaseReturns += amount;
  if (entry.type === "saleReturn") acc.saleReturns += amount;

  return acc;
}, {
  entryCount: 0,
  totalInward: 0,
  totalOutward: 0,
  sales: 0,
  purchases: 0,
  receipts: 0,
  payments: 0,
  expenses: 0,
  purchaseReturns: 0,
  saleReturns: 0,
});

const getPartyLedgerData = async ({ userId, partyId, fromDate, toDate }) => {
  const partyFilter = partyId ? { _id: partyId } : {};

  const [parties, sales, purchases, receipts, payments, boulders, transports, expenses, saleReturns, purchaseReturns] = await Promise.all([
    Party.find({ userId, ...partyFilter }).sort({ name: 1 }),
    Sales.find({ userId, ...(partyId ? { partyId } : {}) }).populate("partyId", "name").sort({ saleDate: 1, createdAt: 1 }),
    Purchase.find({ userId, ...(partyId ? { party: partyId } : {}) }).populate("party", "name").sort({ purchaseDate: 1, createdAt: 1 }),
    Receipt.find({ userId, ...(partyId ? { party: partyId } : {}) }).populate("party", "name").sort({ receiptDate: 1, createdAt: 1 }),
    Payment.find({ userId, ...(partyId ? { party: partyId } : {}) }).populate("party", "name").sort({ paymentDate: 1, createdAt: 1 }),
    // The party's own boulder entries and the ones it blasted
    Boulder.find({ userId, ...(partyId ? { $or: [{ partyId }, { blastingPartyId: partyId }] } : {}) }).sort({ boulderDate: 1, createdAt: 1 }),
    Transport.find({ userId, ...(partyId ? { partyId } : {}) }).sort({ entryDate: 1, createdAt: 1 }),
    Expense.find({ userId, ...(partyId ? { party: partyId } : { party: { $ne: null } }) })
      .populate("expenseGroup", "name")
      .populate("account", "name")
      .sort({ expenseDate: 1, createdAt: 1 }),
    SaleReturn.find({ userId, ...(partyId ? { party: partyId } : {}) }).populate("sale", "invoiceNumber").sort({ voucherDate: 1, createdAt: 1 }),
    PurchaseReturn.find({ userId, ...(partyId ? { party: partyId } : {}) }).populate("purchase", "purchaseNumber").sort({ voucherDate: 1, createdAt: 1 }),
  ]);

  const ledgerRows = parties.flatMap((party) => buildLedgerRowsForParty({
    party,
    sales,
    purchases,
    receipts,
    payments,
    boulders,
    transports,
    expenses,
    saleReturns,
    purchaseReturns,
    fromDate,
    toDate,
  }));

  return {
    parties,
    ledgerRows,
  };
};

const getStockLedgerData = async ({ userId, productId, fromDate, toDate }) => {
  const stockFilter = { userId };
  const purchaseFilter = { userId };
  const materialUsedFilter = { userId };

  if (productId) {
    stockFilter._id = productId;
    purchaseFilter["items.product"] = productId;
    materialUsedFilter.materialType = productId;
  }

  const purchaseReturnFilter = { userId };
  if (productId) purchaseReturnFilter["items.product"] = productId;

  const [stocks, purchases, materialUsedEntries, purchaseReturns] = await Promise.all([
    Stock.find(stockFilter).sort({ name: 1 }),
    Purchase.find(purchaseFilter)
      .populate("party", "name")
      .populate("items.product", "name unit")
      .sort({ purchaseDate: 1, createdAt: 1 }),
    MaterialUsed.find(materialUsedFilter)
      .populate("vehicle", "vehicleNo vehicleNumber")
      .populate("materialType", "name unit")
      .sort({ usedDate: 1, createdAt: 1 }),
    PurchaseReturn.find(purchaseReturnFilter)
      .populate("party", "name")
      .sort({ voucherDate: 1, createdAt: 1 }),
  ]);

  const ledgerRows = [
    ...purchases.flatMap((purchase) => (
      Array.isArray(purchase.items)
        ? purchase.items
            .filter((item) => !productId || String(item.product?._id || item.product) === String(productId))
            .filter(() => withinRange(purchase.purchaseDate || purchase.createdAt, fromDate, toDate))
            .map((item, index) => ({
              type: "purchase",
              displayType: getEntryDisplayType("purchase", purchase.type),
              refId: `${purchase._id}-${index}`,
              sourceRefId: purchase._id,
              productId: item.product?._id || item.product,
              productName: item.productName || item.product?.name || "-",
              unit: item.unit || item.product?.unit || "",
              partyName: purchase.party?.name || "-",
              date: purchase.purchaseDate || purchase.createdAt,
              entryCreatedAt: purchase.createdAt,
              refNumber: formatPurchaseNumber(purchase.purchaseNumber),
              vehicleNo: purchase.vehicleNo || "-",
              inQty: toNumber(item.quantity),
              outQty: 0,
              rate: toNumber(item.unitPrice),
              amount: toNumber(item.total),
              note: String(purchase.notes || purchase.supplierInvoice || "").trim(),
            }))
        : []
    )),
    ...materialUsedEntries
      .filter((entry) => withinRange(entry.usedDate || entry.createdAt, fromDate, toDate))
      .map((entry) => ({
        type: "materialUsed",
        displayType: getEntryDisplayType("materialUsed"),
        refId: entry._id,
        sourceRefId: entry._id,
        productId: entry.materialType?._id || entry.materialType,
        productName: entry.materialTypeName || entry.materialType?.name || "-",
        unit: entry.unit || entry.materialType?.unit || "",
        partyName: entry.vehicleNo || entry.vehicle?.vehicleNo || entry.vehicle?.vehicleNumber || "-",
        date: entry.usedDate || entry.createdAt,
        entryCreatedAt: entry.createdAt,
        refNumber: entry.vehicleNo || entry.vehicle?.vehicleNo || entry.vehicle?.vehicleNumber || "-",
        vehicleNo: entry.vehicleNo || entry.vehicle?.vehicleNo || entry.vehicle?.vehicleNumber || "-",
        inQty: 0,
        outQty: toNumber(entry.usedQty),
        rate: 0,
        amount: 0,
        note: String(entry.notes || "").trim(),
      })),
    ...purchaseReturns
      .filter((entry) => withinRange(entry.voucherDate || entry.createdAt, fromDate, toDate))
      .flatMap((entry) => (entry.items || [])
        .filter((item) => !productId || String(item.product) === String(productId))
        .map((item, index) => ({
          type: "purchaseReturn",
          displayType: getEntryDisplayType("purchaseReturn"),
          refId: `${entry._id}-${index}`,
          sourceRefId: entry._id,
          productId: item.product,
          productName: item.productName || "-",
          unit: item.unit || "",
          partyName: entry.party?.name || "-",
          date: entry.voucherDate || entry.createdAt,
          entryCreatedAt: entry.createdAt,
          refNumber: entry.voucherNumber || "-",
          vehicleNo: "-",
          inQty: 0,
          outQty: toNumber(item.quantity),
          rate: toNumber(item.unitPrice),
          amount: toNumber(item.total),
          note: String(entry.notes || "").trim(),
        }))),
  ].sort((firstRow, secondRow) => {
    const firstTime = new Date(firstRow.entryCreatedAt || firstRow.date).getTime() || 0;
    const secondTime = new Date(secondRow.entryCreatedAt || secondRow.date).getTime() || 0;
    if (firstTime !== secondTime) return firstTime - secondTime;
    return String(firstRow.refId || "").localeCompare(String(secondRow.refId || ""));
  });

  const runningQtyByProduct = new Map();
  const ledger = ledgerRows.map((row) => {
    const key = String(row.productId || row.productName || "");
    const nextRunningQty = toNumber(runningQtyByProduct.get(key)) + toNumber(row.inQty) - toNumber(row.outQty);
    runningQtyByProduct.set(key, nextRunningQty);

    return {
      ...row,
      runningQty: nextRunningQty,
    };
  });

  const currentStock = stocks.map((stock) => ({
    productId: stock._id,
    productName: stock.name || "-",
    unit: stock.unit || "",
    currentStock: toNumber(stock.currentStock),
  }));

  return {
    ledger,
    currentStock,
  };
};
const getOutstanding = async (_req, res) => {
  try {
    const { parties, ledgerRows } = await getPartyLedgerData({
      userId: _req.userId,
      partyId: null,
      fromDate: null,
      toDate: null,
    });

    return res.json(buildOutstandingResponse(parties, ledgerRows));
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load outstanding summary",
      error: error.message,
    });
  }
};

const getPartyLedger = async (req, res) => {
  try {
    const partyId = toObjectId(req.query.partyId);
    const fromDate = staffFrom(req, toDateBoundary(req.query.fromDate));
    const toDate = toDateBoundary(req.query.toDate, true);

    const { ledgerRows } = await getPartyLedgerData({ userId: req.userId, partyId, fromDate, toDate });
    return res.json(ledgerRows);
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load party ledger",
      error: error.message,
    });
  }
};

// A party's statement for a period, like a bank statement: the balance brought forward from
// everything before the period (the party's own opening balance included), the period's entries
// in date order with the balance after each, and the closing balance.
const getPartyStatement = async (req, res) => {
  try {
    const partyId = toObjectId(req.query.partyId);
    const fromDate = staffFrom(req, toDateBoundary(req.query.fromDate));
    const toDate = toDateBoundary(req.query.toDate, true);
    if (!partyId || !fromDate || !toDate) {
      return res.status(400).json({ message: "Choose the party and the period" });
    }

    const { parties, ledgerRows } = await getPartyLedgerData({ userId: req.userId, partyId, fromDate: null, toDate: null });
    if (parties.length === 0) {
      return res.status(404).json({ message: "Party not found" });
    }

    const entryDay = (row) => new Date(row.date || row.entryCreatedAt);
    let openingBalance = 0;
    const periodRows = [];
    ledgerRows.forEach((row) => {
      // The party's opening balance is what it owed before any entry, so it is always brought forward
      if (row.type === "opening" || entryDay(row) < fromDate) {
        openingBalance += toNumber(row.impact);
      } else if (entryDay(row) <= toDate) {
        periodRows.push(row);
      }
    });

    periodRows.sort((firstRow, secondRow) => (
      entryDay(firstRow) - entryDay(secondRow)
      || new Date(firstRow.entryCreatedAt) - new Date(secondRow.entryCreatedAt)
      || String(firstRow.refId || "").localeCompare(String(secondRow.refId || ""))
    ));

    let balance = openingBalance;
    const rows = periodRows.map((row) => {
      balance += toNumber(row.impact);
      return { ...row, runningBalance: balance };
    });

    const party = parties[0];
    // The crusher's own details head the statement
    const owner = await User.findById(req.userId).select("name mobile businessAddress gstin state").lean();
    return res.json({
      business: {
        name: owner?.name || "",
        mobile: owner?.mobile || "",
        address: owner?.businessAddress || "",
        gstin: owner?.gstin || "",
        state: owner?.state || "",
      },
      party: { _id: party._id, name: party.name, mobile: party.mobile, address: party.address, gstin: party.gstin, type: party.type },
      fromDate,
      toDate,
      openingBalance,
      rows,
      closingBalance: balance,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load party statement",
      error: error.message,
    });
  }
};

const getStockLedger = async (req, res) => {
  try {
    const productId = toObjectId(req.query.productId);
    const fromDate = staffFrom(req, toDateBoundary(req.query.fromDate));
    const toDate = toDateBoundary(req.query.toDate, true);

    const stockLedger = await getStockLedgerData({ userId: req.userId, productId, fromDate, toDate });
    return res.json(stockLedger);
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load stock ledger",
      error: error.message,
    });
  }
};

const getPartyLedgerEntryDetail = async (req, res) => {
  try {
    const type = String(req.query.type || "").trim().toLowerCase();
    const refId = req.query.refId;

    if (!refId || !mongoose.Types.ObjectId.isValid(refId)) {
      return res.status(400).json({ message: "Valid refId is required" });
    }

    if (type === "sale") {
      const sale = await Sales.findOne(scopedIdFilter(req, refId)).populate("partyId", "name");
      if (!sale) return res.status(404).json({ message: "Sale not found" });
      const quantity = sale.pricingMode === "per_cubic_meter"
        ? toNumber(sale.cubicMeterQty)
        : toNumber(sale.netWeight || sale.materialWeight);

      return res.json({
        type: "sale",
        title: "Sale Voucher",
        refNumber: sale.invoiceNumber || "-",
        partyName: sale.partyId?.name || "-",
        amount: toNumber(sale.totalAmount),
        quantity,
        method: sale.vehicleNo || "-",
        date: sale.saleDate || sale.createdAt,
        accountName: sale.partyId?.name || "-",
        linkedReference: sale.vehicleNo || "",
        notes: String(sale.notes || "").trim(),
        fields: [
          { label: "Invoice Date", value: sale.saleDate || sale.createdAt },
          { label: "Sale Type", value: getSaleTypeLabel(sale.totalAmount, sale.paidAmount) },
          { label: "Billed By", value: sale.pricingMode === "per_cubic_meter" ? "CFT (cubic feet)" : "Ton (weight)" },
          ...(sale.isRoyalty && toNumber(sale.royaltyAmount) > 0
            ? [
                ...(sale.royaltyNo ? [{ label: "Royalty No", value: sale.royaltyNo }] : []),
                { label: "Royalty", value: `${formatAmount(sale.royaltyAmount)} (${toNumber(sale.royaltyQty)} ton x ${formatAmount(sale.royaltyRate)})` },
              ]
            : []),
          ...(sale.isGst && toNumber(sale.gstAmount) > 0
            ? [
                { label: "Taxable Amount", value: formatAmount(toNumber(sale.totalAmount) - toNumber(sale.gstAmount) - getSaleTransportCharge(sale)) },
                { label: `GST ${toNumber(sale.gstRate)}%`, value: formatAmount(sale.gstAmount) },
                ...(getSaleTransportCharge(sale) > 0 ? [{ label: "Transport (no GST)", value: formatAmount(getSaleTransportCharge(sale)) }] : []),
                { label: "Total With GST", value: formatAmount(sale.totalAmount) },
              ]
            : []),
          { label: "Paid Amount", value: formatAmount(getSaleAmounts(sale).paidAmount) },
          { label: "Pending Amount", value: formatAmount(getSaleAmounts(sale).pendingAmount) },
          { label: "Vehicle No", value: sale.vehicleNo || "-" },
          // The quantity it is billed by, and the weight of a sale by volume that was weighed too
          ...(sale.pricingMode === "per_cubic_meter"
            ? [
                { label: "Cubic Feet Qty", value: toNumber(sale.cubicMeterQty) || "-" },
                { label: "Rate Per Cft", value: toNumber(sale.rate) || "-" },
              ]
            : []),
          ...(sale.pricingMode !== "per_cubic_meter" || toNumber(sale.netWeight) > 0
            ? [
                { label: "Gross Weight", value: toNumber(sale.grossWeight, toNumber(sale.netWeight)) || "-" },
                { label: "Tare Weight", value: toNumber(sale.tareWeight, toNumber(sale.vehicleWeight)) || "-" },
                { label: "Net Weight", value: toNumber(sale.netWeight, toNumber(sale.materialWeight)) || "-" },
              ]
            : []),
          ...(sale.pricingMode !== "per_cubic_meter" ? [{ label: "Rate Per Ton", value: toNumber(sale.rate) || "-" }] : []),
        ],
        items: [],
      });
    }

    if (type === "purchase") {
      const purchase = await Purchase.findOne(scopedIdFilter(req, refId))
        .populate("party", "name")
        .populate("items.product", "name unit");

      if (!purchase) return res.status(404).json({ message: "Purchase not found" });

      return res.json({
        type: "purchase",
        title: "Purchase Voucher",
        refNumber: formatPurchaseNumber(purchase.purchaseNumber),
        partyName: purchase.party?.name || "-",
        amount: toNumber(purchase.totalAmount),
        quantity: Array.isArray(purchase.items)
          ? purchase.items.reduce((sum, row) => sum + toNumber(row.quantity), 0)
          : 0,
        method: purchase.supplierInvoice || "-",
        date: purchase.purchaseDate || purchase.createdAt,
        accountName: purchase.party?.name || "-",
        linkedReference: purchase.supplierInvoice || "",
        notes: String(purchase.notes || "").trim(),
        fields: [
          { label: "Purchase Date", value: purchase.purchaseDate || purchase.createdAt },
          { label: "Supplier Invoice", value: purchase.supplierInvoice || "-" },
          ...(purchase.fillVehicleNo
            ? [
                { label: "Filled At Pump Into", value: purchase.fillVehicleNo },
                ...(purchase.fillMeter !== null && purchase.fillMeter !== undefined ? [{ label: "Meter At Pump", value: String(purchase.fillMeter) }] : []),
              ]
            : []),
          { label: "Paid Amount", value: formatAmount(purchase.paidAmount) },
          { label: "Pending Amount", value: formatAmount(toNumber(purchase.totalAmount) - toNumber(purchase.paidAmount)) },
          { label: "Invoice Link", value: purchase.invoiceLink || "-" },
        ],
        items: Array.isArray(purchase.items)
          ? purchase.items.map((item, index) => ({
              id: `${purchase._id}-${index}`,
              productName: item.productName || item.product?.name || "Item",
              quantity: toNumber(item.quantity),
              unitPrice: toNumber(item.unitPrice),
              total: toNumber(item.total),
              unit: item.unit || item.product?.unit || "",
            }))
          : [],
      });
    }

    if (type === "salereturn" || type === "purchasereturn") {
      const isSale = type === "salereturn";
      const entry = isSale
        ? await SaleReturn.findOne(scopedIdFilter(req, refId)).populate("party", "name").populate("sale", "invoiceNumber saleDate")
        : await PurchaseReturn.findOne(scopedIdFilter(req, refId)).populate("party", "name").populate("purchase", "purchaseNumber purchaseDate supplierInvoice");
      if (!entry) return res.status(404).json({ message: `${isSale ? "Sale" : "Purchase"} return not found` });

      const against = isSale ? entry.sale?.invoiceNumber || "-" : formatPurchaseNumber(entry.purchase?.purchaseNumber);

      return res.json({
        type: isSale ? "saleReturn" : "purchaseReturn",
        title: isSale ? "Sale Return Voucher" : "Purchase Return Voucher",
        refNumber: entry.voucherNumber || "-",
        partyName: entry.party?.name || "-",
        amount: toNumber(entry.totalAmount),
        quantity: sumReturnQty(entry),
        method: against,
        date: entry.voucherDate || entry.createdAt,
        accountName: entry.party?.name || "-",
        linkedReference: against,
        notes: String(entry.notes || "").trim(),
        fields: [
          { label: "Return Date", value: entry.voucherDate || entry.createdAt },
          { label: isSale ? "Against Invoice" : "Against Purchase", value: against },
          ...(isSale
            ? [{ label: "Invoice Date", value: entry.sale?.saleDate || "-" }]
            : [
                { label: "Purchase Date", value: entry.purchase?.purchaseDate || "-" },
                { label: "Supplier Invoice", value: entry.purchase?.supplierInvoice || "-" },
              ]),
        ],
        items: (entry.items || []).map((item, index) => ({
          id: `${entry._id}-${index}`,
          productName: item.productName || "Item",
          quantity: toNumber(item.quantity),
          unitPrice: toNumber(item.unitPrice),
          total: toNumber(item.total),
          unit: item.unit || "",
        })),
      });
    }

    if (type === "receipt") {
      const receipt = await Receipt.findOne(scopedIdFilter(req, refId)).populate("party", "name");
      if (!receipt) return res.status(404).json({ message: "Receipt not found" });

      const linkedSale = receipt.refType === "sale" && receipt.refId
        ? await Sales.findOne(scopedIdFilter(req, receipt.refId)).select("invoiceNumber")
        : null;

      return res.json({
        type: "receipt",
        title: "Receipt Voucher",
        refNumber: formatReceiptNumber(receipt.receiptNumber),
        partyName: receipt.party?.name || "-",
        amount: toNumber(receipt.amount),
        quantity: 0,
        method: receipt.method || "-",
        date: receipt.receiptDate || receipt.createdAt,
        accountName: receipt.party?.name || "-",
        linkedReference: linkedSale?.invoiceNumber || "",
        notes: String(receipt.notes || "").trim(),
        fields: [
          { label: "Receipt Date", value: receipt.receiptDate || receipt.createdAt },
          { label: "Method", value: receipt.method || "-" },
          { label: "Reference Type", value: receipt.refType || "-" },
        ],
        items: [],
      });
    }

    if (type === "payment") {
      const payment = await Payment.findOne(scopedIdFilter(req, refId)).populate("party", "name");
      if (!payment) return res.status(404).json({ message: "Payment not found" });

      const linkedPurchase = payment.refType === "purchase" && payment.refId
        ? await Purchase.findOne(scopedIdFilter(req, payment.refId)).select("purchaseNumber")
        : null;

      return res.json({
        type: "payment",
        title: "Payment Voucher",
        refNumber: formatPaymentNumber(payment.paymentNumber),
        partyName: payment.party?.name || "-",
        amount: toNumber(payment.amount),
        quantity: 0,
        method: payment.method || "-",
        date: payment.paymentDate || payment.createdAt,
        accountName: payment.party?.name || "-",
        linkedReference: linkedPurchase ? formatPurchaseNumber(linkedPurchase.purchaseNumber) : "",
        notes: String(payment.notes || "").trim(),
        fields: [
          { label: "Payment Date", value: payment.paymentDate || payment.createdAt },
          { label: "Method", value: payment.method || "-" },
          { label: "Reference Type", value: payment.refType || "-" },
        ],
        items: [],
      });
    }

    if (type === "boulder") {
      const boulder = await Boulder.findOne(scopedIdFilter(req, refId));
      if (!boulder) return res.status(404).json({ message: "Boulder not found" });
      const blastingParty = hasBlasting(boulder)
        ? await Party.findOne({ _id: boulder.blastingPartyId, userId: boulder.userId }).select("name")
        : null;

      return res.json({
        type: "boulder",
        title: "Boulder Voucher",
        refNumber: boulder.boulderNumber || boulder.vehicleNo || "-",
        partyName: boulder.partyName || "-",
        amount: toNumber(boulder.amount),
        quantity: toNumber(boulder.netWeight),
        entryMode: boulder.entryMode || "single",
        tripCount: toNumber(boulder.tripCount),
        averageWeight: toNumber(boulder.averageWeight),
        method: boulder.vehicleNo || "-",
        date: boulder.boulderDate || boulder.createdAt,
        accountName: boulder.partyName || "-",
        linkedReference: boulder.vehicleNo || "",
        notes: "",
        fields: [
          { label: "Boulder Date", value: boulder.boulderDate || boulder.createdAt },
          { label: "Vehicle No", value: boulder.vehicleNo || "-" },
          ...(boulder.entryMode === "bulk"
            ? [
                { label: "Entry Type", value: "Bulk (trip wise)" },
                { label: "No. of Trips", value: toNumber(boulder.tripCount) || "-" },
                { label: "Average Weight / Trip (kg)", value: toNumber(boulder.averageWeight) || "-" },
              ]
            : [
                { label: "Gross Weight", value: toNumber(boulder.grossWeight) || "-" },
                { label: "Tare Weight", value: toNumber(boulder.tareWeight) || "-" },
              ]),
          { label: "Net Weight", value: toNumber(boulder.netWeight) || "-" },
          boulder.boulderRateBasis === "per_trip"
            ? { label: "Rate Per Trip", value: toNumber(boulder.boulderRatePerTrip) || "-" }
            : { label: "Rate Per Ton", value: toNumber(boulder.boulderRatePerTon) || "-" },
          ...(toNumber(boulder.transportAmount) > 0
            ? [
                { label: "Boulder Amount", value: toNumber(boulder.boulderAmount) },
                { label: `Transport Rate (${boulder.transportRateBasis === "per_trip" ? "Per Trip" : "Per Ton"})`, value: toNumber(boulder.transportRate) },
                { label: "Transport Amount", value: toNumber(boulder.transportAmount) },
              ]
            : []),
          ...(hasBlasting(boulder)
            ? [
                { label: "Blasting By", value: blastingParty?.name || "-" },
                { label: "Blasting Rate Per Ton", value: toNumber(boulder.blastingRatePerTon) },
                { label: "Blasting Amount", value: toNumber(boulder.blastingAmount) },
              ]
            : []),
        ],
        items: [],
      });
    }

    // The blasting part of a boulder entry, opened from the blasting party's ledger
    if (type === "blasting") {
      const boulder = await Boulder.findOne(scopedIdFilter(req, refId)).populate("blastingPartyId", "name");
      if (!boulder) return res.status(404).json({ message: "Boulder not found" });
      const blastingPartyName = boulder.blastingPartyId?.name || "-";

      return res.json({
        type: "blasting",
        title: "Blasting Voucher",
        refNumber: boulder.boulderNumber || boulder.vehicleNo || "-",
        partyName: blastingPartyName,
        amount: toNumber(boulder.blastingAmount),
        quantity: toNumber(boulder.netWeight),
        entryMode: boulder.entryMode || "single",
        tripCount: toNumber(boulder.tripCount),
        averageWeight: toNumber(boulder.averageWeight),
        method: boulder.vehicleNo || "-",
        date: boulder.boulderDate || boulder.createdAt,
        accountName: blastingPartyName,
        linkedReference: boulder.boulderNumber || "",
        notes: "",
        fields: [
          { label: "Boulder Date", value: boulder.boulderDate || boulder.createdAt },
          { label: "Boulder Entry", value: boulder.boulderNumber || "-" },
          { label: "Vehicle No", value: boulder.vehicleNo || "-" },
          { label: "Supplier", value: boulder.partyName || "-" },
          ...(boulder.entryMode === "bulk"
            ? [{ label: "No. of Trips", value: toNumber(boulder.tripCount) || "-" }]
            : []),
          { label: "Net Weight", value: toNumber(boulder.netWeight) || "-" },
          { label: "Blasting Rate Per Ton", value: toNumber(boulder.blastingRatePerTon) },
          { label: "Blasting Amount", value: toNumber(boulder.blastingAmount) },
        ],
        items: [],
      });
    }

    if (type === "expense") {
      const expense = await Expense.findOne(scopedIdFilter(req, refId))
        .populate("party", "name")
        .populate("expenseGroup", "name")
        .populate("account", "name");
      if (!expense) return res.status(404).json({ message: "Expense not found" });

      const amount = toNumber(expense.amount);
      const paidAmount = expense.paidAmount == null ? amount : toNumber(expense.paidAmount);

      return res.json({
        type: "expense",
        title: "Expense Voucher",
        refNumber: expense.expenseNumber || "-",
        partyName: expense.party?.name || "-",
        amount,
        quantity: 0,
        method: expense.account?.name || "-",
        date: expense.expenseDate || expense.createdAt,
        accountName: expense.account?.name || "-",
        linkedReference: "",
        notes: String(expense.notes || "").trim(),
        fields: [
          { label: "Expense Date", value: expense.expenseDate || expense.createdAt },
          { label: "Expense Type", value: (expense.expenseGroup?.name || expense.customType) || "-" },
          { label: "Paid Amount", value: formatAmount(paidAmount) },
          { label: "Pending Amount", value: formatAmount(Math.max(0, amount - paidAmount)) },
          { label: "Paid From", value: expense.account?.name || "-" },
        ],
        items: [],
      });
    }

    if (type === "transport") {
      const entry = await Transport.findOne(scopedIdFilter(req, refId))
        .populate("partyId", "name")
        .populate("saleId", "invoiceNumber");
      if (!entry) return res.status(404).json({ message: "Transport entry not found" });

      return res.json({
        type: "transport",
        title: entry.source === "monthly_hire"
          ? entry.direction === "payable" ? "Monthly Hire Voucher" : "Monthly Rent Voucher"
          : entry.direction === "payable" ? "Transport Hire Voucher" : "Transport Income Voucher",
        refNumber: entry.entryNumber || "-",
        partyName: entry.partyId?.name || "-",
        amount: toNumber(entry.amount),
        quantity: toNumber(entry.quantity),
        quantityLabel: entry.source === "monthly_hire" ? `${formatAmount(entry.rate)}/month` : describeTransportBasis(entry),
        method: entry.vehicleNo || "-",
        date: entry.entryDate || entry.createdAt,
        accountName: entry.partyId?.name || "-",
        linkedReference: entry.saleId?.invoiceNumber || "",
        notes: String(entry.notes || "").trim(),
        fields: [
          { label: "Entry Date", value: entry.entryDate || entry.createdAt },
          { label: "Entry Type", value: entry.direction === "payable" ? "Hired vehicle (you pay)" : "Your vehicle given (you receive)" },
          { label: "Vehicle No", value: entry.vehicleNo || "-" },
          { label: "Charged As", value: describeTransportBasis(entry) },
          ...(entry.fromDate ? [{ label: "From Date", value: entry.fromDate }] : []),
          ...(entry.toDate ? [{ label: "To Date", value: entry.toDate }] : []),
        ],
        items: [],
      });
    }

    return res.status(400).json({ message: "Voucher detail is not supported for this type yet" });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load voucher detail",
      error: error.message,
    });
  }
};

const getDayBook = async (req, res) => {
  try {
    const fromDate = toDateBoundary(req.query.fromDate);
    const toDate = toDateBoundary(req.query.toDate, true);

    const [
      sales,
      purchases,
      payments,
      receipts,
      expenses,
      boulders,
      materialUsedEntries,
      transports,
      saleReturns,
      purchaseReturns,
    ] = await Promise.all([
      Sales.find(scopedFilter(req)).populate("partyId", "name").sort({ saleDate: -1, createdAt: -1 }),
      Purchase.find(scopedFilter(req)).populate("party", "name").sort({ purchaseDate: -1, createdAt: -1 }),
      Payment.find(scopedFilter(req)).populate("party", "name").sort({ paymentDate: -1, createdAt: -1 }),
      Receipt.find(scopedFilter(req)).populate("party", "name").sort({ receiptDate: -1, createdAt: -1 }),
      Expense.find(scopedFilter(req)).populate("party", "name").populate("expenseGroup", "name").sort({ expenseDate: -1, createdAt: -1 }),
      Boulder.find(scopedFilter(req)).populate("blastingPartyId", "name").sort({ boulderDate: -1, createdAt: -1 }),
      MaterialUsed.find(scopedFilter(req)).populate("vehicle", "vehicleNo vehicleNumber").populate("materialType", "name").sort({ usedDate: -1, createdAt: -1 }),
      Transport.find(scopedFilter(req)).populate("partyId", "name").sort({ entryDate: -1, createdAt: -1 }),
      SaleReturn.find(scopedFilter(req)).populate("party", "name").populate("sale", "invoiceNumber").sort({ voucherDate: -1, createdAt: -1 }),
      PurchaseReturn.find(scopedFilter(req)).populate("party", "name").populate("purchase", "purchaseNumber").sort({ voucherDate: -1, createdAt: -1 }),
    ]);

    // Returns change what a party owes, not cash, so they carry no in / out amount
    const returnEntries = [
      ...saleReturns.map((item) => ({ item, type: "saleReturn", against: `Invoice ${item.sale?.invoiceNumber || "-"}` })),
      ...purchaseReturns.map((item) => ({ item, type: "purchaseReturn", against: formatPurchaseNumber(item.purchase?.purchaseNumber) })),
    ]
      .filter(({ item }) => withinRange(item.voucherDate || item.createdAt, fromDate, toDate))
      .map(({ item, type, against }) => ({
        type,
        displayType: getEntryDisplayType(type),
        refId: item._id,
        date: item.voucherDate || item.createdAt,
        entryCreatedAt: item.createdAt,
        voucherNumber: item.voucherNumber || "-",
        partyName: item.party?.name || "-",
        method: [against, buildReturnSummary(item)].filter(Boolean).join(" | "),
        totalAmount: toNumber(item.totalAmount),
        amount: toNumber(item.totalAmount),
        inAmount: 0,
        outAmount: 0,
      }));

    const entries = [
      ...returnEntries,
      ...sales
        .filter((item) => withinRange(item.saleDate || item.createdAt, fromDate, toDate))
        .map((item) => {
          const saleAmounts = getSaleAmounts(item);
          const saleCashIn = saleAmounts.paidAmount;

          return {
          type: "sale",
          displayType: getSaleTypeLabel(item.totalAmount, item.paidAmount),
          refId: item._id,
            date: item.saleDate || item.createdAt,
            entryCreatedAt: item.createdAt,
            voucherNumber: item.invoiceNumber || "-",
            partyName: item.partyId?.name || "-",
            vehicleNo: item.vehicleNo || "",
            materialSummary: buildSaleMaterialSummary(item),
            method: [
              getSaleTypeLabel(item.totalAmount, item.paidAmount),
              item.vehicleNo ? `Vehicle ${item.vehicleNo}` : "",
              saleQuantityLabel(item) ? `Qty ${saleQuantityLabel(item)}` : "",
            ].filter(Boolean).join(" | ") || "-",
            totalAmount: saleAmounts.totalAmount,
            paidAmount: saleAmounts.paidAmount,
            amount: saleAmounts.totalAmount,
            inAmount: saleCashIn,
            outAmount: 0,
          };
        }),
      ...purchases
        .filter((item) => withinRange(item.purchaseDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "purchase",
          displayType: getPurchaseTypeLabel(item.totalAmount, item.paidAmount),
          refId: item._id,
          date: item.purchaseDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: formatPurchaseNumber(item.purchaseNumber),
          partyName: item.party?.name || "-",
          method: item.supplierInvoice || "-",
          totalAmount: Number(item.totalAmount || 0),
          paidAmount: Number(item.paidAmount || 0),
          amount: Number(item.totalAmount || 0),
          inAmount: 0,
          outAmount: Number(item.paidAmount || 0),
        })),
      ...payments
        .filter((item) => withinRange(item.paymentDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "payment",
          displayType: getEntryDisplayType("payment"),
          refId: item._id,
          date: item.paymentDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: formatPaymentNumber(item.paymentNumber),
          partyName: item.party?.name || "-",
          method: item.method || "-",
          amount: Number(item.amount || 0),
          inAmount: 0,
          outAmount: Number(item.amount || 0),
        })),
      ...receipts
        .filter((item) => withinRange(item.receiptDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "receipt",
          displayType: getEntryDisplayType("receipt"),
          refId: item._id,
          date: item.receiptDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: formatReceiptNumber(item.receiptNumber),
          partyName: item.party?.name || "-",
          method: item.method || "-",
          amount: Number(item.amount || 0),
          inAmount: Number(item.amount || 0),
          outAmount: 0,
        })),
      ...expenses
        .filter((item) => withinRange(item.expenseDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "expense",
          displayType: getEntryDisplayType("expense"),
          refId: item._id,
          date: item.expenseDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: item.expenseNumber || "-",
          partyName: item.party?.name || (item.expenseGroup?.name || item.customType) || "-",
          method: item.method || "-",
          amount: Number(item.amount || 0),
          totalAmount: Number(item.amount || 0),
          paidAmount: item.paidAmount == null ? Number(item.amount || 0) : Number(item.paidAmount || 0),
          inAmount: 0,
          outAmount: item.paidAmount == null ? Number(item.amount || 0) : Number(item.paidAmount || 0),
        })),
      ...boulders
        .filter((item) => withinRange(item.date || item.boulderDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "boulder",
          displayType: getEntryDisplayType("boulder"),
          refId: item._id,
          date: item.date || item.boulderDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: item.boulderNumber || item.vehicleNo || "-",
          partyName: item.partyName || item.vehicleNo || "-",
          vehicleNo: item.vehicleNo || "",
          method: `Vehicle ${item.vehicleNo || "-"}${item.entryMode === "bulk" ? ` | Trips ${Number(item.tripCount || 0)} x Avg ${Number(item.averageWeight || 0)}` : ""} | Gross ${Number(item.grossWeight || 0)} | Tare ${Number(item.tareWeight || 0)} | Net ${Number(item.netWeight || 0)} | ${describeBoulderRates(item)}`,
          amount: Number(item.amount || 0),
          inAmount: 0,
          outAmount: 0,
        })),
      // Blasting owed to the blasting party, on credit like the boulder itself
      ...boulders
        .filter(hasBlasting)
        .filter((item) => withinRange(item.boulderDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "blasting",
          displayType: getEntryDisplayType("blasting"),
          refId: item._id,
          date: item.boulderDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: item.boulderNumber || item.vehicleNo || "-",
          partyName: item.blastingPartyId?.name || "-",
          vehicleNo: item.vehicleNo || "",
          method: `Vehicle ${item.vehicleNo || "-"} | ${describeBlasting(item)}`,
          amount: Number(item.blastingAmount || 0),
          inAmount: 0,
          outAmount: 0,
        })),
      ...materialUsedEntries
        .filter((item) => withinRange(item.usedDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "materialUsed",
          displayType: getEntryDisplayType("materialUsed"),
          refId: item._id,
          date: item.usedDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: item.vehicleNo || item.vehicle?.vehicleNo || item.vehicle?.vehicleNumber || "-",
          partyName: item.materialTypeName || item.materialType?.name || "-",
          method: `${Number(item.usedQty || 0)} ${item.unit || ""}`.trim() || "-",
          amount: 0,
          inAmount: 0,
          outAmount: 0,
        })),
      // On credit like boulder: no money moves until a payment or receipt is entered.
      // Charges billed inside a sale are part of that sale's row.
      ...transports
        .filter((item) => !isBilledInSale(item))
        .filter((item) => withinRange(item.entryDate || item.createdAt, fromDate, toDate))
        .map((item) => ({
          type: "transport",
          displayType: getTransportDisplayType(item),
          refId: item._id,
          date: item.entryDate || item.createdAt,
          entryCreatedAt: item.createdAt,
          voucherNumber: item.entryNumber || "-",
          partyName: item.partyId?.name || "-",
          vehicleNo: item.vehicleNo || "",
          method: buildTransportSummary(item) || "-",
          amount: Number(item.amount || 0),
          inAmount: 0,
          outAmount: 0,
        })),
    ].sort((a, b) => {
      const aTime = new Date(a.date || a.entryCreatedAt).getTime() || 0;
      const bTime = new Date(b.date || b.entryCreatedAt).getTime() || 0;
      return bTime - aTime;
    });

    return res.json({
      summary: buildSummary(entries),
      entries,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load day book",
      error: error.message,
    });
  }
};

const getDashboardAnalytics = async (req, res) => {
  try {
    const now = new Date();
    
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    const startOf3DaysAgo = new Date(startOfToday);
    startOf3DaysAgo.setDate(startOf3DaysAgo.getDate() - 2); // 3 days inclusive

    const startOf7DaysAgo = new Date(startOfToday);
    startOf7DaysAgo.setDate(startOf7DaysAgo.getDate() - 6); // 7 days inclusive 
    
    const startOf30DaysAgo = new Date(startOfToday);
    startOf30DaysAgo.setDate(startOf30DaysAgo.getDate() - 29); // 30 days inclusive

    const startOf90DaysAgo = new Date(startOfToday);
    startOf90DaysAgo.setDate(startOf90DaysAgo.getDate() - 89); // 90 days inclusive
    
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    // ?fromDate=2026-10-01&toDate=2026-10-15 adds a "custom" period: its totals, trend and breakdowns
    let custom = null;
    if (req.query.fromDate || req.query.toDate) {
      const from = toDateBoundary(req.query.fromDate);
      const to = toDateBoundary(req.query.toDate, true);
      if (!from || !to) return res.status(400).json({ message: "Pick both a from date and a to date" });
      if (from > to) return res.status(400).json({ message: "From date must be on or before to date" });
      custom = { from, to, groupBy: Math.round((to - from) / (24 * 60 * 60 * 1000)) > 62 ? "month" : "day" };
    }
    const inCustom = (date) => Boolean(custom) && date >= custom.from && date <= custom.to;

    const [boulders, expenses, sales, parties, purchases, receipts, payments] = await Promise.all([
      Boulder.find(scopedFilter(req)).select("netWeight boulderDate createdAt partyId amount").lean(),
      Expense.find(scopedFilter(req)).select("amount expenseDate createdAt expenseGroup customType").populate("expenseGroup", "name").lean(),
      Sales.find(scopedFilter(req)).select("stoneSize netWeight materialWeight totalAmount paidAmount saleDate createdAt partyId type").lean(),
      Party.find(scopedFilter(req)).select("name openingBalance openingBalanceType").lean(),
      Purchase.find(scopedFilter(req)).select("totalAmount purchaseDate createdAt party type").lean(),
      Receipt.find(scopedFilter(req)).select("amount receiptDate createdAt party").lean(),
      Payment.find(scopedFilter(req)).select("amount paymentDate createdAt party").lean()
    ]);
    
    const getDaysMap = (daysCount) => {
      const map = new Map();
      const order = [];
      for (let i = daysCount - 1; i >= 0; i--) {
        const d = new Date(startOfToday);
        d.setDate(d.getDate() - i);
        map.set(d.getTime(), 0);
        order.push(d.getTime());
      }
      return { map, order };
    };
    
    const d7 = getDaysMap(7);
    const d30 = getDaysMap(30);
    const d90 = getDaysMap(90);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    // The custom period's trend points: every day of it, or every month ("2026 Jan") once it is longer than ~2 months
    const customKeyOf = (date) => (custom?.groupBy === "month"
      ? `${date.getFullYear()} ${months[date.getMonth()]}`
      : new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime());
    const customOrder = [];
    if (custom) {
      const cursor = new Date(custom.from);
      if (custom.groupBy === "month") cursor.setDate(1);
      while (cursor <= custom.to) {
        customOrder.push(customKeyOf(cursor));
        if (custom.groupBy === "month") cursor.setMonth(cursor.getMonth() + 1);
        else cursor.setDate(cursor.getDate() + 1);
      }
    }
    const customLabel = (key) => (custom?.groupBy === "month"
      ? key
      : new Date(key).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }));

    const computeTrendAndStats = (items, dateField, valueField, fallbackValueField) => {
      const stats = { today: 0, last3Days: 0, last7Days: 0, last30Days: 0, last90Days: 0, thisYear: 0, lifetime: 0, ...(custom ? { custom: 0 } : {}) };

      const map7d = new Map(d7.map);
      const map30d = new Map(d30.map);
      const map90d = new Map(d90.map);
      const mapYear = new Map(months.map(m => [m, 0]));
      const mapLifetime = new Map();
      const mapCustom = new Map(customOrder.map((key) => [key, 0]));

      for (const item of items) {
        const itemDate = new Date(item[dateField] || item.createdAt);
        const value = toNumber(item[valueField], fallbackValueField ? toNumber(item[fallbackValueField]) : 0);
        
        stats.lifetime += value;
        if (itemDate >= startOfToday) stats.today += value;
        if (itemDate >= startOf3DaysAgo) stats.last3Days += value;
        if (itemDate >= startOf7DaysAgo) stats.last7Days += value;
        if (itemDate >= startOf30DaysAgo) stats.last30Days += value;
        if (itemDate >= startOf90DaysAgo) stats.last90Days += value;
        if (itemDate >= startOfYear) stats.thisYear += value;
        if (inCustom(itemDate)) {
          stats.custom += value;
          const customKey = customKeyOf(itemDate);
          if (mapCustom.has(customKey)) mapCustom.set(customKey, mapCustom.get(customKey) + value);
        }

        const dayTimestamp = new Date(itemDate.getFullYear(), itemDate.getMonth(), itemDate.getDate()).getTime();
        
        if (map7d.has(dayTimestamp)) map7d.set(dayTimestamp, map7d.get(dayTimestamp) + value);
        if (map30d.has(dayTimestamp)) map30d.set(dayTimestamp, map30d.get(dayTimestamp) + value);
        if (map90d.has(dayTimestamp)) map90d.set(dayTimestamp, map90d.get(dayTimestamp) + value);

        if (itemDate.getFullYear() === now.getFullYear()) {
           const mn = months[itemDate.getMonth()];
           mapYear.set(mn, mapYear.get(mn) + value);
        }

        const monthKey = `${itemDate.getFullYear()} ${months[itemDate.getMonth()]}`;
        mapLifetime.set(monthKey, (mapLifetime.get(monthKey) || 0) + value);
      }
      
      const toTrend = (map, orderKeys) => orderKeys.map(ts => ({
          date: new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
          amount: map.get(ts)
      }));
      
      const trendLifetime = Array.from(mapLifetime.entries())
         .map(([date, amount]) => ({ date, amount }))
         .sort((a,b) => {
             const [yA, mA] = a.date.split(" ");
             const [yB, mB] = b.date.split(" ");
             if (yA !== yB) return Number(yA) - Number(yB);
             return months.indexOf(mA) - months.indexOf(mB);
         });

      return {
         stats,
         trends: {
           '7d': toTrend(map7d, d7.order),
           '30d': toTrend(map30d, d30.order),
           '90d': toTrend(map90d, d90.order),
           'thisYear': Array.from(mapYear.entries()).map(([date, amount]) => ({ date, amount })),
           'lifetime': trendLifetime,
           ...(custom ? { custom: customOrder.map((key) => ({ date: customLabel(key), amount: mapCustom.get(key) })) } : {})
         }
      };
    };
    
    const boulderData = computeTrendAndStats(boulders, "boulderDate", "netWeight");
    const expenseData = computeTrendAndStats(expenses, "expenseDate", "amount");
    const salesTotalStats = computeTrendAndStats(sales, "saleDate", "netWeight", "materialWeight").stats;
    const salesRevenueData = computeTrendAndStats(sales, "saleDate", "totalAmount");

    const generateBreakdowns = (items, dateField, categoryField, valField1, valField2) => {
      const res = { '3d': new Map(), '7d': new Map(), '30d': new Map(), '90d': new Map(), 'thisYear': new Map(), 'lifetime': new Map(), 'custom': new Map() };
      
      for (const item of items) {
         let category = item[categoryField] || (categoryField === "expenseGroup" ? item.customType : undefined);
         if (category && typeof category === "object") category = category._id ? category.name : String(category);
         category = String(category || "Uncategorized").trim();
         if (category.toLowerCase() === "-") continue;
         
         const date = new Date(item[dateField] || item.createdAt);
         const val1 = toNumber(item[valField1]);
         const val2 = valField2 ? toNumber(item[valField2]) : 0;
         
         const add = (tf) => {
            const map = res[tf];
            const existing = map.get(category) || { size: category, name: category, quantity: 0, amount: 0 };
            existing.quantity += val1;     // usually netWeight for sales, but for expenses we use amount here (which we override later)
            if (valField2) {
               existing.amount += val2;    // if sale, val2 is totalAmount
            } else {
               existing.amount += val1;    // if expense, amount is val1
            }
            map.set(category, existing);
         };

         add('lifetime');
         if (date >= startOf3DaysAgo) add('3d');
         if (date >= startOf7DaysAgo) add('7d');
         if (date >= startOf30DaysAgo) add('30d');
         if (date >= startOf90DaysAgo) add('90d');
         if (date >= startOfYear) add('thisYear');
         if (inCustom(date)) add('custom');
      }

      const format = (tfMap, sortField) => Array.from(tfMap.values())
          .filter(s => s.quantity > 0 || Math.abs(s.amount) > 0)
          .sort((a,b) => b[sortField] - a[sortField]);

      return {
         '3d': format(res['3d'], valField2 ? 'quantity' : 'amount'),
         '7d': format(res['7d'], valField2 ? 'quantity' : 'amount'),
         '30d': format(res['30d'], valField2 ? 'quantity' : 'amount'),
         '90d': format(res['90d'], valField2 ? 'quantity' : 'amount'),
         'thisYear': format(res['thisYear'], valField2 ? 'quantity' : 'amount'),
         'lifetime': format(res['lifetime'], valField2 ? 'quantity' : 'amount'),
         ...(custom ? { custom: format(res['custom'], valField2 ? 'quantity' : 'amount') } : {})
      };
    };

    const expensesBreakdowns = generateBreakdowns(expenses, "expenseDate", "expenseGroup", "amount", null);
    
    // For sales, val1=netWeight (or materialWeight fallback internally, let's just use netWeight. Wait, computeTrend uses fallback. Let's build a custom map for sales to be perfect)
    
    const salesRes = { '3d': new Map(), '7d': new Map(), '30d': new Map(), '90d': new Map(), 'thisYear': new Map(), 'lifetime': new Map(), 'custom': new Map() };
    for (const sale of sales) {
      const material = String(sale.stoneSize || "Uncategorized").trim();
      if (!material || material === "-") continue;
      
      const quantity = toNumber(sale.netWeight, toNumber(sale.materialWeight));
      const amount = toNumber(sale.totalAmount);
      const date = new Date(sale.saleDate || sale.createdAt);

      const addSale = (tf) => {
         const map = salesRes[tf];
         const existing = map.get(material) || { size: material, quantity: 0, amount: 0 };
         existing.quantity += quantity;
         existing.amount += amount;
         map.set(material, existing);
      };

      addSale('lifetime');
      if (date >= startOf3DaysAgo) addSale('3d');
      if (date >= startOf7DaysAgo) addSale('7d');
      if (date >= startOf30DaysAgo) addSale('30d');
      if (date >= startOf90DaysAgo) addSale('90d');
      if (date >= startOfYear) addSale('thisYear');
      if (inCustom(date)) addSale('custom');
    }
    
    const formatSales = (tfMap) => Array.from(tfMap.values())
      .filter(s => s.quantity > 0 || s.amount > 0)
      .sort((a, b) => b.quantity - a.quantity);
      
    const salesBreakdowns = {
       '3d': formatSales(salesRes['3d']),
       '7d': formatSales(salesRes['7d']),
       '30d': formatSales(salesRes['30d']),
       '90d': formatSales(salesRes['90d']),
       'thisYear': formatSales(salesRes['thisYear']),
       'lifetime': formatSales(salesRes['lifetime']),
       ...(custom ? { custom: formatSales(salesRes['custom']) } : {})
    };

    // Outstanding Calculation
    const partyBalanceMap = new Map();
    parties.forEach(p => {
       partyBalanceMap.set(p._id.toString(), {
          id: p._id,
          name: p.name || "-",
          balance: getPartyOpeningImpact(p)
       });
    });

    const addImpact = (item, partyRefField, impact) => {
       const p = item[partyRefField]?._id || item[partyRefField];
       if (!p) return;
       const pIdStr = p.toString();
       if (partyBalanceMap.has(pIdStr)) {
          partyBalanceMap.get(pIdStr).balance += impact;
       }
    };

    for (const sale of sales) {
       const saleAmounts = getSaleAmounts(sale);
       addImpact(sale, "partyId", saleAmounts.totalAmount - saleAmounts.paidAmount);
    }
    for (const purchase of purchases) {
       addImpact(purchase, "party", -(toNumber(purchase.totalAmount) - toNumber(purchase.paidAmount)));
    }
    for (const receipt of receipts) {
       addImpact(receipt, "party", -toNumber(receipt.amount));
    }
    for (const payment of payments) {
       addImpact(payment, "party", toNumber(payment.amount));
    }
    for (const boulder of boulders) {
       addImpact(boulder, "partyId", -toNumber(boulder.amount));
    }

    let totalReceivables = 0;
    let totalPayables = 0;
    const allBalances = Array.from(partyBalanceMap.values());
    allBalances.forEach(b => {
       if (b.balance > 0) totalReceivables += b.balance;
       if (b.balance < 0) totalPayables += Math.abs(b.balance);
    });
    
    const topDebtors = allBalances.filter(b => b.balance > 0).sort((a,b) => b.balance - a.balance).slice(0, 5);
    const topCreditors = allBalances.filter(b => b.balance < 0).sort((a,b) => a.balance - b.balance).slice(0, 5).map(b => ({...b, balance: Math.abs(b.balance)}));

    return res.json({
      ...(custom ? { custom: { fromDate: toDayKey(custom.from), toDate: toDayKey(custom.to), groupBy: custom.groupBy } } : {}),
      boulders: {
        ...boulderData.stats,
        trends: boulderData.trends
      },
      expenses: {
        ...expenseData.stats,
        trends: expenseData.trends,
        breakdowns: expensesBreakdowns,
        breakdown: expensesBreakdowns['lifetime'] // fallback for backward compatibility
      },
      sales: {
        totals: salesTotalStats,
        revenue: {
           ...salesRevenueData.stats,
           trends: salesRevenueData.trends
        },
        breakdowns: salesBreakdowns,
        breakdown: salesBreakdowns['lifetime']
      },
      outstanding: {
         totalReceivables,
         totalPayables,
         topDebtors,
         topCreditors
      }
    });
  } catch (error) {
    console.error("Dashboard Analytics Error:", error);
    return res.status(500).json({
      message: "Failed to load dashboard analytics",
      error: error.message,
    });
  }
};

const toDayKey = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

// Date of the user's very first entry of any kind, or null when nothing has been entered yet
const getFirstEntryDate = async (req) => {
  const firstDate = async (Model, field) => {
    const entry = await Model.findOne(scopedFilter(req, { [field]: { $ne: null } })).sort({ [field]: 1 }).select(field).lean();
    return entry ? new Date(entry[field]).getTime() : NaN;
  };

  const dates = await Promise.all([
    firstDate(Boulder, "boulderDate"),
    firstDate(Sales, "saleDate"),
    firstDate(Expense, "expenseDate"),
    firstDate(Purchase, "purchaseDate"),
    firstDate(Receipt, "receiptDate"),
    firstDate(Payment, "paymentDate"),
  ]);
  const known = dates.filter(Number.isFinite);
  return known.length > 0 ? new Date(Math.min(...known)) : null;
};

// Totals for the dashboard cards over a date range (defaults to today), plus a trend for the charts.
// range=lifetime covers everything from the first entry until today.
const getDashboardSummary = async (req, res) => {
  try {
    const now = new Date();
    const lifetime = req.query.range === "lifetime";
    const requestedFrom = lifetime ? await getFirstEntryDate(req) : req.query.fromDate;
    const fromDate = toDateBoundary(requestedFrom) || toDateBoundary(now);
    const toDate = (!lifetime && toDateBoundary(req.query.toDate, true)) || toDateBoundary(now, true);

    if (fromDate > toDate) {
      return res.status(400).json({ message: "From date must be on or before to date" });
    }

    const rangeDays = Math.round((toDate - fromDate) / (24 * 60 * 60 * 1000));
    const groupBy = rangeDays > 62 ? "month" : "day";

    // A single day would be a one-bar chart, so the trend always covers at least a week.
    const trendFrom = new Date(fromDate);
    if (rangeDays < 7) {
      trendFrom.setTime(toDateBoundary(toDate).getTime());
      trendFrom.setDate(trendFrom.getDate() - 6);
    }

    const between = (field, start) => ({ [field]: { $gte: start, $lte: toDate } });

    const [boulders, sales, expenses, purchases, receipts, payments] = await Promise.all([
      Boulder.find(scopedFilter(req, between("boulderDate", trendFrom))).select("netWeight amount entryMode tripCount boulderDate").lean(),
      Sales.find(scopedFilter(req, between("saleDate", trendFrom))).select("netWeight totalAmount paidAmount saleDate stoneSize pricingMode cubicMeterQty").lean(),
      Expense.find(scopedFilter(req, between("expenseDate", trendFrom))).select("amount paidAmount expenseDate expenseGroup customType").populate("expenseGroup", "name").lean(),
      Purchase.find(scopedFilter(req, between("purchaseDate", fromDate))).select("totalAmount paidAmount").lean(),
      Receipt.find(scopedFilter(req, between("receiptDate", fromDate))).select("amount").lean(),
      Payment.find(scopedFilter(req, between("paymentDate", fromDate))).select("amount").lean(),
    ]);

    const bucketKey = (date) => (groupBy === "month" ? `${toDayKey(date).slice(0, 7)}-01` : toDayKey(date));
    const buckets = new Map();
    const cursor = new Date(trendFrom);
    if (groupBy === "month") cursor.setDate(1);
    while (cursor <= toDate) {
      const key = bucketKey(cursor);
      buckets.set(key, { date: key, boulder: 0, sales: 0, expenses: 0 });
      if (groupBy === "month") cursor.setMonth(cursor.getMonth() + 1);
      else cursor.setDate(cursor.getDate() + 1);
    }

    const addToTrend = (date, field, value) => {
      const bucket = buckets.get(bucketKey(date));
      if (bucket) bucket[field] += value;
    };

    const boulder = { netWeight: 0, trips: 0, amount: 0, count: 0 };
    for (const item of boulders) {
      const date = new Date(item.boulderDate);
      const netWeight = toNumber(item.netWeight);
      addToTrend(date, "boulder", netWeight);
      if (date < fromDate) continue;
      boulder.netWeight += netWeight;
      boulder.trips += item.entryMode === "bulk" ? toNumber(item.tripCount) : 1;
      boulder.amount += toNumber(item.amount);
      boulder.count += 1;
    }

    // cashAmount + creditAmount = amount. receivedAmount is the money taken with the sale (can exceed the bill).
    const salesTotals = { amount: 0, netWeight: 0, count: 0, cashAmount: 0, creditAmount: 0, receivedAmount: 0 };
    const materialMap = new Map();
    for (const item of sales) {
      const date = new Date(item.saleDate);
      const amount = toNumber(item.totalAmount);
      addToTrend(date, "sales", amount);
      if (date < fromDate) continue;
      const netWeight = toNumber(item.netWeight);
      salesTotals.amount += amount;
      salesTotals.netWeight += netWeight;
      salesTotals.count += 1;
      const saleAmounts = getSaleAmounts(item);
      salesTotals.cashAmount += saleAmounts.appliedAmount;
      salesTotals.creditAmount += saleAmounts.pendingAmount;
      salesTotals.receivedAmount += saleAmounts.paidAmount;

      const material = String(item.stoneSize || "other").trim().toLowerCase();
      const row = materialMap.get(material) || { material, count: 0, netWeight: 0, cubicMeterQty: 0, amount: 0 };
      row.count += 1;
      row.netWeight += netWeight;
      if (item.pricingMode === "per_cubic_meter") row.cubicMeterQty += toNumber(item.cubicMeterQty);
      row.amount += amount;
      materialMap.set(material, row);
    }

    const expenseTotals = { amount: 0, paidAmount: 0, count: 0 };
    const expenseTypeMap = new Map();
    for (const item of expenses) {
      const date = new Date(item.expenseDate);
      const amount = toNumber(item.amount);
      addToTrend(date, "expenses", amount);
      if (date < fromDate) continue;
      expenseTotals.amount += amount;
      // Same grouping as Analytics' "Expenses by Type"
      const typeName = String((item.expenseGroup?.name || item.customType) || "Uncategorized").trim() || "Uncategorized";
      const typeRow = expenseTypeMap.get(typeName) || { name: typeName, amount: 0, count: 0 };
      typeRow.amount += amount;
      typeRow.count += 1;
      expenseTypeMap.set(typeName, typeRow);
      // Older expenses have no paidAmount and were fully paid
      expenseTotals.paidAmount += item.paidAmount == null ? amount : toNumber(item.paidAmount);
      expenseTotals.count += 1;
    }

    const sumOf = (items, field) => items.reduce((total, item) => total + toNumber(item[field]), 0);

    // Money that actually moved, same rules as the day book's In / Out columns
    const moneyIn = { sales: salesTotals.receivedAmount, receipts: sumOf(receipts, "amount") };
    moneyIn.total = moneyIn.sales + moneyIn.receipts;
    const moneyOut = {
      expenses: expenseTotals.paidAmount,
      payments: sumOf(payments, "amount"),
      purchases: sumOf(purchases, "paidAmount"),
    };
    moneyOut.total = moneyOut.expenses + moneyOut.payments + moneyOut.purchases;

    return res.json({
      fromDate,
      toDate,
      lifetime,
      groupBy,
      boulder,
      sales: {
        ...salesTotals,
        byMaterial: Array.from(materialMap.values()).sort((a, b) => b.amount - a.amount),
      },
      expenses: {
        ...expenseTotals,
        byType: Array.from(expenseTypeMap.values()).sort((a, b) => b.amount - a.amount),
      },
      purchases: { amount: sumOf(purchases, "totalAmount"), paidAmount: moneyOut.purchases, count: purchases.length },
      receipts: { amount: moneyIn.receipts, count: receipts.length },
      payments: { amount: moneyOut.payments, count: payments.length },
      cashFlow: { moneyIn, moneyOut, net: moneyIn.total - moneyOut.total },
      trend: Array.from(buckets.values()),
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load dashboard summary",
      error: error.message,
    });
  }
};

// Everything one stock item's report needs, lifetime: the report itself groups by DG, vehicle and day for each period.
const buildItemReport = async (userId, item) => {
  const [usedEntries, purchases, vehicles, purchaseReturns, adjustments] = await Promise.all([
    MaterialUsed.find({ userId, materialType: item._id })
      .select("usedDate createdAt usedQty usedFor vehicle vehicleNo notes purchase")
      .sort({ usedDate: -1, createdAt: -1 })
      .lean(),
    Purchase.find({ userId, "items.product": item._id })
      .select("purchaseNumber purchaseDate createdAt party supplierInvoice items fillVehicle fillVehicleNo fillMeter")
      .populate("party", "name")
      .sort({ purchaseDate: -1, createdAt: -1 })
      .lean(),
    Vehicle.find({ userId }).select("vehicleNo category ownership").sort({ vehicleNo: 1 }).lean(),
    PurchaseReturn.find({ userId, "items.product": item._id })
      .select("voucherNumber voucherDate createdAt party items")
      .populate("party", "name")
      .lean(),
    StockAdjustment.find({ userId, stockItem: item._id })
      .select("voucherNumber voucherDate createdAt adjustmentType quantity reason")
      .lean(),
  ]);

  // Pump fills: where each one was bought and at what rate, shown on its issue
  const pumpFills = new Map(purchases.filter((purchase) => purchase.fillVehicle).map((purchase) => {
    const line = (purchase.items || []).find((row) => String(row.product) === String(item._id));
    return [String(purchase._id), {
      refNo: formatPurchaseNumber(purchase.purchaseNumber),
      partyName: purchase.party?.name || "",
      rate: toNumber(line?.unitPrice),
      meter: purchase.fillMeter ?? null,
    }];
  }));

  const usage = usedEntries.map((entry) => {
    const usedFor = usedForOf(entry);
    const pump = entry.purchase ? pumpFills.get(String(entry.purchase)) : null;
    return {
      // "pump": filled at a petrol pump straight into the vehicle; "stock": issued from the plant's stock
      source: entry.purchase ? "pump" : "stock",
      purchaseId: entry.purchase ? String(entry.purchase) : "",
      pump,
      _id: entry._id,
      date: entry.usedDate || entry.createdAt,
      createdAt: entry.createdAt,
      qty: toNumber(entry.usedQty),
      usedFor,
      vehicleId: usedFor === "vehicle" ? String(entry.vehicle || "") : "",
      vehicleNo: usedFor === "vehicle" ? entry.vehicleNo : "",
      notes: entry.notes || "",
    };
  });

  const inward = purchases.flatMap((purchase) => (purchase.items || [])
    .filter((line) => String(line.product) === String(item._id))
    .map((line) => ({
      _id: purchase._id,
      date: purchase.purchaseDate || purchase.createdAt,
      qty: toNumber(line.quantity),
      rate: toNumber(line.unitPrice),
      amount: toNumber(line.total),
      refNo: formatPurchaseNumber(purchase.purchaseNumber),
      partyName: purchase.party?.name || "",
      // A pump fill went straight into this vehicle and never into stock
      pumpFill: Boolean(purchase.fillVehicle),
      vehicleNo: purchase.fillVehicleNo || "",
      meter: purchase.fillMeter ?? null,
    })));

  // Average price paid per unit over every purchase; 0 when the item was never bought through Purchase
  const boughtQty = inward.reduce((sum, line) => sum + line.qty, 0);
  const boughtAmount = inward.reduce((sum, line) => sum + line.amount, 0);

  // Stock ledger: every movement of the item with the stock after it, like a party ledger.
  // A pump fill comes in and goes straight out, so it is one line that leaves the stock as it was.
  const pumpByPurchase = new Map(usedEntries.filter((entry) => entry.purchase).map((entry) => [String(entry.purchase), entry]));
  const purchaseLines = purchases.flatMap((purchase) => (purchase.items || [])
    .filter((line) => String(line.product) === String(item._id))
    .map((line) => ({ purchase, line })));
  const movements = [
    ...purchaseLines.map(({ purchase, line }) => {
      const qty = toNumber(line.quantity);
      const pump = purchase.fillVehicle ? pumpByPurchase.get(String(purchase._id)) : null;
      return {
        id: `purchase-${purchase._id}-${String(line.product)}`,
        kind: purchase.fillVehicle ? "pump" : "purchase",
        date: purchase.purchaseDate || purchase.createdAt,
        createdAt: purchase.createdAt,
        refNo: formatPurchaseNumber(purchase.purchaseNumber),
        particulars: purchase.fillVehicle ? purchase.fillVehicleNo || pump?.vehicleNo || "-" : purchase.party?.name || "-",
        detail: purchase.fillVehicle
          ? [purchase.party?.name, line.unitPrice ? `₹${toNumber(line.unitPrice)}/${line.unit || item.unit || ""}` : ""].filter(Boolean).join(" · ")
          : line.unitPrice ? `₹${toNumber(line.unitPrice)}/${line.unit || item.unit || ""}` : "",
        vehicleNo: purchase.fillVehicle ? purchase.fillVehicleNo || "" : "",
        inQty: qty,
        outQty: purchase.fillVehicle ? qty : 0,
      };
    }),
    ...usedEntries.filter((entry) => !entry.purchase).map((entry) => {
      const usedFor = usedForOf(entry);
      return {
        id: `used-${entry._id}`,
        kind: "used",
        usedFor,
        date: entry.usedDate || entry.createdAt,
        createdAt: entry.createdAt,
        refNo: "",
        particulars: usedFor === "vehicle" ? entry.vehicleNo || "-" : usedFor === "dg" ? "DG Set" : "Plant / Other",
        detail: entry.notes || "",
        vehicleNo: usedFor === "vehicle" ? entry.vehicleNo || "" : "",
        inQty: 0,
        outQty: toNumber(entry.usedQty),
      };
    }),
    ...purchaseReturns.flatMap((entry) => (entry.items || [])
      .filter((line) => String(line.product) === String(item._id))
      .map((line, index) => ({
        id: `return-${entry._id}-${index}`,
        kind: "purchaseReturn",
        date: entry.voucherDate || entry.createdAt,
        createdAt: entry.createdAt,
        refNo: entry.voucherNumber || "",
        particulars: entry.party?.name || "-",
        detail: "Returned to supplier",
        vehicleNo: "",
        inQty: 0,
        outQty: toNumber(line.quantity),
      }))),
    ...adjustments.map((entry) => ({
      id: `adjust-${entry._id}`,
      kind: entry.adjustmentType === "add" ? "adjustIn" : "adjustOut",
      date: entry.voucherDate || entry.createdAt,
      createdAt: entry.createdAt,
      refNo: entry.voucherNumber || "",
      particulars: entry.reason || "Stock adjustment",
      detail: "",
      vehicleNo: "",
      inQty: entry.adjustmentType === "add" ? toNumber(entry.quantity) : 0,
      outQty: entry.adjustmentType === "add" ? 0 : toNumber(entry.quantity),
    })),
  ].sort((a, b) => new Date(a.date) - new Date(b.date) || new Date(a.createdAt) - new Date(b.createdAt));

  // Stock before the first movement: opening stock and any direct edits of the item. Working it back from
  // today's stock makes the last balance always equal the stock shown everywhere else.
  const netMoved = movements.reduce((sum, row) => sum + row.inQty - row.outQty, 0);
  const openingStock = toNumber(item.currentStock) - netMoved;
  let running = openingStock;
  const stockLedger = movements.map((row) => {
    running += row.inQty - row.outQty;
    return { ...row, balance: Math.round(running * 1000) / 1000 };
  });

  return {
    openingStock: Math.round(openingStock * 1000) / 1000,
    stockLedger,
    item: {
      _id: item._id,
      name: item.name,
      unit: item.unit || (item.isDiesel ? "ltr" : ""),
      currentStock: toNumber(item.currentStock),
      isDiesel: Boolean(item.isDiesel),
    },
    avgRate: boughtQty > 0 ? boughtAmount / boughtQty : 0,
    usage,
    purchases: inward,
    vehicles: vehicles.map((vehicle) => ({
      _id: vehicle._id,
      vehicleNo: vehicle.vehicleNo,
      category: vehicle.category || "",
      ownership: vehicle.ownership || "party",
    })),
  };
};

const getDieselConsumptionReport = async (req, res) => {
  try {
    const diesel = await ensureDieselStock(req.userId);
    return res.json(await buildItemReport(req.userId, diesel));
  } catch (error) {
    return res.status(500).json({ message: "Failed to fetch diesel consumption report", error: error.message });
  }
};

// Diesel average: every diesel issue to a vehicle or the DG set, and every meter reading, lifetime.
// The page matches them per machine for the period picked (KM per litre, or litres per hour).
const getDieselAverageReport = async (req, res) => {
  try {
    const diesel = await ensureDieselStock(req.userId);
    const [issues, readings, vehicles, purchases] = await Promise.all([
      MaterialUsed.find({ userId: req.userId, materialType: diesel._id })
        .select("usedDate createdAt usedQty usedFor vehicle vehicleNo purchase")
        .lean(),
      MeterReading.find({ userId: req.userId })
        .select("machine vehicle vehicleNo meterUnit readingDate openingReading closingReading createdAt")
        .lean(),
      Vehicle.find({ userId: req.userId }).select("vehicleNo category ownership meterUnit").sort({ vehicleNo: 1 }).lean(),
      Purchase.find({ userId: req.userId, "items.product": diesel._id }).select("items").lean(),
    ]);

    // Average price paid per litre, to put a cost on what each machine burns
    let boughtQty = 0;
    let boughtAmount = 0;
    purchases.forEach((purchase) => (purchase.items || [])
      .filter((line) => String(line.product) === String(diesel._id))
      .forEach((line) => {
        boughtQty += toNumber(line.quantity);
        boughtAmount += toNumber(line.total);
      }));

    return res.json({
      unit: diesel.unit || "ltr",
      avgRate: boughtQty > 0 ? boughtAmount / boughtQty : 0,
      vehicles: vehicles.map((vehicle) => ({
        _id: vehicle._id,
        vehicleNo: vehicle.vehicleNo,
        category: vehicle.category || "",
        ownership: vehicle.ownership || "party",
        meterUnit: vehicle.meterUnit || "",
      })),
      issues: issues
        .map((entry) => ({ ...entry, usedFor: usedForOf(entry) }))
        .filter((entry) => entry.usedFor === "vehicle" || entry.usedFor === "dg")
        .map((entry) => ({
          _id: entry._id,
          date: entry.usedDate || entry.createdAt,
          createdAt: entry.createdAt,
          qty: toNumber(entry.usedQty),
          machine: entry.usedFor,
          vehicleId: entry.usedFor === "vehicle" ? String(entry.vehicle || "") : "",
          vehicleNo: entry.usedFor === "vehicle" ? entry.vehicleNo || "" : "",
          source: entry.purchase ? "pump" : "stock",
        })),
      readings: readings.map((reading) => ({
        _id: reading._id,
        date: reading.readingDate,
        createdAt: reading.createdAt,
        machine: reading.machine,
        vehicleId: reading.machine === "vehicle" ? String(reading.vehicle || "") : "",
        vehicleNo: reading.vehicleNo || "",
        unit: reading.meterUnit,
        opening: toNumber(reading.openingReading),
        closing: reading.closingReading === null || reading.closingReading === undefined ? null : toNumber(reading.closingReading),
      })),
    });
  } catch (error) {
    return res.status(500).json({ message: "Failed to load the diesel average report", error: error.message });
  }
};

// Same report for any stock item
const getItemConsumptionReport = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid stock item id" });
  }

  try {
    const item = await Stock.findOne({ _id: id, userId: req.userId }).lean();
    if (!item) return res.status(404).json({ message: "Stock item not found" });
    return res.json(await buildItemReport(req.userId, item));
  } catch (error) {
    return res.status(500).json({ message: "Failed to fetch the item report", error: error.message });
  }
};

// Inventory list: every stock item with its stock, and how much was used and bought.
// Lifetime totals plus day-wise totals for the last 32 days (India time), so the page can show today, 7 and 30 days.
const INVENTORY_TIMEZONE = "Asia/Kolkata";
const getInventorySummary = async (req, res) => {
  try {
    await ensureDieselStock(req.userId).catch(() => {});
    const userId = new mongoose.Types.ObjectId(String(req.userId));
    const since = new Date(Date.now() - 32 * 24 * 60 * 60 * 1000);
    const dayOf = (field) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: INVENTORY_TIMEZONE } });

    const [items, usedTotals, usedDays, boughtTotals, boughtDays] = await Promise.all([
      Stock.find({ userId }).select("name unit currentStock isDiesel").sort({ name: 1 }).lean(),
      MaterialUsed.aggregate([
        { $match: { userId } },
        {
          $group: {
            _id: "$materialType",
            qty: { $sum: "$usedQty" },
            entries: { $sum: 1 },
            lastDate: { $max: { $ifNull: ["$usedDate", "$createdAt"] } },
          },
        },
      ]),
      MaterialUsed.aggregate([
        { $match: { userId, usedDate: { $gte: since } } },
        { $group: { _id: { item: "$materialType", day: dayOf("$usedDate") }, qty: { $sum: "$usedQty" } } },
      ]),
      Purchase.aggregate([
        { $match: { userId } },
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.product",
            qty: { $sum: "$items.quantity" },
            amount: { $sum: "$items.total" },
            lastDate: { $max: { $ifNull: ["$purchaseDate", "$createdAt"] } },
          },
        },
      ]),
      Purchase.aggregate([
        { $match: { userId, purchaseDate: { $gte: since } } },
        { $unwind: "$items" },
        { $group: { _id: { item: "$items.product", day: dayOf("$purchaseDate") }, qty: { $sum: "$items.quantity" } } },
      ]),
    ]);

    const byItem = (rows) => new Map(rows.map((row) => [String(row._id), row]));
    const daysByItem = (rows) => rows.reduce((map, row) => {
      const key = String(row._id.item);
      map.set(key, { ...(map.get(key) || {}), [row._id.day]: toNumber(row.qty) });
      return map;
    }, new Map());
    const used = byItem(usedTotals);
    const bought = byItem(boughtTotals);
    const usedByDay = daysByItem(usedDays);
    const boughtByDay = daysByItem(boughtDays);

    return res.json({
      items: items.map((item) => {
        const key = String(item._id);
        const usedRow = used.get(key);
        const boughtRow = bought.get(key);
        return {
          _id: item._id,
          name: item.name,
          unit: item.unit || "",
          isDiesel: Boolean(item.isDiesel),
          currentStock: toNumber(item.currentStock),
          usedQty: toNumber(usedRow?.qty),
          usedEntries: usedRow?.entries || 0,
          lastUsed: usedRow?.lastDate || null,
          boughtQty: toNumber(boughtRow?.qty),
          boughtAmount: toNumber(boughtRow?.amount),
          lastBought: boughtRow?.lastDate || null,
          usedByDay: usedByDay.get(key) || {},
          boughtByDay: boughtByDay.get(key) || {},
        };
      }),
    });
  } catch (error) {
    return res.status(500).json({ message: "Failed to fetch inventory", error: error.message });
  }
};

const getPaymentReport = async (req, res) => {
  const { userId } = req;
  const { fromDate: fromDateStr, toDate: toDateStr, partyId } = req.query;

  const fromDate = toDateBoundary(fromDateStr, false);
  const toDate = toDateBoundary(toDateStr, true);

  try {
    const filter = { userId };
    if (partyId && mongoose.Types.ObjectId.isValid(partyId)) {
      filter.party = partyId;
    }

    const payments = await Payment.find(filter)
      .populate("party", "name")
      .sort({ paymentDate: -1, createdAt: -1 });

    const filtered = payments.filter((p) => withinRange(p.paymentDate || p.createdAt, fromDate, toDate));

    const rows = filtered.map((p) => ({
      _id: p._id,
      date: p.paymentDate || p.createdAt,
      paymentNumber: formatPaymentNumber(p.paymentNumber),
      partyName: p.party?.name || "-",
      amount: toNumber(p.amount),
      method: p.method || "-",
      notes: p.notes || "-",
    }));

    return res.json(rows);
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch payment report",
      error: error.message,
    });
  }
};

const getProfitLossReport = async (req, res) => {
  const fromDate = toDateBoundary(req.query.fromDate, false);
  const toDate = toDateBoundary(req.query.toDate, true);

  const dateQuery = (field) => {
    if (!fromDate && !toDate) return {};
    const range = {};
    if (fromDate) range.$gte = fromDate;
    if (toDate) range.$lte = toDate;
    return { [field]: range };
  };

  try {
    const [sales, expenses, purchases, transports, blastedBoulders] = await Promise.all([
      Sales.find(scopedFilter(req, dateQuery("saleDate")))
        .select("stoneSize netWeight totalAmount transportMode transportCharge saleDate createdAt")
        .lean(),
      Expense.find(scopedFilter(req, dateQuery("expenseDate")))
        .populate("expenseGroup", "name")
        .populate("items.expenseGroup", "name")
        .populate("party", "name")
        .sort({ expenseDate: -1, createdAt: -1 })
        .lean(),
      Purchase.find(scopedFilter(req, dateQuery("purchaseDate")))
        .populate("party", "name")
        .sort({ purchaseDate: -1, createdAt: -1 })
        .lean(),
      Transport.find(scopedFilter(req, dateQuery("entryDate")))
        .populate("partyId", "name")
        .sort({ entryDate: -1, createdAt: -1 })
        .lean(),
      Boulder.find(scopedFilter(req, { ...dateQuery("boulderDate"), blastingPartyId: { $ne: null }, blastingAmount: { $gt: 0 } }))
        .populate("blastingPartyId", "name")
        .select("boulderNumber boulderDate createdAt vehicleNo netWeight blastingPartyId blastingRatePerTon blastingAmount")
        .lean(),
    ]);

    // Sales grouped by material. Transport billed to parties gets its own line.
    const materialMap = new Map();
    const transportIncome = { name: "TRANSPORT", count: 0, quantity: 0, amount: 0 };
    let totalSales = 0;
    let totalSalesQty = 0;
    for (const sale of sales) {
      const material = String(sale.stoneSize || "other").toUpperCase();
      const amount = toNumber(sale.totalAmount);
      const transportCharge = sale.transportMode && sale.transportMode !== "party"
        ? Math.min(amount, Math.max(0, toNumber(sale.transportCharge)))
        : 0;
      const quantity = toNumber(sale.netWeight);
      totalSales += amount;
      totalSalesQty += quantity;
      const row = materialMap.get(material) || { name: material, count: 0, quantity: 0, amount: 0 };
      row.count += 1;
      row.quantity += quantity;
      row.amount += amount - transportCharge;
      materialMap.set(material, row);

      if (transportCharge > 0) {
        transportIncome.count += 1;
        transportIncome.amount += transportCharge;
      }
    }

    // My vehicle given to another party without a sale is income too
    for (const entry of transports) {
      if (entry.direction !== "receivable" || isBilledInSale(entry)) continue;
      transportIncome.count += 1;
      transportIncome.amount += toNumber(entry.amount);
      totalSales += toNumber(entry.amount);
    }
    if (transportIncome.amount > 0) materialMap.set(transportIncome.name, transportIncome);

    // Expenses (plus purchases, which the Expenses page also counts) as flat rows
    const expenseRows = expenses.map((expense) => {
      const items = Array.isArray(expense.items) ? expense.items : [];
      const itemNames = items
        .map((item) => (item.expenseGroup?.name || item.customType) || item.expenseGroupName)
        .filter(Boolean);
      return {
        _id: expense._id,
        kind: "expense",
        date: expense.expenseDate || expense.createdAt,
        number: expense.expenseNumber || "-",
        category: (expense.expenseGroup?.name || expense.customType) || itemNames[0] || "Uncategorized",
        // Goods expenses can hold several groups; split them for the category breakdown
        splits: items.length > 0
          ? items.map((item) => ({
            category: (item.expenseGroup?.name || item.customType) || item.expenseGroupName || "Uncategorized",
            amount: toNumber(item.total),
          }))
          : null,
        detail: itemNames.length > 1 ? itemNames.join(", ") : "",
        partyName: expense.party?.name || "",
        amount: toNumber(expense.amount),
        method: expense.method || "",
        notes: expense.notes || "",
      };
    });

    const purchaseRows = purchases.map((purchase) => ({
      _id: purchase._id,
      kind: "purchase",
      date: purchase.purchaseDate || purchase.createdAt,
      number: formatPurchaseNumber(purchase.purchaseNumber),
      category: "Purchases",
      splits: null,
      detail: (purchase.items || []).map((item) => item.productName).filter(Boolean).join(", "),
      partyName: purchase.party?.name || "",
      amount: toNumber(purchase.totalAmount),
      method: String(purchase.type || "").includes("cash") ? "cash" : "credit",
      notes: purchase.notes || "",
    }));

    // What hired vehicles cost
    const transportRows = transports
      .filter((entry) => entry.direction === "payable")
      .map((entry) => ({
        _id: entry._id,
        kind: "transport",
        date: entry.entryDate || entry.createdAt,
        number: entry.entryNumber || "-",
        category: "Transport Hire",
        splits: null,
        detail: buildTransportSummary(entry),
        partyName: entry.partyId?.name || "",
        amount: toNumber(entry.amount),
        method: "credit",
        notes: entry.notes || "",
      }));

    // What outside blasting of boulder cost
    const blastingRows = blastedBoulders.map((boulder) => ({
      _id: boulder._id,
      kind: "blasting",
      date: boulder.boulderDate || boulder.createdAt,
      number: boulder.boulderNumber || "-",
      category: "Blasting",
      splits: null,
      detail: [boulder.vehicleNo ? `Vehicle ${boulder.vehicleNo}` : "", describeBlasting(boulder)].filter(Boolean).join(" | "),
      partyName: boulder.blastingPartyId?.name || "",
      amount: toNumber(boulder.blastingAmount),
      method: "credit",
      notes: "",
    }));

    const expenseEntries = [...expenseRows, ...purchaseRows, ...transportRows, ...blastingRows]
      .sort((a, b) => new Date(b.date) - new Date(a.date));

    return res.json({
      fromDate,
      toDate,
      sales: {
        total: totalSales,
        count: sales.length,
        quantity: totalSalesQty,
        byMaterial: Array.from(materialMap.values()).sort((a, b) => b.amount - a.amount),
      },
      expenses: expenseEntries,
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch profit and loss report",
      error: error.message,
    });
  }
};

module.exports = {
  getProfitLossReport,
  getDayBook,
  getOutstanding,
  getPartyLedger,
  getPartyStatement,
  getPartyLedgerEntryDetail,
  getStockLedger,
  getDashboardAnalytics,
  getDashboardSummary,
  getDieselConsumptionReport,
  getDieselAverageReport,
  getItemConsumptionReport,
  getInventorySummary,
  getPaymentReport,
};
