import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getMaterialOptions } from '../utils/materials';
import { getPartyMaterialRate } from '../utils/partyRates';
import { describePerson } from '../utils/staffAccess';
import FormPopup from './FormPopup';
import FormSection from './FormSection';
import Segmented from './Segmented';

const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;
const fmtMoney = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtQty = (value) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const fmtDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '-';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
};

// A sale's total at a new rate, the way the server works it out: material + royalty, GST on those two, plus transport charged
const totalAtRate = (sale, rate) => {
  const material = Number(sale.qty || 0) * rate;
  const royalty = sale.isRoyalty ? Number(sale.royaltyAmount || 0) : 0;
  const gst = sale.isGst ? round2((material + royalty) * Number(sale.gstRate || 0) / 100) : 0;
  const transport = sale.transportMode && sale.transportMode !== 'party' ? Number(sale.transportCharge || 0) : 0;
  return round2(material + royalty + gst + transport);
};

const MODES = [
  { key: 'per_ton', label: 'Per Ton', unit: 'ton', qtyUnit: 'T' },
  { key: 'per_cubic_meter', label: 'Per Cft', unit: 'cft', qtyUnit: 'cft' }
];

/**
 * Party page (owner): put one rate on many sales of the party at once. Staff enter the quantity; the owner prices them here.
 * Filter by material, "no rate yet" and dates, tick the sales, type the rate and apply.
 */
