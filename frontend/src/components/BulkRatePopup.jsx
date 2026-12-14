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

const MODES = [
  { key: 'per_ton', label: 'Per Ton', unit: 'ton', qtyUnit: 'T', missing: 'No weight' },
  { key: 'per_cubic_meter', label: 'Per Cft', unit: 'cft', qtyUnit: 'cft', missing: 'No cft' }
];
const modeOf = (key) => MODES.find((item) => item.key === key) || MODES[0];
const basisOf = (row) => row.pricingMode || 'per_ton';

// What a sale is billed on in a basis: its tons (net weight) per ton, its cubic feet per cft
const qtyIn = (row, basis) => Number((basis === 'per_cubic_meter' ? row.cft : row.tons) || 0);

const GST_MODES = [
  { key: 'keep', label: 'Keep as is' },
  { key: 'none', label: 'No GST' },
  { key: 'extra', label: 'GST Extra' },
  { key: 'inclusive', label: 'Rate incl. GST' }
];

// The GST a sale ends up with: as it is now, none, or the chosen GST % (extra or inclusive)
const gstOf = (row, gst) => {
  if (gst.mode === 'none') return { isGst: false, gstRate: 0 };
  if (gst.mode === 'extra' || gst.mode === 'inclusive') return { isGst: true, gstRate: gst.rate };
  return { isGst: Boolean(row.isGst), gstRate: Number(row.gstRate || 0) };
};

// The rate put on the sale: when the rate entered includes GST, the rate without it (as the server rounds it)
const saleRateOf = (rate, gst) => (gst.mode === 'inclusive' ? round2(rate / (1 + gst.rate / 100)) : rate);

// A sale's total at a new rate and basis, the way the server works it out: material + royalty, GST on those two, plus transport charged
const totalAtRate = (row, rate, basis, gst = { mode: 'keep' }) => {
  const material = qtyIn(row, basis) * saleRateOf(rate, gst);
  const royalty = row.isRoyalty ? Number(row.royaltyAmount || 0) : 0;
  const { isGst, gstRate } = gstOf(row, gst);
  const gstAmount = isGst ? round2((material + royalty) * gstRate / 100) : 0;
  const transport = row.transportMode && row.transportMode !== 'party' ? Number(row.transportCharge || 0) : 0;
  return round2(material + royalty + gstAmount + transport);
};

const BILLED_FILTERS = [
  { key: '', label: 'All' },
  { key: 'per_ton', label: 'Billed Per Ton', shortLabel: 'Per Ton' },
  { key: 'per_cubic_meter', label: 'Billed Per Cft', shortLabel: 'Per Cft' }
];

/**
 * Party page (owner): put one rate on many sales of the party at once. Staff enter the quantity; the owner prices them here.
 * Filter by material, "no rate yet", dates and how they are billed now; tick the sales, choose per ton or per cft and the rate.
 * The picked sales are billed on that basis from then on.
 */
