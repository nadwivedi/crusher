import {
  ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Gauge,
  PackageMinus, RotateCcw, SlidersHorizontal, Truck, Undo2
} from 'lucide-react';
import { BoulderIcon, ExpenseIcon, PaidIcon, PurchaseIcon, ReceivedIcon, SalesIcon } from '../components/TopicIcons';

// How the entries of the Activity Center and the staff home look and read

export const fmtMoney = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
export const fmtNum = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const fmtTons = (kg) => `${fmtNum(Number(kg || 0) / 1000)} ton`;

// How each kind of entry is shown in the list. sign: '+' money in, '-' money out, '' neither.
export const TYPES = {
  sale: { label: 'Sale', icon: SalesIcon, tile: 'bg-emerald-50 text-emerald-700 ring-emerald-100', value: 'text-slate-800', sign: '' },
  boulder: { label: 'Boulder', icon: BoulderIcon, tile: 'bg-blue-50 text-blue-700 ring-blue-100', value: 'text-slate-800', sign: '' },
  purchase: { label: 'Purchase', icon: PurchaseIcon, tile: 'bg-violet-50 text-violet-700 ring-violet-100', value: 'text-slate-800', sign: '' },
  receipt: { label: 'Money Received', icon: ReceivedIcon, tile: 'bg-teal-50 text-teal-700 ring-teal-100', value: 'text-emerald-700', sign: '+' },
  payment: { label: 'Money Paid', icon: PaidIcon, tile: 'bg-rose-50 text-rose-700 ring-rose-100', value: 'text-rose-600', sign: '-' },
  expense: { label: 'Expense', icon: ExpenseIcon, tile: 'bg-amber-50 text-amber-700 ring-amber-100', value: 'text-rose-600', sign: '-' },
  materialUsed: { label: 'Material Issued', icon: PackageMinus, tile: 'bg-indigo-50 text-indigo-700 ring-indigo-100', value: 'text-indigo-700', sign: '' },
  meterReading: { label: 'Meter Reading', icon: Gauge, tile: 'bg-slate-100 text-slate-700 ring-slate-200', value: 'text-slate-800', sign: '' },
  dumpIn: { label: 'To Dump', icon: ArrowUpFromLine, tile: 'bg-orange-50 text-orange-700 ring-orange-100', value: 'text-slate-800', sign: '' },
  dumpOut: { label: 'Dump to Hopper', icon: ArrowDownToLine, tile: 'bg-sky-50 text-sky-700 ring-sky-100', value: 'text-slate-800', sign: '' },
  saleReturn: { label: 'Sale Return', icon: RotateCcw, tile: 'bg-emerald-50 text-emerald-700 ring-emerald-100', value: 'text-rose-600', sign: '-' },
  purchaseReturn: { label: 'Purchase Return', icon: Undo2, tile: 'bg-pink-50 text-pink-700 ring-pink-100', value: 'text-emerald-700', sign: '+' },
  stockAdjustment: { label: 'Stock Adjustment', icon: SlidersHorizontal, tile: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100', value: 'text-slate-800', sign: '' },
  transfer: { label: 'Cash / Bank Transfer', icon: ArrowLeftRight, tile: 'bg-cyan-50 text-cyan-700 ring-cyan-100', value: 'text-slate-800', sign: '' },
  transport: { label: 'Transport', icon: Truck, tile: 'bg-lime-50 text-lime-700 ring-lime-100', value: 'text-slate-800', sign: '' }
};

// Kinds whose own edit form can open here. Returns, transfers and transport entries cannot be edited after saving.
export const EDITABLE_TYPES = new Set([
  'sale', 'boulder', 'purchase', 'receipt', 'payment', 'expense', 'materialUsed',
  'meterReading', 'dumpIn', 'dumpOut', 'stockAdjustment'
]);

// Names the server uses when an entry has no party or vehicle: no need to repeat them in brackets
const GENERIC_TITLES = new Set([
  'sale', 'boulder', 'purchase', 'money received', 'money paid', 'expense', 'material issued', 'vehicle',
  'boulder to dump', 'dump to hopper', 'sale return', 'purchase return', 'stock adjustment', 'transport'
]);
export const subjectOf = (item) => {
  const title = String(item.title || '').trim();
  if (!title || GENERIC_TITLES.has(title.toLowerCase()) || title.toLowerCase() === TYPES[item.type]?.label.toLowerCase()) return '';
  return title;
};

export const valueText = (item) => {
  const type = TYPES[item.type];
  if (item.amount !== undefined) {
    const sign = item.type === 'transport' ? (item.direction === 'payable' ? '-' : '+') : type.sign;
    return `${sign === '+' ? '+ ' : sign === '-' ? '− ' : ''}${fmtMoney(item.amount)}`;
  }
  if (item.qty === null || item.qty === undefined) return item.type === 'meterReading' ? 'Running' : '';
  const prefix = item.type === 'stockAdjustment' && item.qty > 0 ? '+ ' : '';
  return `${prefix}${fmtNum(item.qty)}${item.unit ? ` ${item.unit}` : ''}`;
};

// Local calendar date as YYYY-MM-DD
export const toDateKey = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};
export const daysAgo = (days) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
};
export const formatDayKey = (key, options = { day: 'numeric', month: 'short', year: 'numeric' }) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', options);
};
export const formatTime = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
};

export const dayHeading = (key) => {
  if (key === toDateKey(new Date())) return 'Today';
  if (key === toDateKey(daysAgo(1))) return 'Yesterday';
  return formatDayKey(key, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
};