export default function BulkRatePopup({ party, onClose, onSaved }) {
  const { user } = useAuth();
  const [noRate, setNoRate] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [material, setMaterial] = useState('');
  const [mode, setMode] = useState('per_ton');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState(() => new Set());
  const [rate, setRate] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    apiClient.get('/sales/rate-entries', { params: { partyId: party._id, noRate: noRate ? 1 : undefined, from: from || undefined, to: to || undefined } })
      .then((response) => {
        if (!live) return;
        setRows(Array.isArray(response) ? response : []);
        setError('');
      })
      .catch((err) => live && setError(err.message || 'Could not load the sales'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [party._id, noRate, from, to, reloadKey]);

  // Only one way of pricing at a time: a rate per ton and a rate per cft are different numbers
  const modes = MODES.filter((item) => rows.some((row) => (row.pricingMode || 'per_ton') === item.key));
  const activeMode = modes.some((item) => item.key === mode) ? mode : (modes[0]?.key || 'per_ton');
  const modeInfo = MODES.find((item) => item.key === activeMode);
  const ofMode = rows.filter((row) => (row.pricingMode || 'per_ton') === activeMode);

  // Material chips: the materials this party's sales have, with how many
  const labelOf = useMemo(() => {
    const options = getMaterialOptions(user);
    return (value) => options.find((item) => item.value === String(value || '').toLowerCase())?.label || String(value || '-').toUpperCase();
  }, [user]);
  const materials = useMemo(() => {
    const counts = new Map();
    ofMode.forEach((row) => {
      const key = String(row.stoneSize || '').toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  }, [ofMode]);
  const activeMaterial = materials.some((item) => item.value === material) ? material : '';
  const shown = ofMode.filter((row) => !activeMaterial || String(row.stoneSize || '').toLowerCase() === activeMaterial);
  const selectable = shown.filter((row) => !row.locked);
  const picked = shown.filter((row) => selected.has(String(row._id)));
  const allPicked = selectable.length > 0 && selectable.every((row) => selected.has(String(row._id)));

  const numericRate = rate === '' ? null : Number(rate);
  const rateValid = numericRate !== null && Number.isFinite(numericRate) && numericRate >= 0;
  const pickedQty = picked.reduce((sum, row) => sum + Number(row.qty || 0), 0);
  const oldTotal = picked.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0);
  const newTotal = rateValid ? picked.reduce((sum, row) => sum + totalAtRate(row, numericRate), 0) : null;

  // The party's own rate for the material, as a start
  const partyRate = activeMaterial ? getPartyMaterialRate(party, activeMaterial, activeMode) : 0;

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected((prev) => {
    const next = new Set(prev);
    selectable.forEach((row) => (allPicked ? next.delete(String(row._id)) : next.add(String(row._id))));
    return next;
  });
  const chooseMaterial = (value) => {
    setMaterial(value);
    setSelected(new Set());
  };

  const handleSubmit = async () => {
    if (!picked.length) {
      toast.error('Tick the sales to put the rate on');
      return;
    }
    if (!rateValid) {
      toast.error('Enter the rate');
      return;
    }
    if (!window.confirm(`Set rate ₹${numericRate} per ${modeInfo.unit} on ${picked.length} sale${picked.length === 1 ? '' : 's'}? New total ${fmtMoney(newTotal)}.`)) return;
    setSaving(true);
    try {
      const response = await apiClient.post('/sales/bulk-rate', { ids: picked.map((row) => row._id), rate: numericRate });
      const skipped = response?.skipped?.length || 0;
      toast.success(`Rate set on ${response?.updated || 0} sale${response?.updated === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}`);
      setSelected(new Set());
      setRate('');
      setReloadKey((key) => key + 1);
      onSaved?.();
    } catch (err) {
      toast.error(err.message || 'Could not set the rate');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormPopup
      title={`Bulk Rate · ${party?.name || 'Party'}`}
      subtitle="Tick the sales your staff entered and put the rate on all of them at once. Totals and paid / credit work out again."
      maxWidth="max-w-5xl"
      submitLabel={saving ? 'Saving…' : picked.length ? `Set Rate on ${picked.length}` : 'Set Rate'}
      submitDisabled={saving || !picked.length || !rateValid}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <FormSection number={1} title="Find Sales" tone="blue">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={noRate} onChange={(event) => { setNoRate(event.target.checked); setSelected(new Set()); }} className="accent-primary-600" />
            Only sales without a rate
          </label>
          <div>
            <label className="label" htmlFor="bulk-from">From</label>
            <input id="bulk-from" type="date" className="input" value={from} max={to || undefined} onChange={(event) => { setFrom(event.target.value); setSelected(new Set()); }} />
          </div>
          <div>
            <label className="label" htmlFor="bulk-to">To</label>
            <input id="bulk-to" type="date" className="input" value={to} min={from || undefined} onChange={(event) => { setTo(event.target.value); setSelected(new Set()); }} />
          </div>
          {modes.length > 1 && (
            <div>
              <span className="label">Priced</span>
              <Segmented options={modes} value={activeMode} onChange={(key) => { setMode(key); setMaterial(''); setSelected(new Set()); }} />
            </div>
          )}
        </div>
        {materials.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => chooseMaterial('')} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${!activeMaterial ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'}`}>
              All materials ({ofMode.length})
            </button>
            {materials.map((item) => (
              <button key={item.value} type="button" onClick={() => chooseMaterial(item.value)} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${activeMaterial === item.value ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'}`}>
                {labelOf(item.value)} ({item.count})
              </button>
            ))}
          </div>
        )}
      </FormSection>

      <FormSection number={2} title="Pick Sales" tone="emerald" hint={shown.length ? `${shown.length} sale${shown.length === 1 ? '' : 's'} shown` : undefined}
        action={(
          <button type="button" className="icon-btn p-1.5 text-slate-500" onClick={() => setReloadKey((key) => key + 1)} aria-label="Refresh" title="Refresh">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        )}
      >
        {error ? (
          <p className="py-6 text-center text-sm text-rose-600">{error}</p>
        ) : loading && !rows.length ? (
          <p className="py-6 text-center text-sm text-slate-400">Loading sales…</p>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">{noRate ? 'No sales without a rate. Untick "Only sales without a rate" to change priced ones.' : 'No sales found for these filters.'}</p>
        ) : (
          <div className={`max-h-[45vh] overflow-auto rounded-lg border border-slate-200 bg-white ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Tick all" checked={allPicked} onChange={toggleAll} className="accent-primary-600" /></th>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Slip No</th>
                  <th className="px-2 py-2">Vehicle</th>
                  <th className="px-2 py-2">Material</th>
                  <th className="px-2 py-2 text-right">Qty</th>
                  <th className="px-2 py-2 text-right">Rate</th>
                  <th className="px-2 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-right">New Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((row) => {
                  const id = String(row._id);
                  const isPicked = selected.has(id);
                  return (
                    <tr key={id} className={`${row.locked ? 'opacity-50' : 'cursor-pointer hover:bg-slate-50'} ${isPicked ? 'bg-primary-50/60' : ''}`} onClick={() => !row.locked && toggle(id)}>
                      <td className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
                        <input type="checkbox" aria-label={`Tick ${row.invoiceNumber || 'sale'}`} checked={isPicked} disabled={Boolean(row.locked)} onChange={() => toggle(id)} className="accent-primary-600" />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-slate-700">{fmtDate(row.saleDate)}</td>
                      <td className="px-2 py-2 font-mono text-xs text-slate-600">
                        {row.invoiceNumber || '-'}
                        {row.createdBy?.kind === 'staff' && <span className="block font-sans text-[10px] text-indigo-600">{describePerson(row.createdBy)}</span>}
                        {row.locked && <span className="block font-sans text-[10px] text-rose-600">{row.locked}</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-slate-700">{row.vehicleNo || '-'}</td>
                      <td className="px-2 py-2 text-slate-700">{labelOf(row.stoneSize)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-slate-700">{fmtQty(row.qty)} {modeInfo.qtyUnit}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">{Number(row.rate) > 0 ? fmtMoney(row.rate) : <span className="badge-orange">No rate</span>}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-slate-700">{fmtMoney(row.totalAmount)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-900">{isPicked && rateValid ? fmtMoney(totalAtRate(row, numericRate)) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <FormSection number={3} title="New Rate" tone="amber" hint="GST, royalty and the transport charged stay as they are on each sale; the total is worked out again. Money already received stays.">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-44">
            <label className="label" htmlFor="bulk-rate">Rate per {modeInfo.unit}</label>
            <input id="bulk-rate" type="number" inputMode="decimal" min="0" step="any" className="input" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="₹" />
          </div>
          {partyRate > 0 && rate === '' && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setRate(String(partyRate))}>Use party rate ₹{partyRate}</button>
          )}
          <div className="min-w-0 flex-1 text-sm text-slate-600">
            {picked.length ? (
              <p>
                <b className="text-slate-900">{picked.length}</b> picked · {fmtQty(pickedQty)} {modeInfo.qtyUnit} · now {fmtMoney(oldTotal)}
                {newTotal !== null && <> → <b className="text-slate-900">{fmtMoney(newTotal)}</b></>}
              </p>
            ) : <p className="text-slate-400">Tick the sales above.</p>}
          </div>
        </div>
      </FormSection>
    </FormPopup>
  );
}
