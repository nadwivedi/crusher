import { useEffect, useState } from 'react';
import { Flag, Mountain, Pencil, ShoppingBag, Warehouse } from 'lucide-react';
import apiClient from '../utils/api';
import OpeningStockPopup from './OpeningStockPopup';

const tons = (kg) => `${(Number(kg || 0) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} T`;
const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/**
 * Boulder page (owner): all the boulder at the site as on today.
 * Opening boulder (set once, when the software was started) + boulder that came in since − material sold since = boulder left.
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
  const since = opening ? ` since ${formatDate(opening.date)}` : '';
  const left = Number(stock.balance || 0);
  const cells = [
    { icon: Flag, label: 'Opening Boulder', value: opening ? tons(opening.weight) : 'Not set', hint: opening ? `On ${formatDate(opening.date)}` : 'Set it once, when you start', tone: 'text-slate-800' },
    { icon: Mountain, label: '+ Boulder In', value: tons(stock.received), hint: `Boulder entries ${tons(stock.receivedFromBoulder)} · Dump ${tons(stock.receivedOnDump)}`, tone: 'text-emerald-700' },
    { icon: ShoppingBag, label: '− Material Sold', value: tons(stock.sold), hint: `${Number(stock.salesCount || 0).toLocaleString('en-IN')} sales${since}`, tone: 'text-blue-700' },
    { icon: Warehouse, label: '= Boulder Left', value: tons(left), hint: left < 0 ? 'More sold than boulder: check the opening' : 'At the site now', tone: left < 0 ? 'text-rose-600' : 'text-amber-700' }
  ];

  return (
    <section className="panel overflow-hidden">
      {showOpening && (
        <OpeningStockPopup
          endpoint="/boulders/opening"
          title="Opening Boulder"
          subtitle="All the boulder at the site (crusher and dump) when you started using the software"
          hint="Boulder Stock starts from this on this date: boulder that comes in adds to it, material sold takes from it."
          weightLabel="Boulder at the site (ton)"
          opening={opening}
          onClose={() => setShowOpening(false)}
          onSaved={() => { setShowOpening(false); setOwnKey((key) => key + 1); }}
        />
      )}
      <div className="panel-header flex flex-wrap items-center justify-between gap-2 py-2.5">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Boulder Stock</h2>
          <p className="text-xs text-slate-500">As on today{since}: opening + boulder in − material sold</p>
        </div>
        <button type="button" className="btn-secondary btn-sm shrink-0" onClick={() => setShowOpening(true)}>
          {opening ? <Pencil size={14} /> : <Flag size={14} className="text-amber-600" />} {opening ? 'Change Opening' : 'Set Opening Boulder'}
        </button>
      </div>
      <div className="grid grid-cols-2 divide-slate-100 lg:grid-cols-4 lg:divide-x">
        {cells.map((cell) => {
          const CellIcon = cell.icon;
          return (
            <div key={cell.label} className="min-w-0 border-b border-slate-100 px-4 py-3 lg:border-b-0">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><CellIcon size={13} /> {cell.label}</p>
              <p className={`mt-0.5 text-lg font-black md:text-xl ${cell.tone}`}>{cell.value}</p>
              <p className="truncate text-[11px] text-slate-400" title={cell.hint}>{cell.hint}</p>
            </div>
          );
        })}
      </div>
      {stock.unweighedSales > 0 && (
        <p className="border-t border-slate-100 bg-amber-50/60 px-4 py-2 text-[11px] text-amber-800">
          {stock.unweighedSales} sale{stock.unweighedSales === 1 ? ' was' : 's were'} billed by cft without a weight, so {stock.unweighedSales === 1 ? 'it is' : 'they are'} not counted in Material Sold.
        </p>
      )}
    </section>
  );
}
