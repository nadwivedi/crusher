import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, FileDown, IndianRupee, Inbox, Scale } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import { useAuth } from '../context/AuthContext';
import StatCard from '../components/StatCard';
import { TOPIC_IMAGES } from '../utils/topicImages';
import Segmented from '../components/Segmented';
import PartyStatementPopup from '../components/PartyStatementPopup';
import BulkRatePopup from '../components/BulkRatePopup';
import { isStaff } from '../utils/staffAccess';
import { formatRangeLabel } from '../components/CustomRangePopup';
import { downloadExcel, getExportFileName } from '../utils/excelExport';
import { createStatementPdf } from '../utils/partyStatementPdf';

const toInputDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const formatDate = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
};

const formatDateTime = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';

  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const formatCurrency = (value) => `₹${Number(value || 0).toLocaleString('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})}`;

const formatQuantity = (value) => Number(value || 0).toLocaleString('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
});

const isPerCubicMeter = (value) => ['per_cubic_meter', 'per cubic meter'].includes(String(value || '').trim().toLowerCase());

const formatWeightWithTon = (value) => {
  const quantity = Number(value || 0);
  if (!Number.isFinite(quantity) || quantity <= 0) return '-';
  return `${formatQuantity(quantity)} kg (${formatQuantity(quantity / 1000)} ton)`;
};

const formatLedgerQuantity = (row) => {
  // Transport is counted in km, tons, days...; the server sends it ready to show
  if (row?.type === 'transport') return row.quantityLabel || '-';

  const quantity = Number(row?.quantity || 0);
  if (!Number.isFinite(quantity) || quantity <= 0) return '-';

  if (row?.type === 'sale' || row?.type === 'saleReturn') {
    return isPerCubicMeter(row?.pricingMode) ? `${formatQuantity(quantity)} cft` : formatWeightWithTon(quantity);
  }

  // A blasting row is charged on the same boulder load, so it shows the same weight
  if (row?.type === 'boulder' || row?.type === 'blasting') {
    if (row?.entryMode === 'bulk' && Number(row?.tripCount || 0) > 0) {
      return `${formatQuantity(row.tripCount)} trips x ${formatQuantity(Number(row.averageWeight || 0) / 1000)} ton = ${formatQuantity(quantity / 1000)} ton`;
    }
    return formatWeightWithTon(quantity);
  }

  return formatQuantity(quantity);
};

const isCftSale = (row) => row?.type === 'sale' && isPerCubicMeter(row?.pricingMode);

// A GST sale's total already holds the GST, so the ledger shows the taxable value and the GST apart
const isGstSale = (row) => row?.type === 'sale' && Boolean(row?.isGst) && Number(row?.gstAmount || 0) > 0;
// A sale with royalty: the royalty is inside the total (and inside the taxable value of a GST sale)
const isRoyaltySale = (row) => row?.type === 'sale' && Boolean(row?.isRoyalty) && Number(row?.royaltyAmount || 0) > 0;

const formatGstRate = (value) => `${formatQuantity(value)}%`;

// "@ ₹550/cft" or "@ ₹480/ton"
const formatSaleRate = (row, currency = formatCurrency) => {
  if (row?.type !== 'sale' || !(Number(row?.rate || 0) > 0)) return '';
  return `@ ${currency(row.rate)}/${isCftSale(row) ? 'cft' : 'ton'}`;
};

const formatSaleSummaryQuantity = (summary) => {
  const parts = [];

  if (Number(summary?.saleQtyKg || 0) > 0) {
    parts.push(formatWeightWithTon(summary.saleQtyKg));
  }

  if (Number(summary?.saleQtyM3 || 0) > 0) {
    parts.push(`${formatQuantity(summary.saleQtyM3)} cft`);
  }

  return parts.length > 0 ? parts.join(' / ') : '-';
};

const formatLabel = (value) => {
  const normalized = String(value || '').trim();
  if (!normalized) return '-';
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
};

const TYPE_BADGES = {
  sale: { label: 'Sale', className: 'badge-orange' },
  purchase: { label: 'Purchase', className: 'badge-green' },
  receipt: { label: 'Receipt', className: 'badge-blue' },
  payment: { label: 'Payment', className: 'badge-gray' },
  expense: { label: 'Expense', className: 'badge-red' },
  transport: { label: 'Transport', className: 'badge-orange' },
  boulder: { label: 'Boulder', className: 'badge-green' },
  blasting: { label: 'Blasting', className: 'badge-red' },
  purchaseReturn: { label: 'Purchase Return', className: 'badge-red' },
  saleReturn: { label: 'Sale Return', className: 'badge-red' }
};

const getTypeMeta = (type) => TYPE_BADGES[type] || { label: formatLabel(type), className: 'badge-gray' };

const getBalanceHint = (value) => {
  if (Number(value || 0) > 0) return 'Receivable';
  if (Number(value || 0) < 0) return 'Payable';
  return 'Settled';
};

// "₹12,000 Dr" (they owe me) / "₹8,000 Cr" (I owe them)
const formatBalance = (value) => {
  const amount = Number(value || 0);
  if (amount === 0) return formatCurrency(0);
  return `${formatCurrency(Math.abs(amount))} ${amount > 0 ? 'Dr' : 'Cr'}`;
};

// A statement shows each entry as Debit (adds to what they owe you) and Credit (takes from it).
// A sale is debited in full and its payment credited, a purchase or expense the other way round,
// so a cash sale shows both sides instead of vanishing; debit - credit is always the entry's impact.
const statementSides = (row) => {
  const amount = Number(row.amount || 0);
  const paid = Number(row.paidAmount || 0);
  if (row.type === 'sale') return { debit: amount, credit: paid };
  if (row.type === 'purchase' || row.type === 'expense') return { debit: paid, credit: amount };
  const impact = Number(row.impact || 0);
  return impact >= 0 ? { debit: impact, credit: 0 } : { debit: 0, credit: -impact };
};

// "12,000.00 Dr" without the rupee sign, which the PDF font cannot print
const formatStatementBalance = (value) => {
  const amount = Number(value || 0);
  const text = Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return amount === 0 ? text : `${text} ${amount > 0 ? 'Dr' : 'Cr'}`;
};

