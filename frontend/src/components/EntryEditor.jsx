import MeterReadingPopup from './MeterReadingPopup';
import Sales from '../pages/Sales/Sales';
import Purchases from '../pages/Purchases/Purchases';
import Receipts from '../pages/Receipts/Receipts';
import Payments from '../pages/Payments/Payments';
import Expenses from '../pages/Expenses/Expenses';
import MaterialUsed from '../pages/MaterialUsed';
import StockAdjustment from '../pages/StockAdjustment';
import BoulderEntry from '../pages/BoulderEntry/BoulderEntry';
import DumpSiteEntry from '../pages/BoulderEntry/DumpSiteEntry';
import DumpToHopper from '../pages/BoulderEntry/DumpToHopper';

// Each kind's own edit form, the same one its page uses
function Editor({ type, record, onDone, onClose }) {
  switch (type) {
    case 'sale': return <Sales modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'purchase': return <Purchases modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'receipt': return <Receipts modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'payment': return <Payments modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'expense': return <Expenses modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'stockAdjustment': return <StockAdjustment modalOnly editRecord={record} onModalFinish={onDone} />;
    case 'materialUsed': return <MaterialUsed modalOnly editEntry={record} onModalFinish={onDone} />;
    case 'boulder': return <BoulderEntry editingEntry={record} onModalFinish={onDone} />;
    case 'dumpIn': return <DumpSiteEntry editingEntry={record} onModalFinish={onDone} />;
    case 'dumpOut': return <DumpToHopper editingEntry={record} onModalFinish={onDone} />;
    case 'meterReading': return <MeterReadingPopup editing={record} onClose={onClose} onSaved={onDone} />;
    default: return null;
  }
}

/**
 * Opens an entry ({ type, record }) in its own edit form. Only the edit popup shows:
 * the rest of a page that renders around its form stays out of sight.
 * onDone: saved or closed (reload the list); onClose: closed without saving where the form tells them apart.
 */
export default function EntryEditor({ editing, onDone, onClose }) {
  if (!editing) return null;
  return (
    <div className="h-0 overflow-hidden">
      <Editor type={editing.type} record={editing.record} onDone={onDone} onClose={onClose} />
    </div>
  );
}
