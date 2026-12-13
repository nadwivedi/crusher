import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, Eye, Pencil, RefreshCw, Search } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import ActivityEntryPopup from '../components/ActivityEntryPopup';
import EntryEditor from '../components/EntryEditor';
import {
  EDITABLE_TYPES, TYPES, dayHeading, daysAgo, fmtMoney, fmtTons, formatDayKey, formatTime, subjectOf, toDateKey, valueText
} from '../utils/activityTypes';
import { describePerson } from '../utils/staffAccess';
import StatCard from '../components/StatCard';
import { TOPIC_IMAGES } from '../utils/topicImages';
import Segmented from '../components/Segmented';

const RANGES = [
  { key: 'today', label: 'Today', get: () => [new Date(), new Date()] },
  { key: 'yesterday', label: 'Yesterday', get: () => [daysAgo(1), daysAgo(1)] },
  { key: 'last7', label: 'Last 7 Days', shortLabel: '7 Days', get: () => [daysAgo(6), new Date()] },
  { key: 'last30', label: 'Last 30 Days', shortLabel: '30 Days', get: () => [daysAgo(29), new Date()] },
  { key: 'custom', label: 'Custom' }
];

export default function ActivityCenter() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rangeKey, setRangeKey] = useState('last7');
  const [range, setRange] = useState(() => ({ from: toDateKey(daysAgo(6)), to: toDateKey(new Date()) }));
  const [custom, setCustom] = useState(range);
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  // "" = everyone, "owner", or "staff:<id>"
  const [person, setPerson] = useState('');
  // The entry open in the details popup, and the one open in its own edit form ({ type, record })
  const [viewItem, setViewItem] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editLoading, setEditLoading] = useState('');

  useEffect(() => {
    let live = true;
    apiClient.get('/reports/activity', { params: { ...range, by: person || undefined } })
      .then((response) => {
        if (!live) return;
        setData(response);
        setError('');
      })
      .catch((err) => live && setError(err.message || 'Failed to load activity'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [range, reloadKey, person]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Escape' || editing) return;
      navigate('/');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, editing]);

  const reload = () => {
    setLoading(true);
    setReloadKey((key) => key + 1);
  };

  // Loads the entry, then opens its own edit form; a locked entry (made by a sale, payroll...) opens its details instead
  const openEdit = async (item) => {
    const key = `${item.type}-${item.id}`;
    setEditLoading(key);
    try {
      const entry = await apiClient.get(`/reports/activity/${item.type}/${item.id}`);
      if (entry.editable && entry.record) {
        setViewItem(null);
        setEditing({ type: item.type, record: entry.record });
      } else {
        setViewItem(item);
      }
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

  const selectRange = (key) => {
    setRangeKey(key);
    const preset = RANGES.find((item) => item.key === key);
    if (preset?.get) {
      const [from, to] = preset.get();
      setLoading(true);
      setRange({ from: toDateKey(from), to: toDateKey(to) });
    } else {
      setCustom(range);
    }
  };

  const customValid = custom.from && custom.to && custom.from <= custom.to;
  const applyCustom = () => {
    if (!customValid) return;
    setLoading(true);
    setRange({ ...custom });
  };

  const items = data?.items || [];
  const people = data?.people || [];
  const choosePerson = (value) => {
    setLoading(true);
    setPerson(value);
  };
  const q = search.trim().toLowerCase();
  const searched = items.filter((item) => !q || `${item.title} ${item.detail} ${TYPES[item.type]?.label}`.toLowerCase().includes(q));
  const visible = searched.filter((item) => !typeFilter || item.type === typeFilter);
  const typeCounts = searched.reduce((acc, item) => ({ ...acc, [item.type]: (acc[item.type] || 0) + 1 }), {});
  // Only the kinds that happened in this period get a filter chip (and the picked one, so it can be cleared)
  const presentTypes = Object.keys(TYPES).filter((type) => typeCounts[type] || type === typeFilter);

  // Group by calendar day, keeping the newest-first order
  const days = [];
  visible.forEach((item) => {
    const key = toDateKey(item.date);
    const last = days[days.length - 1];
    if (last?.key === key) last.items.push(item);
    else days.push({ key, items: [item] });
  });

  const totals = data?.totals || {};
  const periodText = range.from === range.to
    ? formatDayKey(range.from)
    : `${formatDayKey(range.from)} – ${formatDayKey(range.to)}`;

  return (
    <div className="page-fade-in space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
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
      {/* Only the edit popup shows: the rest of a page that renders around its form stays out of sight */}
      {editing && <EntryEditor editing={editing} onDone={finishEdit} onClose={() => setEditing(null)} />}
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Activity Center</h1>
          <p className="page-subtitle">Every entry of the crusher in one place, and who made it · {periodText}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Whose entries: everyone, the owner, or one staff login */}
          {people.length > 1 && (
            <select className="input w-auto py-1.5 text-sm" value={person} onChange={(event) => choosePerson(event.target.value)} aria-label="Entries made by">
              <option value="">Everyone</option>
              {people.map((entry) => (
                <option key={entry.key} value={entry.key}>{entry.kind === 'staff' ? `${entry.name} (Staff)` : entry.name}</option>
              ))}
            </select>
          )}
          <Segmented options={RANGES} value={rangeKey} onChange={selectRange} />
          <button type="button" className="icon-btn" title="Refresh" aria-label="Refresh" onClick={reload}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {rangeKey === 'custom' && (
        <div className="panel flex flex-wrap items-end gap-3 p-3 md:p-4">
          <div>
            <label className="label">From</label>
            <input type="date" className="input" value={custom.from} max={custom.to || undefined}
              onChange={(event) => setCustom({ ...custom, from: event.target.value })} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="date" className="input" value={custom.to} min={custom.from || undefined}
              onChange={(event) => setCustom({ ...custom, to: event.target.value })} />
          </div>
          <button type="button" className="btn-primary" onClick={applyCustom} disabled={!customValid}>Apply</button>
          {!customValid && <p className="pb-2 text-xs font-medium text-rose-600">"From" date must be on or before "To" date</p>}
        </div>
      )}

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}

      <section className="grid grid-cols-3 gap-2 md:gap-3 xl:grid-cols-5">
        <StatCard compact {...TOPIC_IMAGES.sales} tone="emerald" label="Sales" value={fmtMoney(totals.sales)} hint={totals.salesKg ? fmtTons(totals.salesKg) : undefined} />
        <StatCard compact {...TOPIC_IMAGES.boulder} tone="blue" label="Boulder In" value={fmtTons(totals.boulderKg)} />
        <StatCard compact {...TOPIC_IMAGES.received} tone="teal" label="Money Received" value={fmtMoney(totals.received)} />
        <StatCard compact {...TOPIC_IMAGES.paid} tone="rose" label="Money Paid" value={fmtMoney(totals.paid)} hint={totals.purchases ? `Purchases ${fmtMoney(totals.purchases)}` : undefined} />
        <StatCard compact {...TOPIC_IMAGES.expense} tone="amber" label="Expenses" value={fmtMoney(totals.expenses)} />
      </section>

      <section className="panel">
        <div className="panel-header">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="scrollbar-hide flex gap-2 overflow-x-auto">
              {['', ...presentTypes].map((type) => {
                const active = typeFilter === type;
                const count = type ? typeCounts[type] || 0 : searched.length;
                return (
                  <button
                    key={type || 'all'}
                    type="button"
                    onClick={() => setTypeFilter(type)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${active ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}
                  >
                    {type ? TYPES[type].label : 'All'}{' '}
                    <span className={active ? 'text-slate-300' : 'text-slate-400'}>{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="relative lg:w-64 lg:shrink-0">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search party, vehicle, item..." />
            </div>
          </div>
        </div>

        {loading && !data ? (
          <div className="flex flex-col items-center gap-3 py-16">
            <div className="h-9 w-9 animate-spin rounded-full border-4 border-primary-600 border-r-transparent" />
            <p className="text-sm text-slate-400">Loading activity…</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Activity size={22} />
            </span>
            <p className="text-sm font-semibold text-slate-800">No activity found</p>
            <p className="max-w-md text-xs text-slate-500">{q || typeFilter ? 'Try a different search or filter.' : 'Nothing was recorded in this period.'}</p>
          </div>
        ) : (
          <div className={`transition-opacity ${loading ? 'pointer-events-none opacity-50' : ''}`}>
            {days.map((day) => (
              <div key={day.key}>
                <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 md:px-5">
                  {dayHeading(day.key)}
                  <span className="ml-2 font-medium normal-case tracking-normal text-slate-400">{day.items.length} {day.items.length === 1 ? 'entry' : 'entries'}</span>
                </p>
                <ul className="divide-y divide-slate-100">
                  {day.items.map((item) => {
                    const type = TYPES[item.type];
                    const TypeIcon = type.icon;
                    const subject = subjectOf(item);
                    const rowKey = `${item.type}-${item.id}`;
                    return (
                      <li key={rowKey} className="group flex cursor-pointer items-center gap-3 py-3 pl-4 pr-2 transition hover:bg-slate-50 md:pl-5 md:pr-3" onClick={() => setViewItem(item)}>
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${type.tile}`}>
                          <TypeIcon size={18} />
                        </span>
                        <div className="min-w-0 flex-1">
                          {/* What was done first, then whose: "Sale (Sharma Construction)", "Meter Reading (CG04 AB 1234)" */}
                          <p className="truncate text-sm text-slate-800">
                            <span className="font-semibold">{type.label}</span>
                            {subject && <span className="font-medium text-slate-500"> ({subject})</span>}
                          </p>
                          <p className="truncate text-xs text-slate-500" title={item.detail}>{item.detail || '—'}</p>
                          {(item.by || item.editedBy) && (
                            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px]">
                              {item.by && (
                                <span className={`font-semibold ${item.by.kind === 'staff' ? 'text-indigo-600' : 'text-slate-500'}`}>
                                  Added by {describePerson(item.by)}
                                </span>
                              )}
                              {item.editedBy && (
                                <span className="text-amber-700" title={item.editedAt ? new Date(item.editedAt).toLocaleString('en-IN') : undefined}>
                                  Edited by {describePerson(item.editedBy)}{item.editedAt ? ` · ${formatTime(item.editedAt)}` : ''}
                                </span>
                              )}
                            </p>
                          )}
                        </div>
                        <div className="shrink-0 text-right">
                          <p className={`whitespace-nowrap text-sm font-bold ${type.value}`}>{valueText(item)}</p>
                          <p className="text-[11px] text-slate-400">{formatTime(item.createdAt)}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-center gap-0.5 md:flex-row" onClick={(event) => event.stopPropagation()}>
                          <button
                            type="button"
                            title="View details"
                            aria-label="View details"
                            className="icon-btn p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-600"
                            onClick={() => setViewItem(item)}
                          >
                            <Eye size={16} />
                          </button>
                          {EDITABLE_TYPES.has(item.type) && (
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
        {items.length > 0 && <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500 md:px-5">Showing {visible.length} of {items.length} entries</p>}
      </section>
    </div>
  );
}