const describeBalance = (value) => {
  const amount = Number(value || 0);
  const text = `Rs ${Math.abs(amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (amount > 0) return `${text} Receivable`;
  if (amount < 0) return `${text} Payable`;
  return `${text} (Settled)`;
};

const formatPlainAmount = (value) => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Rs 200 or Rs 1,150.50: no paise when there are none
const formatRs = (value) => `Rs ${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const formatTons = (kg) => `${(Number(kg || 0) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ton`;

const SALE_TONES = { 'Cash Sale': 'green', 'Credit Sale': 'amber', 'Partial Sale': 'blue' };

// The vehicle of a statement entry; the statement shows it in its own column with the dispatch location
const statementVehicle = (row) => {
  const vehicleNo = String(row?.vehicleNo || '').trim();
  return vehicleNo && vehicleNo !== '-' ? vehicleNo : '';
};

// The particulars of a statement entry, line by line, for the PDF (the vehicle and location have their own column):
//   Credit Sale  20MM  [GST 5%] [Royalty]
//   120 cft @ Rs 200/cft                                         (bold)
//   Paid Rs 10,000 · Due Rs 14,750                               (small; cash and partial sales only)
//   Taxable Rs 22,857 + GST 5% Rs 1,143 · Royalty Rs 800 (No 12)  (small; GST or royalty sales only)
// A credit sale's bill is its Debit, so it is not repeated. Each line is { size: 'main' | 'small', parts: [{ text, tone, bold, tag }] }.
const statementParticulars = (row) => {
  const type = getEntryTypeLabel(row);
  if (row?.type !== 'sale') {
    const detail = [
      getLedgerMaterialType(row),
      formatLedgerQuantity(row),
      statementVehicle(row) ? '' : getLedgerVehicleNumber(row),
      row?.type === 'receipt' || row?.type === 'payment' ? row.itemSummary : ''
    ].filter((part) => part && part !== '-' && part !== type).join('  ·  ');
    return [
      { size: 'main', parts: [{ text: type, bold: true }] },
      ...(detail ? [{ size: 'small', parts: [{ text: detail, tone: 'muted' }] }] : [])
    ];
  }

  const lines = [];
  lines.push({
    size: 'main',
    parts: [
      { text: type, tone: SALE_TONES[type] || 'ink', bold: true },
      { text: getLedgerMaterialType(row), bold: true },
      ...(isGstSale(row) ? [{ text: `GST ${formatGstRate(row.gstRate)}`, tone: 'blue', bold: true, tag: true }] : []),
      ...(isRoyaltySale(row) ? [{ text: 'Royalty', tone: 'violet', bold: true, tag: true }] : [])
    ]
  });

  const quantity = Number(row.quantity || 0);
  const unit = isCftSale(row) ? 'cft' : 'ton';
  // A sale billed by cft shows only its cft, never the weight in tons
  const qtyText = isCftSale(row)
    ? `${formatQuantity(quantity)} cft`
    : quantity > 0 ? formatTons(quantity) : '';
  const rateText = Number(row.rate || 0) > 0 ? `@ ${formatRs(row.rate)}/${unit}` : '';
  lines.push({ size: 'main', parts: [{ text: [qtyText, rateText].filter(Boolean).join(' ') || '-', bold: true }] });

  const amount = Number(row.amount || 0);
  const paid = Number(row.paidAmount || 0);
  if (paid > 0) {
    const due = amount - paid;
    const text = [`Bill ${formatRs(amount)}`, `Paid ${formatRs(paid)}`, due > 0.005 ? `Due ${formatRs(due)}` : ''].filter(Boolean).join('  ·  ');
    lines.push({ size: 'small', parts: [{ text, tone: 'muted' }] });
  }

  const charges = [];
  if (isGstSale(row)) {
    const transport = Number(row.transportCharge || 0) > 0 ? ` + Transport ${formatRs(row.transportCharge)}` : '';
    charges.push(`Taxable ${formatRs(row.taxableAmount)} + GST ${formatGstRate(row.gstRate)} ${formatRs(row.gstAmount)}${transport}`);
  }
  if (isRoyaltySale(row)) {
    charges.push(`Royalty ${formatRs(row.royaltyAmount)}${row.royaltyNo ? ` (No ${row.royaltyNo})` : ''}`);
  }
  if (charges.length > 0) lines.push({ size: 'small', parts: [{ text: charges.join('  ·  '), tone: isGstSale(row) ? 'blue' : 'violet' }] });
  return lines;
};

// The same particulars on one line, for Excel: "Credit Sale · 20MM · GST 5% · 120 cft @ Rs 200/cft · Taxable ..."
const describeStatementEntry = (row) => statementParticulars(row)
  .flatMap((line) => line.parts.map((part) => part.text))
  .filter((text) => text && text !== '-')
  .join(' · ');

// The material a party bought in a statement period: one row a material (20MM, 40MM ...) with the trips,
// the tons of sales billed by weight, the cft of sales billed by volume and the amount. A sale return
// takes its quantity and amount back off the same material. Sorted by size: 10MM, 20MM, 40MM, then by name.
const buildMaterialAnalytics = (entries) => {
  const byMaterial = new Map();
  entries.forEach((row) => {
    if (row?.type !== 'sale' && row?.type !== 'saleReturn') return;
    const material = String(row.materialType || '').trim() || 'Material';
    const key = material.toUpperCase();
    if (!byMaterial.has(key)) byMaterial.set(key, { material, trips: 0, tons: 0, cft: 0, amount: 0 });
    const item = byMaterial.get(key);
    const sign = row.type === 'saleReturn' ? -1 : 1;
    const quantity = Number(row.quantity || 0);
    // Sale quantities come in kg when billed by ton, in cft when billed by volume
    if (isPerCubicMeter(row.pricingMode)) item.cft += sign * quantity;
    else item.tons += (sign * quantity) / 1000;
    item.amount += sign * Number(row.amount || 0);
    if (row.type === 'sale') item.trips += 1;
  });
  const sizeOf = (name) => {
    const match = /^(\d+(?:\.\d+)?)\s*MM\b/i.exec(name);
    return match ? Number(match[1]) : Infinity;
  };
  return [...byMaterial.values()]
    .filter((item) => item.trips > 0 || Math.abs(item.amount) > 0.005)
    .map((item) => ({ ...item, tons: Math.round(item.tons * 1000) / 1000, cft: Math.round(item.cft * 100) / 100 }))
    .sort((a, b) => sizeOf(a.material) - sizeOf(b.material) || a.material.localeCompare(b.material));
};

// "20MM: 110 ton · 12 trips · Rs 55,000", for the Excel title lines
const describeMaterialAnalytics = (item) => [
  `${item.material}:`,
  [
    item.tons ? `${item.tons.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ton` : '',
    item.cft ? `${item.cft.toLocaleString('en-IN', { maximumFractionDigits: 2 })} cft` : '',
    `${item.trips} trip${item.trips === 1 ? '' : 's'}`,
    formatRs(item.amount)
  ].filter(Boolean).join(' · ')
].join(' ');

// The lifetime statement asks the server for everything from a day before any entry
const LIFETIME_FROM = '2000-01-01';

const PERIODS = [
  { key: '', label: 'All Time', shortLabel: 'All' },
  { key: 'last7Days', label: '7 Days' },
  { key: 'last30Days', label: '30 Days' },
  { key: 'last1Year', label: '1 Year' }
];

const TH = 'tbl-head px-3 py-2 first:pl-5 last:pr-5';
const TD = 'tbl-cell px-3 py-2.5 first:pl-5 last:pr-5';

const getLedgerMaterialType = (row) => {
  const materialType = String(row?.materialType || '').trim();
  if (materialType) return materialType;
  if (row?.type === 'sale') return 'Material';
  if (row?.type === 'boulder') return 'Boulder';
  return '-';
};

const getLedgerVehicleNumber = (row) => {
  const vehicleNo = String(row?.vehicleNo || row?.method || '').trim();
  return vehicleNo || '-';
};

// Entries that carry their own total / paid / balance
const hasPaidAmount = (row) => ['sale', 'purchase', 'expense'].includes(row?.type);

const getEntryTypeLabel = (row) => String(row?.displayType || row?.type || '-');

const isLedgerDetailSupported = (row) => Boolean(row?.refId && row?.type);

function VoucherDetailModal({ detail, loading, error, onClose }) {
  if (!detail && !loading && !error) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div
        className="max-h-[92vh] w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 bg-gradient-to-r from-[#1f2a3c] via-[#27374f] to-[#314866] px-5 py-4 text-white">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-cyan-100">Voucher Detail</p>
            <h2 className="mt-1 text-xl font-bold">{detail?.title || 'Loading details'}</h2>
            {detail ? (
              <p className="mt-1 text-sm text-cyan-50">
                {detail.refNumber || '-'} | {detail.partyName || '-'}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white transition hover:bg-white/20"
            aria-label="Close voucher detail"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="max-h-[calc(92vh-88px)] overflow-y-auto p-5">
          {loading ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 px-5 py-12 text-center text-sm text-slate-500">
              Loading voucher details...
            </div>
          ) : null}

          {!loading && error ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          ) : null}

          {!loading && !error && detail ? (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Amount</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">{formatCurrency(detail.amount)}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Date</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">{formatDate(detail.date)}</p>
                  <p className="mt-1 text-xs font-medium text-slate-500">{detail.refNumber || '-'}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Qty</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">{formatLedgerQuantity(detail)}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Method</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900">{detail.method || '-'}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(detail.fields || []).map((field) => (
                  <div key={`${field.label}-${field.value || 'empty'}`} className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{field.label}</p>
                    <p className="mt-1 text-sm font-medium text-slate-800">
                      {field.label.toLowerCase().includes('date') ? formatDate(field.value) : (field.value || '-')}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Account</p>
                  <p className="mt-1 text-sm font-medium text-slate-800">{detail.accountName || '-'}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Opened</p>
                  <p className="mt-1 text-sm font-medium text-slate-800">{formatDateTime(detail.date)}</p>
                </div>
              </div>

              {detail.linkedReference ? (
                <div className="rounded-2xl border border-cyan-200 bg-cyan-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-cyan-700">Linked Reference</p>
                  <p className="mt-1 text-sm font-semibold text-cyan-900">{detail.linkedReference}</p>
                </div>
              ) : null}

              {detail.notes ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Notes</p>
                  <p className="mt-1 text-sm text-slate-700">{detail.notes}</p>
                </div>
              ) : null}

              {(detail.items || []).length > 0 ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <h3 className="text-sm font-semibold text-slate-900">Items</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead className="bg-white text-slate-600">
                        <tr>
                          <th className="border-b border-slate-200 px-4 py-3 text-left font-semibold">Product</th>
                          <th className="border-b border-slate-200 px-4 py-3 text-center font-semibold">Qty</th>
                          <th className="border-b border-slate-200 px-4 py-3 text-center font-semibold">Rate</th>
                          <th className="border-b border-slate-200 px-4 py-3 text-center font-semibold">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.items.map((item) => (
                          <tr key={item.id} className="bg-white">
                            <td className="border-b border-slate-100 px-4 py-3">
                              <p className="font-medium text-slate-800">{item.productName}</p>
                              {item.unit ? <p className="text-xs text-slate-500">{item.unit}</p> : null}
                            </td>
                            <td className="border-b border-slate-100 px-4 py-3 text-center font-medium text-slate-800">{formatQuantity(item.quantity)}</td>
                            <td className="border-b border-slate-100 px-4 py-3 text-center font-medium text-slate-800">{formatCurrency(item.unitPrice)}</td>
                            <td className="border-b border-slate-100 px-4 py-3 text-center font-semibold text-slate-900">{formatCurrency(item.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const resolveDateRange = (filterType, fromDate, toDate, monthKey) => {
  const now = new Date();

  if (filterType === 'last7Days') {
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 6);
    return {
      fromDate: toInputDate(startDate),
      toDate: toInputDate(now)
    };
  }

  if (filterType === 'last30Days') {
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 29);
    return {
      fromDate: toInputDate(startDate),
      toDate: toInputDate(now)
    };
  }

  if (filterType === 'last1Year') {
    const startDate = new Date(now);
    startDate.setFullYear(startDate.getFullYear() - 1);
    return {
      fromDate: toInputDate(startDate),
      toDate: toInputDate(now)
    };
  }

  if (filterType === 'monthwise' && monthKey) {
    const [year, month] = monthKey.split('-').map(Number);
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0);

    return {
      fromDate: toInputDate(startDate),
      toDate: toInputDate(endDate)
    };
  }

  return {
    fromDate: fromDate || '',
    toDate: toDate || ''
  };
};

export default function PartyDetail() {
  const { id } = useParams();
  const [party, setParty] = useState(null);
  const [ledger, setLedger] = useState([]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [period, setPeriod] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [voucherDetail, setVoucherDetail] = useState(null);
  const [voucherLoading, setVoucherLoading] = useState(false);
  const [voucherError, setVoucherError] = useState('');

  const [showStatement, setShowStatement] = useState(false);
  const [showBulkRate, setShowBulkRate] = useState(false);
  const [exportingStatement, setExportingStatement] = useState(false);
  const { user } = useAuth();

  const navigate = useNavigate();

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      const popup = document.querySelector('.fixed.inset-0.z-50');
      if (popup) return;
      e.preventDefault();
      e.stopPropagation();
      navigate('/reports/party-ledger');
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [navigate]);

  const loadPartyDetails = async (showLoader = true, overrides = {}) => {
    try {
      if (showLoader) {
        setLoading(true);
      }

      const queryFromDate = overrides.fromDate !== undefined ? overrides.fromDate : fromDate;
      const queryToDate = overrides.toDate !== undefined ? overrides.toDate : toDate;

      const [partyResponse, ledgerResponse] = await Promise.all([
        apiClient.get('/parties'),
        apiClient.get('/reports/party-ledger', {
          params: {
            partyId: id,
            fromDate: queryFromDate || undefined,
            toDate: queryToDate || undefined
          }
        })
      ]);

      const matchedParty = (Array.isArray(partyResponse) ? partyResponse : []).find((item) => String(item._id) === String(id)) || null;
      setParty(matchedParty);
      setLedger(Array.isArray(ledgerResponse) ? ledgerResponse : []);
      setError('');
    } catch (err) {
      setError(err.message || 'Error loading party details');
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!id) return;
    loadPartyDetails(true);
  }, [id]);

  const summary = useMemo(() => {
    return ledger.reduce((acc, row) => {
      const amount = Number(row.amount || 0);
      const quantity = Number(row.quantity || 0);

      acc.entries += 1;

      if (row.type === 'sale') {
        acc.totalSales += amount;
        if (isGstSale(row)) acc.totalGst += Number(row.gstAmount || 0);
        if (isPerCubicMeter(row.pricingMode)) {
          acc.saleQtyM3 += quantity;
        } else {
          acc.saleQtyKg += quantity;
        }
      }

      if (row.type === 'purchase') {
        acc.totalPurchases += amount;
        acc.purchaseQty += quantity;
      }

      if (row.type === 'receipt') {
        acc.totalReceipts += amount;
      }

      if (row.type === 'payment') {
        acc.totalPayments += amount;
      }

      if (row.type === 'boulder') {
        acc.totalBoulderPayable += amount;
        acc.boulderQty += quantity;
      }

      if (row.type === 'blasting') {
        acc.totalBlasting += amount;
        acc.blastingQty += quantity;
      }

      if (row.type === 'purchaseReturn') {
        acc.totalPurchaseReturns += amount;
        acc.purchaseReturnQty += quantity;
      }

      if (row.type === 'saleReturn') {
        acc.totalSaleReturns += amount;
      }

      return acc;
    }, {
      entries: 0,
      totalSales: 0,
      totalPurchases: 0,
      totalReceipts: 0,
      totalPayments: 0,
      totalBoulderPayable: 0,
      totalBlasting: 0,
      totalPurchaseReturns: 0,
      totalSaleReturns: 0,
      totalGst: 0,
      saleQty: 0,
      saleQtyKg: 0,
      saleQtyM3: 0,
      purchaseQty: 0,
      boulderQty: 0,
      blastingQty: 0,
      purchaseReturnQty: 0
    });
  }, [ledger]);

  const closingBalance = ledger.length > 0 ? Number(ledger[ledger.length - 1].runningBalance || 0) : 0;

  const sortedLedgerRows = useMemo(() => {
    const closing = ledger.length > 0 ? Number(ledger[ledger.length - 1].runningBalance || 0) : 0;
    const sortedRows = [...ledger].sort((firstRow, secondRow) => {
      const firstTime = new Date(firstRow.entryCreatedAt || firstRow.date).getTime() || 0;
      const secondTime = new Date(secondRow.entryCreatedAt || secondRow.date).getTime() || 0;
      return secondTime - firstTime;
    });

    let reverseRunningBalance = closing;

    return sortedRows.map((row) => {
      const displayRunningBalance = reverseRunningBalance;
      reverseRunningBalance -= Number(row.impact || 0);

      return {
        ...row,
        displayRunningBalance
      };
    });
  }, [ledger]);

  // The ledger for a period: all time, or the last 7 days, 30 days or year
  const choosePeriod = async (value) => {
    setPeriod(value);
    const range = value ? resolveDateRange(value, '', '', '') : { fromDate: '', toDate: '' };
    setFromDate(range.fromDate);
    setToDate(range.toDate);
    await loadPartyDetails(true, range);
  };

  const handleOpenVoucherDetail = async (row) => {
    if (!isLedgerDetailSupported(row)) return;

    setVoucherDetail(null);
    setVoucherError('');
    setVoucherLoading(true);

    try {
      const response = await apiClient.get('/reports/party-ledger-entry-detail', {
        params: {
          type: row.type,
          refId: row.refId
        }
      });

      setVoucherDetail(response || null);
    } catch (err) {
      setVoucherError(err.message || 'Error loading voucher detail');
    } finally {
      setVoucherLoading(false);
    }
  };

  const handleCloseVoucherDetail = () => {
    setVoucherDetail(null);
    setVoucherError('');
    setVoucherLoading(false);
  };

  const handleShareOnWhatsApp = () => {
    if (!party || !party.mobile) {
      alert("Party does not have a valid mobile number.");
      return;
    }

    const formatCurrencyText = (val) => `Rs ${Math.abs(Number(val)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    let message = `*🧾 Ledger Summary: ${party.name}*\n`;
    if (party.mobile) message += `📱 *Mobile:* ${party.mobile}\n`;
    message += `🗓 *As of:* ${formatDate(new Date())}\n\n`;

    message += `*Current Status:*\n`;
    if (closingBalance > 0) {
       message += `🔴 *Pending Receivable:* ${formatCurrencyText(closingBalance)}\n`;
    } else if (closingBalance < 0) {
       message += `🟢 *Pending Payable:* ${formatCurrencyText(Math.abs(closingBalance))}\n`;
    } else {
       message += `✅ *Fully Settled* (Zero Balance)\n`;
    }
    
    if (sortedLedgerRows.length > 0) {
       message += `\n*Recent Transactions:*\n`;
       message += `-----------------------------------\n`;
       
       sortedLedgerRows.slice(0, 10).forEach(row => {
          const typeMeta = getTypeMeta(row.type);
          const icon = Number(row.impact) > 0 ? '🔻' : '🟩'; 
          message += `${icon} *${formatDate(row.date)}* | ${typeMeta.label}\n`;
          if (row.refNumber && row.refNumber !== '-') {
             message += `   Ref: ${row.refNumber}\n`;
          }
          if (isCftSale(row)) {
             message += `   Qty: ${formatLedgerQuantity(row)}${row.rate ? ` @ ${formatCurrencyText(row.rate)}/cft` : ''}\n`;
          }
          if (isRoyaltySale(row)) {
             message += `   Royalty: ${formatCurrencyText(row.royaltyAmount)}${row.royaltyNo ? ` (No ${row.royaltyNo})` : ''}\n`;
          }
          if (row.type === 'blasting') {
             message += `   Qty: ${formatLedgerQuantity(row)}${row.rate ? ` @ ${formatCurrencyText(row.rate)}/ton` : ''}\n`;
          }
          if (isGstSale(row)) {
             message += `   Taxable: ${formatCurrencyText(row.taxableAmount)}\n`;
             message += `   GST ${formatGstRate(row.gstRate)}: ${formatCurrencyText(row.gstAmount)}\n`;
             if (Number(row.transportCharge || 0) > 0) message += `   Transport (no GST): ${formatCurrencyText(row.transportCharge)}\n`;
             message += `   Total: ${formatCurrencyText(row.amount)}\n`;
          } else {
             message += `   Amount: ${formatCurrencyText(row.amount)}\n`;
          }
          message += `   Bal: ${formatCurrencyText(row.displayRunningBalance)}\n\n`;
       });
       
       message += `-----------------------------------\n`;
       if (closingBalance > 0) {
           message += `*Please clear the pending dues at your earliest convenience.* 🙏\n`;
       }
    }

    let cleanedMobile = String(party.mobile).replace(/\D/g, '');
    if (cleanedMobile.length === 10) {
        cleanedMobile = '91' + cleanedMobile;
    }

    const encodedMessage = encodeURIComponent(message);
    const whatsappUrl = `whatsapp://send?phone=${cleanedMobile}&text=${encodedMessage}`;
    window.location.href = whatsappUrl;
  };

  // Opens, downloads or shares a statement PDF. Sharing sends the file itself (WhatsApp, Gmail, ...) where the
  // device can; elsewhere the PDF is downloaded and the party's WhatsApp chat opened to attach it.
  const deliverStatementPdf = async (doc, { format, fileName, viewTab, partyName, closingBalance, companyName }) => {
    if (format === 'view') {
      const url = URL.createObjectURL(doc.output('blob'));
      if (viewTab) viewTab.location.href = url;
      else window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return 'view';
    }
    if (format !== 'share') {
      doc.save(fileName);
      return 'download';
    }

    const dues = Number(closingBalance || 0);
    const text = [
      `Dear ${partyName},`,
      `Please find attached your account statement${companyName ? ` from ${companyName}` : ''}.`,
      dues > 0 ? `Balance due: Rs ${formatPlainAmount(dues)}` : dues < 0 ? `Balance payable to you: Rs ${formatPlainAmount(-dues)}` : 'Your account is settled.',
      dues > 0 ? 'Kindly clear the pending dues at the earliest.' : ''
    ].filter(Boolean).join('\n');
    const file = new File([doc.output('blob')], fileName, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: fileName.replace(/\.pdf$/i, ''), text });
        return 'shared';
      } catch (shareError) {
        if (shareError?.name === 'AbortError') return 'cancelled';
        // Not allowed (the click was too long ago): fall through to download and WhatsApp
      }
    }

    doc.save(fileName);
    let mobile = String(party?.mobile || '').replace(/\D/g, '');
    if (!mobile) return 'download';
    if (mobile.length === 10) mobile = `91${mobile}`;
    window.location.href = `whatsapp://send?phone=${mobile}&text=${encodeURIComponent(text)}`;
    return 'whatsapp';
  };

  // The statement of one period, oldest first like a bank statement: the balance brought forward on top,
  // the oldest entry under it, the latest entry at the bottom and the closing balance under the table. The
  // lifetime statement (and any period longer than a month) is split month by month, oldest month first:
  // a heading, its entries, then the month's total with the balance at the month end.
  // format: 'excel', 'pdf' (download), 'view' (open the PDF in a new tab) or 'share' (send the PDF file).
  // withOpening off leaves the opening balance out altogether: no brought-forward row, and every balance is
  // counted from zero, so the statement shows only the period's own sales, payments and their balance.
  const handleExportStatement = async (format, fromDay, toDay, { lifetime = false, withNotes = false, withOpening = true, withAnalytics = false } = {}) => {
    setExportingStatement(true);
    // The tab is opened now, while the click still counts, or the browser would block it
    const viewTab = format === 'view' ? window.open('', '_blank') : null;
    try {
      const statement = await apiClient.get('/reports/party-statement', {
        params: { partyId: id, fromDate: lifetime ? LIFETIME_FROM : fromDay, toDate: toDay }
      });
      const entries = Array.isArray(statement?.rows) ? statement.rows : [];
      // The server's balances include the opening balance; without it they are taken back to zero
      const leftOut = withOpening ? 0 : Number(statement?.openingBalance || 0);
      const openingBalance = withOpening ? Number(statement?.openingBalance || 0) : 0;
      const closingBalance = Number(statement?.closingBalance || 0) - leftOut;
      const partyName = statement?.party?.name || party?.name || 'Party';

      // A lifetime statement runs from the party's first entry (or the day it was added) to today
      let periodFrom = fromDay;
      if (lifetime) {
        const firstDays = [entries[0]?.date, party?.createdAt]
          .map((value) => (value ? toInputDate(value) : ''))
          .filter(Boolean)
          .sort();
        periodFrom = firstDays[0] || toDay;
      }

      const monthKey = (value) => toInputDate(value).slice(0, 7);
      const monthWise = lifetime || monthKey(`${periodFrom}T00:00:00`) !== monthKey(`${toDay}T00:00:00`);
      const rows = withOpening ? [{ kind: 'opening', date: `${periodFrom}T00:00:00`, balance: openingBalance }] : [];
      let month = null;
      const closeMonth = () => {
        if (month) rows.push(month.total);
      };
      entries.forEach((row) => {
        const entry = { kind: 'entry', row, ...statementSides(row), balance: Number(row.runningBalance || 0) - leftOut };
        if (monthWise && (!month || month.key !== monthKey(row.date))) {
          closeMonth();
          const label = new Date(row.date).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
          rows.push({ kind: 'month', label, emphasis: true });
          month = { key: monthKey(row.date), total: { kind: 'monthTotal', label, count: 0, debit: 0, credit: 0, taxable: 0, gst: 0, balance: 0, emphasis: true } };
        }
        if (month) {
          month.total.count += 1;
          month.total.debit += entry.debit;
          month.total.credit += entry.credit;
          month.total.balance = entry.balance;
          if (isGstSale(row)) {
            month.total.taxable += Number(row.taxableAmount || 0);
            month.total.gst += Number(row.gstAmount || 0);
          }
        }
        rows.push(entry);
      });
      closeMonth();

      const entryRows = rows.filter((row) => row.kind === 'entry');
      const sum = (key) => entryRows.reduce((total, row) => total + Number(row[key] || 0), 0);
      // A period with a GST sale gets Taxable and GST columns next to the debit
      const gstEntries = entries.filter(isGstSale);
      const hasGst = gstEntries.length > 0;
      const gstOf = (row) => (row.kind === 'entry' && isGstSale(row.row) ? row.row : null);
      const gstSum = (key) => gstEntries.reduce((total, row) => total + Number(row[key] || 0), 0);
      const gstCell = (row, entryKey, totalKey) => {
        if (row.kind === 'monthTotal') return row[totalKey] || '';
        return gstOf(row) ? Number(gstOf(row)[entryKey] || 0) : '';
      };
      // Notes only when asked for, on one line; the column is left out when no entry of the period has any
      const noteOf = (row) => (row.kind === 'entry' ? String(row.row.note || '').replace(/\s+/g, ' ').trim() : '');
      const hasNotes = withNotes && entryRows.some(noteOf);
      // The vehicle and where a sale's material was sent. The PDF shows them in one column, the vehicle on top
      // and the location under it; Excel in two. A column is left out when no entry of the period has any.
      const locationOf = (row) => (row.kind === 'entry' ? String(row.row.dispatchLocation || '').trim() : '');
      const vehicleOf = (row) => (row.kind === 'entry' ? statementVehicle(row.row) : '');
      const hasLocation = entryRows.some(locationOf);
      const hasVehicle = entryRows.some(vehicleOf);
      const vehicleLines = (row) => {
        const vehicle = vehicleOf(row);
        const location = locationOf(row);
        if (!vehicle && !location) return null;
        return [
          ...(vehicle ? [{ size: 'main', parts: [{ text: vehicle, bold: true }] }] : []),
          ...(location ? [{ size: 'small', parts: [{ text: location, tone: 'muted' }] }] : [])
        ];
      };
      const describeRow = (row) => {
        if (row.kind === 'opening') return 'Opening Balance';
        if (row.kind === 'month') return row.label;
        if (row.kind === 'monthTotal') return `Total ${row.label} (${row.count} entr${row.count === 1 ? 'y' : 'ies'}) · balance at month end`;
        return describeStatementEntry(row.row);
      };

      const columns = [
        { key: 'date', header: 'Date', type: 'date', width: 12, pdfWidth: 17, value: (row) => (row.kind === 'opening' ? row.date : row.kind === 'entry' ? row.row.date : '') },
        { key: 'voucher', header: 'Voucher No', width: 14, pdfWidth: 21, value: (row) => (row.kind !== 'entry' || row.row.refNumber === '-' ? '' : row.row.refNumber) },
        { key: 'particulars', header: 'Particulars', width: hasGst ? 40 : 48, value: describeRow, rich: (row) => (row.kind === 'entry' ? statementParticulars(row.row) : null) },
        ...(hasVehicle ? [{ key: 'vehicle', header: 'Vehicle No', width: 14, pdf: false, value: vehicleOf }] : []),
        ...(hasLocation ? [{ key: 'location', header: 'Dispatch Location', width: 22, pdf: false, value: locationOf }] : []),
        ...(hasVehicle || hasLocation
          ? [{ key: 'vehicleLocation', header: hasVehicle && hasLocation ? 'Vehicle / Location' : hasVehicle ? 'Vehicle' : 'Location', excel: false, maxPdfWidth: 32, value: () => '', rich: vehicleLines }]
          : []),
        ...(hasNotes ? [{ key: 'notes', header: 'Notes', width: 36, pdfWidth: 55, value: noteOf }] : []),
        ...(hasGst
          ? [
              { key: 'taxable', header: 'Taxable', type: 'number', format: '#,##0.00', width: 14, pdf: false, value: (row) => gstCell(row, 'taxableAmount', 'taxable') },
              { key: 'gst', header: 'GST', type: 'number', format: '#,##0.00', width: 12, pdf: false, value: (row) => gstCell(row, 'gstAmount', 'gst') }
            ]
          : []),
        { key: 'debit', header: 'Debit', type: 'number', format: '#,##0.00', width: 14, pdfWidth: 21, value: (row) => row.debit || '' },
        { key: 'credit', header: 'Credit', type: 'number', format: '#,##0.00', width: 14, pdfWidth: 21, value: (row) => row.credit || '' },
        { key: 'balance', header: 'Balance', width: 18, pdfWidth: 25, align: 'right', value: (row) => (row.kind === 'month' ? '' : formatStatementBalance(row.balance)) }
      ];
      const totals = {
        date: withOpening ? 'Total / Closing Balance' : 'Total / Balance',
        ...(hasGst ? { taxable: gstSum('taxableAmount'), gst: gstSum('gstAmount') } : {}),
        debit: sum('debit'),
        credit: sum('credit'),
        balance: formatStatementBalance(closingBalance)
      };

      const companyName = String((user?.role === 'employee' ? user?.ownerName : user?.name) || '').trim();
      const contact = [statement?.party?.mobile, statement?.party?.address].filter(Boolean).join(' · ');
      const titleLines = [
        `Party Statement: ${partyName}`,
        contact,
        lifetime
          ? `Period: Lifetime, month-wise (${formatRangeLabel(periodFrom, toDay)})`
          : `Period: ${formatRangeLabel(fromDay, toDay)}${monthWise ? ', month-wise' : ''}`,
        withOpening
          ? `Opening: ${describeBalance(openingBalance)}  |  Closing: ${describeBalance(closingBalance)}`
          : `Balance of this period: ${describeBalance(closingBalance)}`,
        'Dr = receivable from the party, Cr = payable to the party'
      ].filter(Boolean);
      // Off by default: when asked for, the material bought in the period (20MM 110 ton ...) goes on the statement
      const analytics = withAnalytics ? buildMaterialAnalytics(entries) : null;
      const baseName = `${partyName.replace(/[\\/:*?"<>|]/g, '-')} ${lifetime ? 'Lifetime ' : ''}Statement`;

      if (format !== 'excel') {
        const business = statement?.business || {};
        const fileName = getExportFileName(baseName, periodFrom, toDay, 'pdf');
        const doc = await createStatementPdf({
          business: { ...business, name: business.name || companyName },
          party: { ...(statement?.party || {}), name: partyName },
          periodLabel: lifetime
            ? `Lifetime (${formatRangeLabel(periodFrom, toDay)})`
            : `${formatRangeLabel(fromDay, toDay)}${monthWise ? ', month-wise' : ''}`,
          columns,
          rows,
          totals,
          // The PDF turns landscape by itself when the columns need the room
          summary: { opening: withOpening ? openingBalance : null, debit: totals.debit, credit: totals.credit, closing: closingBalance },
          analytics
        });
        const done = await deliverStatementPdf(doc, { format, fileName, viewTab, partyName, closingBalance, companyName });
        setShowStatement(false);
        if (done === 'view') toast.success('Statement opened', { autoClose: 1200 });
        else if (done === 'shared') toast.success('Statement shared', { autoClose: 1200 });
        else if (done === 'whatsapp') toast.info('Statement downloaded. Attach it in the WhatsApp chat that opened');
        else if (done !== 'cancelled') toast.success('Statement downloaded', { autoClose: 1200 });
        return;
      } else {
        await downloadExcel({
          fileName: getExportFileName(baseName, periodFrom, toDay),
          sheet: 'Statement',
          titleLines: companyName ? [companyName, ...titleLines] : titleLines,
          // The material analytics go under the ledger
          endLines: analytics
            ? ['Material purchased in this period', ...(analytics.length ? analytics.map(describeMaterialAnalytics) : ['No material purchased'])]
            : [],
          columns: columns.filter((column) => column.excel !== false),
          rows,
          totals
        });
      }
      setShowStatement(false);
      if (withNotes && !hasNotes) toast.info('Statement downloaded. No entry in this period has notes');
      else toast.success('Statement downloaded', { autoClose: 1200 });
    } catch (err) {
      viewTab?.close();
      toast.error(err.message || 'Could not export the statement');
    } finally {
      setExportingStatement(false);
    }
  };

  const purchasedTotal = summary.totalPurchases + summary.totalBoulderPayable - summary.totalPurchaseReturns;
  // A blasting party's charges count with what was bought from it; a party that only blasts gets its own card title
  const boughtTotal = purchasedTotal + summary.totalBlasting;
  const onlyBlasting = summary.totalBlasting > 0 && purchasedTotal === 0;
  const boughtHint = [
    summary.boulderQty > 0 ? `Boulder ${formatQuantity(summary.boulderQty / 1000)} ton` : '',
    summary.blastingQty > 0 ? `Blasting ${formatQuantity(summary.blastingQty / 1000)} ton` : ''
  ].filter(Boolean).join(' · ');
  const stats = [
    {
      icon: Scale,
      label: closingBalance > 0 ? 'You Receive' : closingBalance < 0 ? 'You Pay' : 'Balance',
      tone: closingBalance > 0 ? 'emerald' : closingBalance < 0 ? 'rose' : 'indigo',
      value: formatCurrency(Math.abs(closingBalance)),
      hint: closingBalance === 0 ? 'Settled' : `${getBalanceHint(closingBalance)} as of today`
    },
    {
      ...TOPIC_IMAGES.sales,
      label: 'Sales',
      tone: 'amber',
      value: formatCurrency(summary.totalSales - summary.totalSaleReturns),
      hint: [
        formatSaleSummaryQuantity(summary),
        summary.totalGst > 0 ? `incl. GST ${formatCurrency(summary.totalGst)}` : ''
      ].filter((part) => part && part !== '-').join(' · ') || '-'
    },
    {
      image: TOPIC_IMAGES.purchase.image,
      label: onlyBlasting ? 'Blasting' : summary.totalBlasting > 0 ? 'Purchases & Blasting' : 'Purchases & Boulder',
      tone: 'blue',
      value: formatCurrency(boughtTotal),
      hint: boughtHint || 'Bought from this party'
    },
    {
      ...TOPIC_IMAGES.received,
      label: 'Received',
      tone: 'indigo',
      value: formatCurrency(summary.totalReceipts),
      hint: `Paid out ${formatCurrency(summary.totalPayments)}`
    }
  ];

  const partyLine = [
    party?.type ? formatLabel(party.type === 'cash-in-hand' ? 'Cash' : party.type) : '',
    party?.mobile || '',
    party?.address || ''
  ].filter(Boolean).join(' · ');

  return (
    <div className="page-fade-in space-y-3.5 px-3 pb-6 pt-3.5 md:space-y-4 lg:px-6 lg:pt-4">
      <div className="page-header gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link to="/reports/party-ledger" aria-label="Back to party ledger" className="icon-btn shrink-0">
            <ArrowLeft size={18} />
          </Link>
          <div className="min-w-0">
            <h1 className="page-title truncate">{party?.name || 'Party Ledger'}</h1>
            <p className="page-subtitle truncate">{partyLine || 'Party ledger'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented options={PERIODS} value={period} onChange={choosePeriod} />
          {!isStaff(user) && party && (
            <button
              type="button"
              onClick={() => setShowBulkRate(true)}
              title="Put one rate on many sales of this party at once"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
            >
              <IndianRupee size={16} /> Bulk Rate
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowStatement(true)}
            title="Download the statement of a month or dates, as Excel or PDF"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
          >
            <FileDown size={16} /> Statement
          </button>
          <button
            type="button"
            onClick={handleShareOnWhatsApp}
            disabled={!party?.mobile}
            title={party?.mobile ? 'Send the ledger summary on WhatsApp' : 'This party has no mobile number'}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#25D366] px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#20bd5a] disabled:opacity-50"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4" aria-hidden="true">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.888-.788-1.489-1.761-1.663-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
            </svg>
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700">{error}</div>}

      <section className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-4">
        {stats.map((stat) => <StatCard key={stat.label} compact {...stat} />)}
      </section>

      <section className="panel">
        <div className="panel-header flex flex-wrap items-baseline justify-between gap-2 py-2.5">
          <h2 className="text-sm font-bold text-slate-800">Ledger</h2>
          <span className="text-xs text-slate-500">
            {summary.entries} entr{summary.entries === 1 ? 'y' : 'ies'} · newest first · Dr = they owe you, Cr = you owe them
          </span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center gap-3 py-14">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary-600 border-r-transparent" />
            <p className="text-sm text-slate-400">Loading ledger…</p>
          </div>
        ) : sortedLedgerRows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Inbox size={20} /></span>
            <p className="text-sm font-semibold text-slate-800">No entries {period ? 'in this period' : 'yet'}</p>
          </div>
        ) : (
          <>
            {/* Phone: three short lines per entry */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {sortedLedgerRows.map((row, index) => {
                const typeMeta = getTypeMeta(row.type);
                return (
                  <li key={`${row.refId || 'party-ledger'}-${index}`} className="px-4 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1">
                        <span className={typeMeta.className}>{getEntryTypeLabel(row)}</span>
                        {isCftSale(row) && <span className="badge-blue">CFT</span>}
                        {isGstSale(row) && <span className="badge-green">GST {formatGstRate(row.gstRate)}</span>}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{formatCurrency(row.amount)}</span>
                    </div>
                    {(isCftSale(row) || isGstSale(row) || isRoyaltySale(row)) && (
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {[
                          isCftSale(row) ? [formatLedgerQuantity(row), formatSaleRate(row)].filter(Boolean).join(' ') : '',
                          isRoyaltySale(row) ? `Royalty ${formatCurrency(row.royaltyAmount)}${row.royaltyNo ? ` (No ${row.royaltyNo})` : ''}` : '',
                          isGstSale(row) ? `Taxable ${formatCurrency(row.taxableAmount)} + GST ${formatGstRate(row.gstRate)} ${formatCurrency(row.gstAmount)}${Number(row.transportCharge || 0) > 0 ? ` + Transport ${formatCurrency(row.transportCharge)}` : ''}` : ''
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    <div className="mt-1 flex items-center justify-between gap-3 text-xs text-slate-500">
                      <span className="min-w-0 truncate">
                        {formatDate(row.date)}
                        {' · '}
                        {isLedgerDetailSupported(row) ? (
                          <button type="button" onClick={() => handleOpenVoucherDetail(row)} className="font-semibold text-primary-600">
                            {row.refNumber && row.refNumber !== '-' ? row.refNumber : 'Details'}
                          </button>
                        ) : (row.refNumber || '-')}
                        {getLedgerMaterialType(row) !== '-' ? ` · ${getLedgerMaterialType(row)}` : ''}
                        {getLedgerVehicleNumber(row) !== '-' ? ` · ${getLedgerVehicleNumber(row)}` : ''}
                      </span>
                      <span className={`shrink-0 font-semibold ${Number(row.displayRunningBalance || 0) > 0 ? 'text-emerald-700' : Number(row.displayRunningBalance || 0) < 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                        {formatBalance(row.displayRunningBalance)}
                      </span>
                    </div>
                    {hasPaidAmount(row) && (
                      <p className="text-[11px] text-slate-400">
                        Paid {formatCurrency(row.paidAmount)}
                        {Number(row.impact || 0) !== 0 ? ` · due ${formatCurrency(Math.abs(Number(row.impact || 0)))}` : ''}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[900px] text-left">
                <thead>
                  <tr>
                    <th className={TH}>Date</th>
                    <th className={TH}>Type</th>
                    <th className={TH}>Material / Vehicle</th>
                    <th className={`${TH} text-right`}>Quantity</th>
                    <th className={`${TH} text-right`}>Amount</th>
                    <th className={`${TH} text-right`}>Paid</th>
                    <th className={`${TH} text-right`}>Due</th>
                    <th className={`${TH} text-right`}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedLedgerRows.map((row, index) => {
                    const typeMeta = getTypeMeta(row.type);
                    const due = Number(row.impact || 0);
                    const runningBalance = Number(row.displayRunningBalance || 0);
                    return (
                      <tr key={`${row.refId || 'party-ledger'}-${index}`} className="tbl-row">
                        <td className={`${TD} whitespace-nowrap`}>
                          {formatDate(row.date)}
                          {isLedgerDetailSupported(row) ? (
                            <button
                              type="button"
                              onClick={() => handleOpenVoucherDetail(row)}
                              className="block text-[11px] font-semibold leading-tight text-primary-600 hover:underline"
                            >
                              {row.refNumber && row.refNumber !== '-' ? row.refNumber : 'View details'}
                            </button>
                          ) : (
                            <span className="block text-[11px] leading-tight text-slate-400">{row.refNumber || '-'}</span>
                          )}
                        </td>
                        <td className={TD}>
                          <span className="flex flex-wrap items-center gap-1">
                            <span className={typeMeta.className}>{getEntryTypeLabel(row)}</span>
                            {isCftSale(row) && <span className="badge-blue">CFT</span>}
                            {isGstSale(row) && <span className="badge-green">GST</span>}
                          </span>
                        </td>
                        <td className={TD}>
                          <p className="font-medium text-slate-800">{getLedgerMaterialType(row)}</p>
                          {getLedgerVehicleNumber(row) !== '-' && <p className="text-[11px] text-slate-500">{getLedgerVehicleNumber(row)}</p>}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-right text-slate-600`}>
                          {formatLedgerQuantity(row)}
                          {formatSaleRate(row) && <span className="block text-[11px] text-slate-400">{formatSaleRate(row)}</span>}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-right`}>
                          {isRoyaltySale(row) && (
                            <span className="block text-[11px] text-orange-700">Royalty {formatCurrency(row.royaltyAmount)}{row.royaltyNo ? ` · No ${row.royaltyNo}` : ''}</span>
                          )}
                          {isGstSale(row) ? (
                            <>
                              <span className="block text-[11px] text-slate-500">Taxable {formatCurrency(row.taxableAmount)}</span>
                              <span className="block text-[11px] text-slate-500">GST {formatGstRate(row.gstRate)} {formatCurrency(row.gstAmount)}</span>
                              {Number(row.transportCharge || 0) > 0 && <span className="block text-[11px] text-slate-500">Transport {formatCurrency(row.transportCharge)}</span>}
                              <span className="block font-semibold text-slate-900">{formatCurrency(row.amount)}</span>
                            </>
                          ) : (
                            <span className="font-semibold text-slate-900">{formatCurrency(row.amount)}</span>
                          )}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-right text-emerald-700`}>{hasPaidAmount(row) ? formatCurrency(row.paidAmount) : '—'}</td>
                        <td className={`${TD} whitespace-nowrap text-right ${due > 0 ? 'text-rose-700' : due < 0 ? 'text-emerald-700' : 'text-slate-400'}`}>
                          {hasPaidAmount(row) ? formatCurrency(Math.abs(due)) : '—'}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-right font-bold ${runningBalance > 0 ? 'text-emerald-700' : runningBalance < 0 ? 'text-rose-700' : 'text-slate-500'}`}>
                          {formatBalance(runningBalance)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {showBulkRate && party && (
        <BulkRatePopup party={party} onClose={() => setShowBulkRate(false)} onSaved={() => loadPartyDetails(false)} />
      )}
      {showStatement && (
        <PartyStatementPopup
          partyName={party?.name}
          busy={exportingStatement}
          onExport={handleExportStatement}
          onClose={() => setShowStatement(false)}
        />
      )}

      <VoucherDetailModal
        detail={voucherDetail}
        loading={voucherLoading}
        error={voucherError}
        onClose={handleCloseVoucherDetail}
      />
    </div>
  );
}
