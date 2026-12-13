import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, ArrowDownToLine, ArrowUpFromLine, CalendarClock, ChevronRight, Eye, Gauge,
  PackageMinus, Pencil, RefreshCw, RotateCcw, Scale, SlidersHorizontal, Undo2, Warehouse, Package
} from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { canAddEntries, canUseSection, describePerson } from '../utils/staffAccess';
import { hasFeatureAccess } from '../utils/featureAccess';
import { EDITABLE_TYPES, TYPES, dayHeading, daysAgo, formatTime, subjectOf, toDateKey, valueText } from '../utils/activityTypes';
import ActivityEntryPopup from '../components/ActivityEntryPopup';
import EntryEditor from '../components/EntryEditor';
import Segmented from '../components/Segmented';
import { BoulderIcon, ExpenseIcon, PaidIcon, PurchaseIcon, ReceivedIcon, SalesIcon } from '../components/TopicIcons';

// Home screen for staff logins: entry buttons and their lists, no totals or analytics
const ENTRIES = [
  { label: 'Boulder Entry', stateKey: 'homeQuickBoulder', section: 'boulder', icon: BoulderIcon, tone: 'bg-blue-50 text-blue-700 ring-blue-100' },
  { label: 'Dump Boulder Entry', stateKey: 'homeQuickDumpIn', section: 'boulder', icon: ArrowUpFromLine, tone: 'bg-amber-50 text-amber-700 ring-amber-100' },
  { label: 'Dump to Hopper', stateKey: 'homeQuickDumpOut', section: 'boulder', icon: ArrowDownToLine, tone: 'bg-sky-50 text-sky-700 ring-sky-100' },
  { label: 'New Sale', stateKey: 'homeQuickSale', section: 'sales', icon: SalesIcon, tone: 'bg-emerald-50 text-emerald-700 ring-emerald-100' },
  { label: 'Sale Return', stateKey: 'homeQuickSaleReturn', section: 'sales', feature: 'saleReturn', icon: RotateCcw, tone: 'bg-emerald-50 text-emerald-700 ring-emerald-100' },
  { label: 'New Purchase', stateKey: 'homeQuickPurchase', section: 'purchases', icon: PurchaseIcon, tone: 'bg-violet-50 text-violet-700 ring-violet-100' },
  { label: 'Purchase Return', stateKey: 'homeQuickPurchaseReturn', section: 'purchases', icon: Undo2, tone: 'bg-rose-50 text-rose-700 ring-rose-100' },
  { label: 'Money Received', stateKey: 'homeQuickReceipt', section: 'receipts', icon: ReceivedIcon, tone: 'bg-teal-50 text-teal-700 ring-teal-100' },
  { label: 'Money Paid', stateKey: 'homeQuickPayment', section: 'payments', icon: PaidIcon, tone: 'bg-rose-50 text-rose-700 ring-rose-100' },
  { label: 'New Expense', stateKey: 'homeQuickExpense', section: 'expenses', icon: ExpenseIcon, tone: 'bg-amber-50 text-amber-700 ring-amber-100' },
  { label: 'Material Issued', stateKey: 'homeQuickMaterialUsed', section: 'materialUsed', icon: PackageMinus, tone: 'bg-indigo-50 text-indigo-700 ring-indigo-100' },
  { label: 'Stock Adjustment', stateKey: 'homeQuickStockAdjustment', section: 'materialUsed', feature: 'stockAdjustment', icon: SlidersHorizontal, tone: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-100' },
  { label: 'Meter Reading', stateKey: 'homeQuickMeterReading', section: 'meterReadings', icon: Gauge, tone: 'bg-slate-100 text-slate-700 ring-slate-200' }
];

const LISTS = [
  { label: 'Weighbridge', to: '/weighbridge', anySection: ['sales', 'boulder'], feature: 'weighbridge', icon: Scale },
  { label: 'Boulder', to: '/reports/boulder-ledger', section: 'boulder', icon: BoulderIcon },
  { label: 'Dump Boulder', to: '/dump-boulder', section: 'boulder', icon: Warehouse },
  { label: 'Sales', to: '/reports/sales-report', section: 'sales', icon: SalesIcon },
  { label: 'Purchases', to: '/reports/purchase-report', section: 'purchases', icon: PurchaseIcon },
  { label: 'Money Received', to: '/reports/receipt-report', section: 'receipts', icon: ReceivedIcon },
  { label: 'Money Paid', to: '/reports/payment-report', section: 'payments', icon: PaidIcon },
  { label: 'Expenses', to: '/reports/expense-report', section: 'expenses', icon: ExpenseIcon },
  { label: 'Material Issued', to: '/reports/material-used-ledger', section: 'materialUsed', icon: PackageMinus },
  { label: 'Inventory', to: '/inventory', section: 'materialUsed', icon: Package },
  { label: 'Meter Reading', to: '/meter-readings', section: 'meterReadings', icon: Gauge }
];

const historyText = (value) => {
  if (value === 'all' || value === undefined || value === null) return 'all entries';
  const days = Number(value);
  if (days === 30 || days === 28) return 'the last 1 month';
  if (days === 365) return 'the last 1 year';
  if (days === 90) return 'the last 3 months';
  return `the last ${days} days`;
};

// Whose entries this login sees, as the owner set it
const SEE_TEXT = {
  own: ' · only your own entries',
  own_owner: " · your own and the owner's entries",
  own_staff: ' · your own and other staff entries',
};

// Periods of the entries list; back = how many days before today it starts. Only those inside the
// login's history limit show (the server never sends older entries anyway).
const PERIODS = [
  { key: 'today', label: 'Today', back: 0 },
  { key: 'yesterday', label: 'Yesterday', back: 1, oneDay: true },
  { key: 'last7', label: '7 Days', back: 6 },
  { key: 'last30', label: '30 Days', back: 29 },
  { key: 'last90', label: '3 Months', back: 89 },
  { key: 'last365', label: '1 Year', back: 364 }
];
const periodsFor = (limit) => {
  const days = limit === 'all' || limit === undefined || limit === null ? Infinity : Number(limit);
  return PERIODS.filter((period) => period.back <= (Number.isFinite(days) ? days : Infinity));
};
const rangeOf = (period) => {
  const from = toDateKey(daysAgo(period.back));
  return { from, to: period.oneDay ? from : toDateKey(new Date()) };
};

/**
 * The entries this staff login may see (its own; the owner's / other staff's when the owner allows it),
 * newest first and grouped by day. Their own ones can be edited when the owner gave the edit right.
 */
function StaffEntries({ user }) {
  const location = useLocation();
  const periods = periodsFor(user?.historyLimitDays);
  const [periodKey, setPeriodKey] = useState(() => (periods.some((period) => period.key === 'last7') ? 'last7' : 'today'));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [viewItem, setViewItem] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editLoading, setEditLoading] = useState('');
  const period = periods.find((item) => item.key === periodKey) || periods[0];
  const { from, to } = rangeOf(period);
  const mayEdit = Boolean(user?.permissions?.edit);

  // Also reloads when an entry popup opened from this page closes (the page's address state changes then)
  useEffect(() => {
    let live = true;
    setLoading(true);
    apiClient.get('/reports/activity/mine', { params: { from, to } })
      .then((response) => {
        if (!live) return;
        setData(response);
        setError('');
      })
      .catch((err) => live && setError(err.message || 'Could not load your entries'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [from, to, reloadKey, location.key]);

  const reload = () => setReloadKey((key) => key + 1);

  // Loads the entry, then opens its own edit form; one that cannot be edited opens its details instead
  const openEdit = async (item) => {
    const key = `${item.type}-${item.id}`;
    setEditLoading(key);
    try {
      const entry = await apiClient.get(`/reports/activity/${item.type}/${item.id}`);
      if (entry.editable && entry.record) setEditing({ type: item.type, record: entry.record });
      else setViewItem(item);
    } catch (err) {
      toast.error(err.message || 'Could not open this entry');
    } finally {
      setEditLoading('');
    }
  };

  const finishEdit = () => {
    setEditing(null);
    reload();
  };

  const items = data?.items || [];
  const days = [];
  items.forEach((item) => {
    const key = toDateKey(item.date);
    const last = days[days.length - 1];
    if (last?.key === key) last.items.push(item);
    else days.push({ key, items: [item] });
  });
  const ownOnly = user?.seeEntriesOf === 'own';

  return (
    <section className="panel overflow-hidden">
      {viewItem && (
        <ActivityEntryPopup
          item={viewItem}
          label={TYPES[viewItem.type]?.label || 'Entry'}
          icon={(() => { const ViewIcon = TYPES[viewItem.type]?.icon || Activity; return <ViewIcon size={20} />; })()}
          tile={TYPES[viewItem.type]?.tile || 'bg-slate-100 text-slate-700 ring-slate-200'}
          onClose={() => setViewItem(null)}
          onEdit={(entry) => { setViewItem(null); setEditing({ type: viewItem.type, record: entry.record }); }}
        />
      )}
      <EntryEditor editing={editing} onDone={finishEdit} onClose={() => setEditing(null)} />

      <div className="panel-header flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">{ownOnly ? 'My Entries' : 'Entries'}</h2>
          <p className="text-xs text-slate-500">{ownOnly ? 'The entries you added' : 'Your entries, and the ones the owner lets you see'}</p>
        </div>
        <div className="flex max-w-full items-center gap-1.5">
          {periods.length > 1 && <Segmented options={periods} value={period.key} onChange={setPeriodKey} />}
          <button type="button" className="icon-btn shrink-0 p-1.5 text-slate-500" onClick={reload} aria-label="Refresh" title="Refresh">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error ? (
        <p className="px-4 py-8 text-center text-sm text-rose-600">{error}</p>
      ) : loading && !data ? (
        <p className="px-4 py-8 text-center text-sm text-slate-400">Loading entries…</p>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Activity size={20} /></span>
          <p className="text-sm font-semibold text-slate-800">No entries in this period</p>
          <p className="text-xs text-slate-500">Entries you add show here.</p>
        </div>
      ) : (
        <div className={`transition-opacity ${loading ? 'pointer-events-none opacity-50' : ''}`}>
          {days.map((day) => (
            <div key={day.key}>
              <p className="border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 md:px-5">
                {dayHeading(day.key)}
                <span className="ml-2 font-medium normal-case tracking-normal text-slate-400">{day.items.length} {day.items.length === 1 ? 'entry' : 'entries'}</span>
              </p>
              <ul className="divide-y divide-slate-100">
                {day.items.map((item) => {
                  const type = TYPES[item.type];
                  if (!type) return null;
                  const TypeIcon = type.icon;
                  const subject = subjectOf(item);
                  const rowKey = `${item.type}-${item.id}`;
                  return (
                    <li key={rowKey} className="flex cursor-pointer items-center gap-3 py-3 pl-4 pr-2 transition hover:bg-slate-50 md:pl-5 md:pr-3" onClick={() => setViewItem(item)}>
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${type.tile}`}>
                        <TypeIcon size={18} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-slate-800">
                          <span className="font-semibold">{type.label}</span>
                          {subject && <span className="font-medium text-slate-500"> ({subject})</span>}
                        </p>
                        {item.detail && <p className="truncate text-xs text-slate-500" title={item.detail}>{item.detail}</p>}
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
                          <span className={`font-semibold ${item.mine ? 'text-indigo-600' : 'text-slate-500'}`}>
                            {item.mine ? 'Added by you' : `Added by ${describePerson(item.by) || 'Owner'}`}
                          </span>
                          {item.editedBy && <span className="text-amber-700">· edited</span>}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={`whitespace-nowrap text-sm font-bold ${type.value}`}>{valueText(item)}</p>
                        <p className="text-[11px] text-slate-400">{formatTime(item.createdAt)}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-center gap-0.5 md:flex-row" onClick={(event) => event.stopPropagation()}>
                        <button type="button" title="View details" aria-label="View details" className="icon-btn p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-600" onClick={() => setViewItem(item)}>
                          <Eye size={16} />
                        </button>
                        {item.mine && mayEdit && EDITABLE_TYPES.has(item.type) && (
                          <button
                            type="button"
                            title="Edit"
                            aria-label="Edit"
                            disabled={editLoading === rowKey}
                            className="icon-btn p-1.5 text-slate-400 hover:bg-blue-50 hover:text-blue-600 disabled:opacity-50"
                            onClick={() => openEdit(item)}
                          >
                            {editLoading === rowKey ? <RefreshCw size={16} className="animate-spin" /> : <Pencil size={16} />}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function StaffHome() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const allowed = (item) => (
    (item.anySection ? item.anySection.some((section) => canUseSection(user, section)) : canUseSection(user, item.section))
    && (!item.feature || hasFeatureAccess(user, item.feature))
  );
  const entries = canAddEntries(user) ? ENTRIES.filter(allowed) : [];
  const lists = LISTS.filter(allowed);

  const openEntry = (stateKey) => {
    navigate('/', { replace: true, state: { ...(location.state || {}), [stateKey]: true } });
  };

  return (
    <div className="page-fade-in max-w-5xl space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
      <div>
        <h1 className="page-title">Hello, {user?.name || 'Staff'}</h1>
        <p className="page-subtitle">
          {user?.ownerName ? `${user.ownerName} · ` : ''}You can see {historyText(user?.historyLimitDays)}{SEE_TEXT[user?.seeEntriesOf] || ''}
        </p>
      </div>

      {entries.length > 0 && (
        <section className="panel overflow-hidden">
          <div className="panel-header">
            <h2 className="text-sm font-bold text-slate-900">New Entry</h2>
            <p className="text-xs text-slate-500">Every entry you add is saved with your name</p>
          </div>
          <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-4">
            {entries.map((entry) => {
              const EntryIcon = entry.icon;
              return (
                <button
                  key={entry.stateKey}
                  type="button"
                  onClick={() => openEntry(entry.stateKey)}
                  className="group flex items-center gap-2 rounded-xl bg-white p-2.5 text-left shadow-sm ring-1 ring-slate-100 transition hover:bg-primary-50 hover:shadow-md"
                >
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${entry.tone}`}>
                    <EntryIcon size={18} />
                  </span>
                  <span className="min-w-0 text-sm font-semibold leading-tight text-slate-700 group-hover:text-slate-900">{entry.label}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {lists.length > 0 && <StaffEntries user={user} />}

      {lists.length > 0 ? (
        <section className="panel">
          <div className="panel-header">
            <h2 className="text-sm font-bold text-slate-900">Full Lists</h2>
            <p className="text-xs text-slate-500">Each kind of entry on its own page, with search and filters</p>
          </div>
          <ul className="divide-y divide-slate-100">
            {lists.map((list) => {
              const ListIcon = list.icon;
              return (
                <li key={list.to}>
                  <button type="button" onClick={() => navigate(list.to)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 md:px-5">
                    <ListIcon size={18} className="shrink-0 text-slate-400" />
                    <span className="flex-1 text-sm font-semibold text-slate-800">{list.label}</span>
                    <ChevronRight size={16} className="shrink-0 text-slate-300" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <section className="card flex items-center gap-3">
          <CalendarClock size={20} className="shrink-0 text-slate-400" />
          <p className="text-sm text-slate-600">Nothing has been given to your login yet. Ask the owner to switch on the parts you work on.</p>
        </section>
      )}
    </div>
  );
}
