import { useNavigate } from 'react-router-dom';
import { ArrowLeft, BellRing, CheckCircle2, FileText, Lock, MessageCircle, ReceiptText } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

// CrusherBook support on WhatsApp; the admin connects the account's WhatsApp
const ADMIN_WHATSAPP = '916264682508';

// What WhatsApp does for the account once the admin connects it. Shown here only: nothing is sent from this page.
const FEATURES = [
  {
    icon: BellRing,
    title: 'Reminder of Dues',
    text: 'Parties with a pending balance get a polite WhatsApp reminder of what they owe, with the amount due.',
    points: ['Due amount of each party', 'Sent on a schedule you choose', 'Stops once the dues are cleared'],
    sample: 'Dear Sharma Constructions, your pending balance with us is Rs 45,000. Kindly clear it at the earliest.',
    tone: 'amber'
  },
  {
    icon: ReceiptText,
    title: 'Automated Invoice to Party',
    text: 'As soon as a sale is saved, its invoice is sent to the party on WhatsApp by itself.',
    points: ['Invoice PDF on every sale', 'Material, vehicle, quantity and amount', 'No need to send it by hand'],
    sample: 'Invoice INV-0125: 20MM, 18.5 ton, vehicle CG04 AB 1234. Amount Rs 11,100. Thank you for your order.',
    tone: 'sky'
  },
  {
    icon: FileText,
    title: 'Automated Statement to Party',
    text: 'Each party gets its account statement on WhatsApp, every month or on the days you pick.',
    points: ['Statement PDF with all entries', 'Opening and closing balance', 'Monthly or on chosen dates'],
    sample: 'Your account statement for November 2026 is attached. Closing balance: Rs 45,000 Dr.',
    tone: 'violet'
  }
];

const TONES = {
  amber: { icon: 'bg-amber-100 text-amber-600', check: 'text-amber-500', bubble: 'border-amber-100' },
  sky: { icon: 'bg-sky-100 text-sky-600', check: 'text-sky-500', bubble: 'border-sky-100' },
  violet: { icon: 'bg-violet-100 text-violet-600', check: 'text-violet-500', bubble: 'border-violet-100' }
};

export default function WhatsApp() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const message = `Hi, please connect WhatsApp for my CrusherBook account${user?.name ? ` (${user.name}${user.mobile ? `, ${user.mobile}` : ''})` : ''}.`;
  const contactUrl = `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(message)}`;

  const contactButton = (wide = false) => (
    <a
      href={contactUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-700/20 transition hover:bg-emerald-700 ${wide ? 'w-full sm:w-auto' : ''}`}
    >
      <MessageCircle size={18} /> Contact Admin to Connect WhatsApp
    </a>
  );

  return (
    <div className="page-fade-in max-w-5xl space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
      <div className="flex items-center gap-3">
        <button type="button" className="icon-btn" onClick={() => navigate('/settings')} aria-label="Back to settings" title="Back to settings">
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1 className="page-title">WhatsApp</h1>
          <p className="page-subtitle">Send reminders, invoices and statements to parties on WhatsApp</p>
        </div>
      </div>

      {/* Connection status */}
      <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-700 p-5 text-white shadow-lg shadow-emerald-700/20 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 ring-1 ring-white/25">
              <MessageCircle size={26} />
            </span>
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300" /> Not connected
              </span>
              <h2 className="mt-1.5 text-lg font-bold sm:text-xl">Connect WhatsApp to your account</h2>
              <p className="mt-0.5 text-sm text-white/85">
                The admin connects your business WhatsApp number. Then the features below start working for your parties.
              </p>
            </div>
          </div>
          <a
            href={contactUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-emerald-700 shadow-sm transition hover:bg-emerald-50"
          >
            <MessageCircle size={18} /> Contact Admin
          </a>
        </div>
      </section>

      {/* The features */}
      <div>
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-500">What you get with WhatsApp</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text, points, sample, tone }) => (
            <section key={title} className="card flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${TONES[tone].icon}`}>
                  <Icon size={22} />
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
                  <Lock size={11} /> Needs connection
                </span>
              </div>
              <h3 className="mt-3 text-base font-bold text-slate-800">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{text}</p>
              <ul className="mt-3 space-y-1.5">
                {points.map((point) => (
                  <li key={point} className="flex items-start gap-2 text-sm text-slate-700">
                    <CheckCircle2 size={16} className={`mt-0.5 shrink-0 ${TONES[tone].check}`} /> {point}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-4">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Example message</p>
                <div className={`rounded-xl rounded-tl-sm border bg-emerald-50/60 px-3 py-2 text-xs leading-relaxed text-slate-700 ${TONES[tone].bubble}`}>
                  {sample}
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>

      {/* Contact admin */}
      <section className="card flex flex-col items-center gap-3 py-8 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
          <MessageCircle size={28} />
        </span>
        <div>
          <h2 className="text-base font-bold text-slate-800">Want these features?</h2>
          <p className="mt-1 text-sm text-slate-500">Message the admin on WhatsApp to connect your account.</p>
        </div>
        {contactButton(true)}
      </section>
    </div>
  );
}
