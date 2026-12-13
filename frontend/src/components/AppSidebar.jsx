import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  LayoutDashboard, Activity, ChartNoAxesCombined, Mountain, FileText, Wallet,
  IdCard, ChartColumn, Users, Boxes, Truck, Landmark, Tags,
  Settings, X, ShoppingCart, Warehouse, Package, Scale, FolderOpen, Gem, FileSignature, Factory
} from 'lucide-react';
import Logo from './Logo';
import { canUseSection, isStaff } from '../utils/staffAccess';
import { hasFeatureAccess } from '../utils/featureAccess';

const navGroups = [
  {
    label: 'Overview',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
      { to: '/activity', icon: Activity, label: 'Activity Center', ownerOnly: true },
      { to: '/analytics', icon: ChartNoAxesCombined, label: 'Analytics', ownerOnly: true },
    ]
  },
  {
    label: 'Operations',
    items: [
      { to: '/weighbridge', icon: Scale, label: 'Weighbridge', anySection: ['sales', 'boulder'], feature: 'weighbridge' },
      { to: '/plant-operations', icon: Factory, label: 'Plant Operations', section: 'plantOps' },
      { to: '/reports/boulder-ledger', icon: Mountain, label: 'Boulder', section: 'boulder' },
      { to: '/dump-boulder', icon: Warehouse, label: 'Dump Boulder', section: 'boulder' },
      { to: '/reports/sales-report', icon: FileText, label: 'Sales', section: 'sales' },
      { to: '/reports/purchase-report', icon: ShoppingCart, label: 'Purchases', section: 'purchases' },
      { to: '/reports/expense-report', icon: Wallet, label: 'Expenses', section: 'expenses' },
      { to: '/inventory', icon: Package, label: 'Inventory', section: 'materialUsed' },
      { to: '/payroll', icon: IdCard, label: 'Payroll', ownerOnly: true },
    ]
  },
  {
    label: 'Reports',
    // Every ledger and report (Money Received, Money Paid, Material Used, Meter Reading ...) is listed on the
    // Reports page; any /reports/... page, and the pages in alsoActiveOn, keep this item active.
    // Staff see it when they have any part that has a report; the page shows them only those reports.
    items: [
      {
        to: '/reports',
        icon: ChartColumn,
        label: 'Reports',
        anySection: ['boulder', 'sales', 'purchases', 'receipts', 'payments', 'expenses', 'materialUsed', 'meterReadings', 'plantOps'],
        alsoActiveOn: ['/meter-readings'],
      },
    ]
  },
  {
    label: 'Masters',
    items: [
      { to: '/party', icon: Users, label: 'Party', section: 'masters' },
      { to: '/stock', icon: Boxes, label: 'Stock Items', section: 'masters' },
      { to: '/material-types', icon: Gem, label: 'Material Types', section: 'masters' },
      { to: '/vehicle', icon: Truck, label: 'Vehicles', section: 'masters' },
      { to: '/accounts', icon: Landmark, label: 'Cash & Bank', ownerOnly: true },
      { to: '/expense-types', icon: Tags, label: 'Expense Types', section: 'masters' },
    ]
  },
  {
    label: 'Quotation & Documents',
    items: [
      { to: '/quotation', icon: FileSignature, label: 'Quotation', section: 'sales' },
      { to: '/documents', icon: FolderOpen, label: 'Documents', section: 'masters' },
    ]
  }
];

const SETTINGS_PATH = '/settings';
const NAV_PATHS = [...navGroups.flatMap((group) => group.items.map((item) => item.to)), SETTINGS_PATH];

const matchesPath = (pathname, path) => (
  path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)
);

// Pages reached from another item's page (e.g. Meter Reading, opened from Reports) keep that item active
const ALSO_ACTIVE = navGroups.flatMap((group) => group.items.flatMap((item) => (
  (item.alsoActiveOn || []).map((path) => ({ path, to: item.to }))
)));

// Several entries share a prefix (/reports and /reports/sales-report), so only the longest match is active.
const getActivePath = (pathname) => {
  const direct = NAV_PATHS
    .filter((path) => matchesPath(pathname, path))
    .sort((a, b) => b.length - a.length)[0];
  return direct || ALSO_ACTIVE.find((entry) => matchesPath(pathname, entry.path))?.to;
};

const NavItem = ({ to, icon: Icon, label, isActive }) => (
  <Link
    to={to}
    className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition-all duration-200 ${
      isActive
        ? 'bg-primary-600 text-white shadow-md shadow-primary-600/25'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`}
  >
    <span
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
        isActive
          ? 'bg-white/20 text-white'
          : 'bg-slate-100 text-slate-500 group-hover:bg-white group-hover:text-primary-600'
      }`}
    >
      <Icon size={18} />
    </span>
    <span className="truncate">{label}</span>
  </Link>
);

export default function AppSidebar({ mobileOpen = false, onClose }) {
  const { user } = useAuth();
  const location = useLocation();
  const activePath = getActivePath(location.pathname);
  // Staff see only the parts given to their login
  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => (
        (!item.feature || hasFeatureAccess(user, item.feature))
        && (!isStaff(user) || (
          !item.ownerOnly
          && (!item.section || canUseSection(user, item.section))
          && (!item.anySection || item.anySection.some((section) => canUseSection(user, section)))
        ))
      )),
    }))
    .filter((group) => group.items.length > 0);

  // Close the mobile drawer after navigating
  useEffect(() => {
    onClose?.();
  }, [location.pathname, onClose]);

  // While the mobile drawer is open: Esc closes it and the page behind stops scrolling
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // Pages listen for Esc on window to leave the page; keep this press for the drawer only.
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileOpen, onClose]);

  const content = (
    <div className="relative flex h-full flex-col">
      {/* Logo */}
      <div className="flex-none px-4 pb-4 pt-5">
        <div className="flex items-center justify-center">
          <Link to="/" className="flex items-center justify-center">
            <Logo subtitle={user?.companyName || 'Crusher Management'} />
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="absolute right-3 top-4 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 lg:hidden"
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      <div className="mx-5 h-px bg-slate-200" />

      {/* Nav */}
      <div className="scrollbar-hide flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">{group.label}</p>
            <nav className="space-y-1">
              {group.items.map((item) => (
                <NavItem key={item.to} to={item.to} icon={item.icon} label={item.label} isActive={item.to === activePath} />
              ))}
            </nav>
          </div>
        ))}
      </div>

      {/* Settings */}
      <div className="flex-none border-t border-slate-200 p-3">
        <NavItem to={SETTINGS_PATH} icon={Settings} label="Settings" isActive={activePath === SETTINGS_PATH} />
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop: fixed sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] flex-col border-r border-slate-200 bg-white lg:flex">
        {content}
      </aside>

      {/* Mobile: slide-in drawer. z-[60] (not z-50) so the popup shortcut checks don't mistake it for an open popup. */}
      <div className={`fixed inset-0 z-[60] lg:hidden ${mobileOpen ? '' : 'pointer-events-none'}`} aria-hidden={!mobileOpen}>
        <div
          className={`absolute inset-0 bg-slate-900/50 transition-opacity duration-200 ${mobileOpen ? 'opacity-100' : 'opacity-0'}`}
          onClick={onClose}
        />
        <aside
          className={`absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw] flex-col bg-white shadow-2xl transition-transform duration-200 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
        >
          {content}
        </aside>
      </div>
    </>
  );
}