export default function BulkRatePopup({ party, onClose, onSaved }) {
  const { user } = useAuth();
  const [noRate, setNoRate] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [material, setMaterial] = useState('');
  const [billed, setBilled] = useState('');
  const [basis, setBasis] = useState('per_ton');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState(() => new Set());
  const [rate, setRate] = useState('');
  const [gstMode, setGstMode] = useState('keep');
  const [gstPct, setGstPct] = useState(String(user?.gstRate ?? 5));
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

  const ofBilled = rows.filter((row) => !billed || basisOf(row) === billed);

  // Material chips: the materials of these sales, with how many
  const labelOf = useMemo(() => {
    const options = getMaterialOptions(user);
    return (value) => options.find((item) => item.value === String(value || '').toLowerCase())?.label || String(value || '-').toUpperCase();
  }, [user]);
  const materials = useMemo(() => {
    const counts = new Map();
    ofBilled.forEach((row) => {
      const key = String(row.stoneSize || '').toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  }, [ofBilled]);
  const activeMaterial = materials.some((item) => item.value === material) ? material : '';
  const shown = ofBilled.filter((row) => !activeMaterial || String(row.stoneSize || '').toLowerCase() === activeMaterial);
  const selectable = shown.filter((row) => !row.locked);
  const picked = shown.filter((row) => selected.has(String(row._id)));
  const allPicked = selectable.length > 0 && selectable.every((row) => selected.has(String(row._id)));

  const basisInfo = modeOf(basis);
  const numericRate = rate === '' ? null : Number(rate);
  const rateValid = numericRate !== null && Number.isFinite(numericRate) && numericRate >= 0;
  const gstAsked = gstMode === 'extra' || gstMode === 'inclusive';
  const numericGst = Number(gstPct);
  const gstValid = !gstAsked || (gstPct !== '' && Number.isFinite(numericGst) && numericGst > 0 && numericGst <= 100);
  const gst = { mode: gstMode, rate: gstAsked ? numericGst : 0 };
  // Picked sales that have a quantity for the chosen basis; the others are skipped
  const usable = picked.filter((row) => qtyIn(row, basis) > 0);
  const missing = picked.length - usable.length;
  const switching = usable.filter((row) => basisOf(row) !== basis).length;
  const pickedQty = usable.reduce((sum, row) => sum + qtyIn(row, basis), 0);
  const oldTotal = usable.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0);
  const newTotal = rateValid && gstValid ? usable.reduce((sum, row) => sum + totalAtRate(row, numericRate, basis, gst), 0) : null;
  // Picked sales whose GST changes: non-GST ones becoming GST, or the other way
  const gstChanging = gstMode === 'keep' ? 0 : usable.filter((row) => Boolean(row.isGst) !== gstOf(row, gst).isGst || (gstAsked && row.isGst && Number(row.gstRate || 0) !== numericGst)).length;

  // The party's own rate for the material in the chosen basis, as a start
  const partyRate = activeMaterial ? getPartyMaterialRate(party, activeMaterial, basis) : 0;

  const clearPicks = () => setSelected(new Set());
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
  const chooseBilled = (key) => {
    setBilled(key);
    // Pricing the per-cft ones: a per-cft rate is the likely choice
    if (key) setBasis(key);
    clearPicks();
  };

  const handleSubmit = async () => {
    if (!picked.length) {
      toast.error('Tick the sales to put the rate on');
      return;
    }
    if (!usable.length) {
      toast.error(`None of the picked sales has ${basis === 'per_cubic_meter' ? 'a cft quantity' : 'a weight'}. Choose the other basis.`);
      return;
    }
    if (!rateValid) {
      toast.error('Enter the rate');
      return;
    }
    if (!gstValid) {
      toast.error('Enter the GST %');
      return;
    }
    const gstLine = gstMode === 'none'
      ? 'No GST on these sales.'
      : gstMode === 'extra'
        ? `GST ${numericGst}% added on top.`
        : gstMode === 'inclusive'
          ? `Rate includes GST ${numericGst}%: rate without GST ₹${saleRateOf(numericRate, gst)} per ${basisInfo.unit}.`
          : '';
    const lines = [
      `Set rate ₹${numericRate} per ${basisInfo.unit} on ${usable.length} sale${usable.length === 1 ? '' : 's'}?`,
      gstLine,
      `New total ${fmtMoney(newTotal)}.`,
      switching ? `${switching} will be billed ${basisInfo.label.toLowerCase()} from now on.` : '',
      missing ? `${missing} skipped: ${basisInfo.missing.toLowerCase()}.` : ''
    ].filter(Boolean);
    if (!window.confirm(lines.join('\n'))) return;
    setSaving(true);
    try {
      const response = await apiClient.post('/sales/bulk-rate', { ids: usable.map((row) => row._id), rate: numericRate, pricingMode: basis, gstMode, gstRate: gstAsked ? numericGst : undefined });
      const skipped = (response?.skipped?.length || 0) + missing;
      toast.success(`Rate set on ${response?.updated || 0} sale${response?.updated === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}`);
      clearPicks();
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
      subtitle="Tick the sales your staff entered, choose per ton or per cft and put the rate on all of them at once."
      maxWidth="max-w-5xl"
      submitLabel={saving ? 'Saving…' : usable.length ? `Set Rate on ${usable.length}` : 'Set Rate'}
      submitDisabled={saving || !usable.length || !rateValid || !gstValid}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <FormSection number={1} title="Find Sales" tone="blue">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={noRate} onChange={(event) => { setNoRate(event.target.checked); clearPicks(); }} className="accent-primary-600" />
            Only sales without a rate
          </label>
          <div>
            <label className="label" htmlFor="bulk-from">From</label>
            <input id="bulk-from" type="date" className="input" value={from} max={to || undefined} onChange={(event) => { setFrom(event.target.value); clearPicks(); }} />
          </div>
          <div>
            <label className="label" htmlFor="bulk-to">To</label>
            <input id="bulk-to" type="date" className="input" value={to} min={from || undefined} onChange={(event) => { setTo(event.target.value); clearPicks(); }} />
          </div>
          <div>
            <span className="label">Billed now</span>
            <Segmented options={BILLED_FILTERS} value={billed} onChange={chooseBilled} />
          </div>
        </div>
        {materials.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => { setMaterial(''); clearPicks(); }} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${!activeMaterial ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'}`}>
              All materials ({ofBilled.length})
            </button>
            {materials.map((item) => (
              <button key={item.value} type="button" onClick={() => { setMaterial(item.value); clearPicks(); }} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${activeMaterial === item.value ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'}`}>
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
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Tick all" checked={allPicked} onChange={toggleAll} className="accent-primary-600" /></th>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Slip No</th>
                  <th className="px-2 py-2">Vehicle</th>
                  <th className="px-2 py-2">Material</th>
                  <th className="px-2 py-2 text-right">Weight / Cft</th>
                  <th className="px-2 py-2 text-right">Rate Now</th>
                  <th className="px-2 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-right">New Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((row) => {
                  const id = String(row._id);
                  const isPicked = selected.has(id);
                  const rowBasis = modeOf(basisOf(row));
                  const hasQty = qtyIn(row, basis) > 0;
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
                      <td className="whitespace-nowrap px-2 py-2 text-right text-slate-700">
                        {row.tons > 0 && <span className={`block ${basis === 'per_ton' ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{fmtQty(row.tons)} T</span>}
                        {row.cft > 0 && <span className={`block ${basis === 'per_cubic_meter' ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{fmtQty(row.cft)} cft</span>}
                        {!(row.tons > 0) && !(row.cft > 0) && <span className="text-slate-400">—</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        {Number(row.rate) > 0
                          ? <span>{fmtMoney(row.rate)}<span className="text-[11px] text-slate-400"> /{rowBasis.qtyUnit}</span></span>
                          : <span className="badge-orange">No rate</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right text-slate-700">
                        {fmtMoney(row.totalAmount)}
                        <span className={`block text-[10px] ${row.isGst ? 'text-emerald-700' : 'text-slate-400'}`}>{row.isGst ? `GST ${Number(row.gstRate || 0)}%` : 'No GST'}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                        {isPicked && !hasQty && <span className="text-xs text-rose-600">{basisInfo.missing}</span>}
                        {isPicked && hasQty && rateValid && gstValid && <span className="text-slate-900">{fmtMoney(totalAtRate(row, numericRate, basis, gst))}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </FormSection>

      <FormSection number={3} title="Sale Basis & Rate" tone="amber" hint="The picked sales are billed on this basis from now on. Royalty and the transport charged stay as they are; GST as you choose below. The total is worked out again. Money already received stays.">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className="label">Bill these sales</span>
            <Segmented options={MODES} value={basis} onChange={setBasis} />
          </div>
          <div className="w-44">
            <label className="label" htmlFor="bulk-rate">Rate per {basisInfo.unit}</label>
            <input id="bulk-rate" type="number" inputMode="decimal" min="0" step="any" className="input" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="₹" />
          </div>
          {partyRate > 0 && rate === '' && (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setRate(String(partyRate))}>Use party rate ₹{partyRate}/{basisInfo.qtyUnit}</button>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className="label">GST on these sales</span>
            <Segmented options={GST_MODES} value={gstMode} onChange={setGstMode} />
          </div>
          {gstAsked && (
            <div className="w-28">
              <label className="label" htmlFor="bulk-gst">GST %</label>
              <input id="bulk-gst" type="number" inputMode="decimal" min="0" max="100" step="any" className="input" value={gstPct} onChange={(event) => setGstPct(event.target.value)} />
            </div>
          )}
        </div>
        {gstMode === 'inclusive' && rateValid && gstValid && numericRate > 0 && (
          <p className="text-xs text-slate-600">₹{numericRate} includes GST {numericGst}%: the sales get rate <b>₹{saleRateOf(numericRate, gst)}</b> per {basisInfo.unit} + GST.</p>
        )}
        <div className="text-sm text-slate-600">
          {picked.length ? (
            <>
              <p>
                <b className="text-slate-900">{usable.length}</b> to price · {fmtQty(pickedQty)} {basisInfo.qtyUnit} · now {fmtMoney(oldTotal)}
                {newTotal !== null && <> → <b className="text-slate-900">{fmtMoney(newTotal)}</b></>}
              </p>
              {switching > 0 && <p className="text-xs text-amber-700">{switching} sale{switching === 1 ? ' is' : 's are'} billed the other way now and will change to {basisInfo.label.toLowerCase()}.</p>}
              {gstChanging > 0 && <p className="text-xs text-amber-700">GST changes on {gstChanging} sale{gstChanging === 1 ? '' : 's'}.</p>}
              {missing > 0 && <p className="text-xs text-rose-600">{missing} picked sale{missing === 1 ? ' has' : 's have'} {basis === 'per_cubic_meter' ? 'no cft' : 'no weight'} and will be skipped.</p>}
            </>
          ) : <p className="text-slate-400">Tick the sales above.</p>}
        </div>
      </FormSection>
    </FormPopup>
  );
}
