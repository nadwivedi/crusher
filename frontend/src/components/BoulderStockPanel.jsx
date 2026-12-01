import { useEffect, useState } from 'react';
import { Flag, Pencil } from 'lucide-react';
import apiClient from '../utils/api';
import OpeningStockPopup from './OpeningStockPopup';

const tons = (kg) => `${(Number(kg || 0) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} T`;
const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

// One line of the calculation: sign, what it is, a short note, the tons
function Line({ sign, label, note, value, strong = false, tone = 'text-slate-800' }) {
  return (
    <div className={`flex items-center gap-3 px-4 py-2.5 md:px-5 ${strong ? 'bg-slate-50' : ''}`}>
      <span className="w-4 shrink-0 text-center text-base font-black text-slate-400">{sign}</span>
      <div className="min-w-0 flex-1">
        <p className={`text-sm ${strong ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'}`}>{label}</p>
        {note && <p className="truncate text-[11px] text-slate-400" title={note}>{note}</p>}
      </div>
      <p className={`shrink-0 whitespace-nowrap ${strong ? 'text-lg font-black md:text-xl' : 'text-base font-bold'} ${tone}`}>{value}</p>
    </div>
  );
}

/**
 * Boulder page (owner): the boulder left at the site, shown once the opening boulder is set.
 * Opening + Boulder Crushed (lifetime, since the opening date) = Total; Total − Sales (tons) = Boulder Left.
 * reloadKey: change it to load again (after an entry is added or changed).
 */
export default function BoulderStockPanel({ reloadKey }) {
  const [stock, setStock] = useState(null);
  const [error, setError] = useState('');
  const [showOpening, setShowOpening] = useState(false);
  const [ownKey, setOwnKey] = useState(0);

  useEffect(() => {
    let live = true;
    apiClient.get('/boulders/stock')
      .then((response) => {
        if (!live) return;
        setStock(response);
        setError('');
      })
      .catch((err) => live && setError(err.message || 'Could not load the boulder stock'));
    return () => { live = false; };
  }, [reloadKey, ownKey]);

  if (error) return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700">{error}</div>;
  if (!stock) return null;

  const opening = stock.opening?.weight > 0 ? stock.opening : null;
  const left = Number(stock.balance || 0);
  const popup = showOpening && (
    <OpeningStockPopup
      endpoint="/boulders/opening"
      title="Opening Boulder"
      subtitle="All the boulder at the site when you started using the software"
      hint="Current stock starts from this on this date: boulder crushed adds to it, material sold takes from it."
      weightLabel="Opening boulder (ton)"
      opening={opening}
      onClose={() => setShowOpening(false)}
      onSaved={() => { setShowOpening(false); setOwnKey((key) => key + 1); }}
    />
  );

  // No opening yet: no stock figures, only the way to set it
  if (!opening) {
    return (
      <section className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-5">
        {popup}
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Current Boulder Stock</h2>
          <p className="text-xs text-slate-500">Enter the opening boulder (the tons you had when you started the software) to see the current stock.</p>
        </div>
        <button type="button" className="btn-primary btn-sm shrink-0" onClick={() => setShowOpening(true)}>
          <Flag size={14} /> Set Opening Boulder
        </button>
      </section>
    );
  }

  const since = formatDate(opening.date);
  return (
    <section className="panel overflow-hidden">
      {popup}
      <div className="panel-header flex flex-wrap items-center justify-between gap-2 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Current Boulder Stock</h2>
          <p className="text-xs text-slate-500">As on today · counted from {since}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => setShowOpening(true)}>
          <Pencil size={14} /> Change Opening
        </button>
      </div>
      <div className="divide-y divide-slate-100">
        <Line sign="" label="Opening Boulder" note={`On ${since}${opening.notes ? ` · ${opening.notes}` : ''}`} value={tons(opening.weight)} />
        <Line
          sign="+"
          label="Boulder Crushed (lifetime)"
          note={`Boulder entries ${tons(stock.crushedFromBoulder)} · Dump to hopper ${tons(stock.crushedFromDump)}`}
          value={tons(stock.crushed)}
          tone="text-emerald-700"
        />
        <Line sign="=" label="Total Boulder" note="Opening + crushed" value={tons(stock.total)} strong />
        <Line
          sign="−"
          label="Sales"
          note={`${Number(stock.salesCount || 0).toLocaleString('en-IN')} sales since ${since}`}
          value={tons(stock.sold)}
          tone="text-blue-700"
        />
        <Line
          sign="="
          label="Boulder Left"
          note={left < 0 ? 'More sold than total boulder: check the opening' : 'Total boulder − sales'}
          value={tons(left)}
          strong
          tone={left < 0 ? 'text-rose-600' : 'text-amber-700'}
        />
      </div>
      {stock.unweighedSales > 0 && (
        <p className="border-t border-slate-100 bg-amber-50/60 px-4 py-2 text-[11px] text-amber-800 md:px-5">
          {stock.unweighedSales} sale{stock.unweighedSales === 1 ? ' was' : 's were'} billed by cft without a weight, so {stock.unweighedSales === 1 ? 'it is' : 'they are'} not counted in Sales.
        </p>
      )}
    </section>
  );
}
