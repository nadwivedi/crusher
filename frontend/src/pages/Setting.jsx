import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { useNavigate } from 'react-router-dom';
import { CalendarCheck, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, SlidersHorizontal, CloudSun, Crown, Download, Eye, EyeOff, Languages, LogOut, MessageCircle, Moon, Pencil, Scale, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import EmployeeManagement from '../components/EmployeeManagement';
import FormPopup from '../components/FormPopup';
import { getStoredTheme, setStoredTheme } from '../utils/theme';
import { LANGUAGES } from '../i18n/language';
import { hasFeatureAccess } from '../utils/featureAccess';
import usePwaInstall from '../hooks/usePwaInstall';
import { isAppInstalled } from '../utils/pwaInstall';
import apiClient from '../utils/api';

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', hint: 'Bright white pages', Icon: Sun },
  { value: 'soft', label: 'Soft', hint: 'Off-white grey, easy on the eyes', Icon: CloudSun },
  { value: 'dark', label: 'Dark', hint: 'Dim charcoal grey, not too dark', Icon: Moon }
];

// tonKey / cubicKey are the field names saved in the user's materialRates
const MATERIALS = [
  { label: '10mm', tonKey: 'tenMmRate', cubicKey: 'tenMmRatePerCubicMeter' },
  { label: '20mm', tonKey: 'twentyMmRate', cubicKey: 'twentyMmRatePerCubicMeter' },
  { label: '40mm', tonKey: 'fortyMmRate', cubicKey: 'fortyMmRatePerCubicMeter' },
  { label: '60mm', tonKey: 'sixtyMmRate', cubicKey: 'sixtyMmRatePerCubicMeter' },
  { label: '6mm', tonKey: 'sixMmRate', cubicKey: 'sixMmRatePerCubicMeter' },
  { label: '4mm', tonKey: 'fourMmRate', cubicKey: 'fourMmRatePerCubicMeter' },
  { label: 'WMM', tonKey: 'wmmRate', cubicKey: 'wmmRatePerCubicMeter' },
  { label: 'GSB', tonKey: 'gsbRate', cubicKey: 'gsbRatePerCubicMeter' },
  { label: 'Dust', tonKey: 'dustRate', cubicKey: 'dustRatePerCubicMeter' }
];
const RATE_KEYS = MATERIALS.flatMap((material) => [material.tonKey, material.cubicKey]);

// Empty box instead of 0 for a rate that is not set
const readUserMaterialRates = (user) => Object.fromEntries(
  RATE_KEYS.map((key) => [key, Number(user?.materialRates?.[key] || 0) || ''])
);

// How a new sale starts; saved on the account, so staff sales start the same way
const SALE_TYPE_OPTIONS = [
  { value: 'per_ton', label: 'Per Ton', hint: 'By weight on the weighbridge' },
  { value: 'per_cubic_meter', label: 'Per Cubic Feet', hint: 'By volume of the vehicle' }
];

// Steps to install by hand, for when the browser has not offered (or no longer offers) its install popup
const manualInstallSteps = () => {
  const agent = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIos) {
    return ['Open this page in Safari', 'Tap the Share button (square with an arrow)', 'Tap "Add to Home Screen", then "Add"'];
  }
  if (/Android/i.test(agent)) {
    return ['Open this page in Chrome', 'Tap the ⋮ menu at the top right', 'Tap "Install app" or "Add to Home screen"'];
  }
  return ['Open this page in Chrome or Edge', 'Click the install icon at the right end of the address bar, or open the ⋮ / … menu', 'Choose "Install CrusherBook" (in Edge: Apps → Install this site as an app)'];
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Plan dates are whole days in India time
const dayKey = (value) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const formatPlanDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' })
  : 'Not set');

// Where the owner's plan stands today: { label, badge }
const planStatus = (plan) => {
  if (plan?.type === 'lifetime') return { label: 'Lifetime', badge: 'badge-green' };
  if (!plan?.endAt) return { label: 'End date not set', badge: 'badge-gray' };
  const days = Math.round((new Date(dayKey(plan.endAt)) - new Date(dayKey(Date.now()))) / DAY_MS);
  if (days < 0) return { label: `Expired ${-days} day${days === -1 ? '' : 's'} ago`, badge: 'badge-red' };
  if (days === 0) return { label: 'Expires today', badge: 'badge-orange' };
  if (days <= 30) return { label: `${days} day${days === 1 ? '' : 's'} left`, badge: 'badge-orange' };
  return { label: `${days} days left`, badge: 'badge-green' };
};

function RateInput({ name, value, onChange }) {
  return (
    <input
      type="number"
      min="0"
      step="0.01"
      name={name}
      value={value}
      onChange={onChange}
      placeholder="0"
      className="input text-right font-semibold"
    />
  );
}

// Password box with an eye button to show / hide what was typed
function PasswordInput({ id, label, value, onChange, autoComplete }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className="input pr-10"
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          maxLength={128}
        />
        <button
          type="button"
          onClick={() => setVisible((shown) => !shown)}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-600"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  );
}

const EMPTY_PASSWORD_FORM = { currentPassword: '', newPassword: '', confirmPassword: '' };

// Security: change the password of whoever is signed in (checked against the current one on the server)
function SecuritySection() {
  const [form, setForm] = useState(EMPTY_PASSWORD_FORM);
  const [saving, setSaving] = useState(false);
  const setField = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (!form.currentPassword || !form.newPassword || !form.confirmPassword) {
      toast.error('Fill in all the password fields');
      return;
    }
    if (form.newPassword.length < 6) {
      toast.error('New password must be at least 6 characters');
      return;
    }
    if (form.newPassword !== form.confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }
    setSaving(true);
    try {
      const response = await apiClient.patch('/users/current/password', form);
      toast.success(response?.message || 'Password updated successfully');
      setForm(EMPTY_PASSWORD_FORM);
    } catch (error) {
      toast.error(error?.message || 'Could not update the password');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card">
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><ShieldCheck size={16} /> Security</h2>
      <p className="mt-0.5 text-xs text-slate-500">Change the password you sign in with.</p>
      <form onSubmit={submit} className="mt-3 grid max-w-md gap-3">
        <PasswordInput id="settings-current-password" label="Current Password" value={form.currentPassword} onChange={setField('currentPassword')} autoComplete="current-password" />
        <PasswordInput id="settings-new-password" label="New Password" value={form.newPassword} onChange={setField('newPassword')} autoComplete="new-password" />
        <PasswordInput id="settings-confirm-password" label="Confirm New Password" value={form.confirmPassword} onChange={setField('confirmPassword')} autoComplete="new-password" />
        <p className="text-xs text-slate-500">Use at least 6 characters</p>
        <div>
          <button type="submit" className="btn-primary px-4" disabled={saving}>
            {saving ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>
    </section>
  );
}

export default function Setting() {
  const { user, updateUserSettings, logout, refreshUser, changeLanguage } = useAuth();
  const navigate = useNavigate();
  const [materialRates, setMaterialRates] = useState(() => readUserMaterialRates(user));
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState(getStoredTheme);
  const { installable, install } = usePwaInstall();
  const [installed, setInstalled] = useState(isAppInstalled);
  const [showInstallSteps, setShowInstallSteps] = useState(false);
  // Additional Settings (default sale type, record both, own boulder): closed until opened
  const [showAdditional, setShowAdditional] = useState(false);

  const handleInstallApp = async () => {
    if (!installable) {
      setShowInstallSteps(true);
      return;
    }
    if (await install()) setInstalled(true);
  };

  const defaultPricingMode = user?.defaultPricingMode === 'per_cubic_meter' ? 'per_cubic_meter' : 'per_ton';
  const [savingSaleType, setSavingSaleType] = useState(false);
  const chooseSaleType = async (value) => {
    if (value === defaultPricingMode || savingSaleType) return;
    setSavingSaleType(true);
    try {
      await updateUserSettings({ defaultPricingMode: value });
      toast.success('Default sale type saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save the default sale type');
    } finally {
      setSavingSaleType(false);
    }
  };

  const recordBoth = Boolean(user?.recordBothQuantities);
  const toggleRecordBoth = async () => {
    if (savingSaleType) return;
    setSavingSaleType(true);
    try {
      await updateUserSettings({ recordBothQuantities: !recordBoth });
      toast.success('Saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save');
    } finally {
      setSavingSaleType(false);
    }
  };

  // We manage our own boulder: a new boulder entry starts with supplier N/A
  const ownBoulderDefault = Boolean(user?.ownBoulderDefault);
  const [savingOwnBoulder, setSavingOwnBoulder] = useState(false);
  const toggleOwnBoulder = async () => {
    if (savingOwnBoulder) return;
    setSavingOwnBoulder(true);
    try {
      await updateUserSettings({ ownBoulderDefault: !ownBoulderDefault });
      toast.success('Saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save');
    } finally {
      setSavingOwnBoulder(false);
    }
  };

  // GST % a sale marked as GST sale starts with
  const savedGstRate = Number(user?.gstRate ?? 5);
  const [gstRateInput, setGstRateInput] = useState(String(savedGstRate));
  const [savingGstRate, setSavingGstRate] = useState(false);
  useEffect(() => {
    setGstRateInput(String(savedGstRate));
  }, [savedGstRate]);
  const saveGstRate = async (event) => {
    event.preventDefault();
    const value = Number(gstRateInput);
    if (gstRateInput === '' || !Number.isFinite(value) || value < 0 || value > 100) {
      toast.error('GST rate must be between 0 and 100');
      return;
    }
    if (value === savedGstRate || savingGstRate) return;
    setSavingGstRate(true);
    try {
      await updateUserSettings({ gstRate: value });
      toast.success('GST rate saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save the GST rate');
    } finally {
      setSavingGstRate(false);
    }
  };

  // Business profile (owner): company name, state, and the address and GSTIN printed on every sale invoice
  const savedProfile = {
    name: String(user?.name || ''),
    state: String(user?.state || ''),
    businessAddress: String(user?.businessAddress || ''),
    gstin: String(user?.gstin || '')
  };
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState(savedProfile);
  const [savingProfile, setSavingProfile] = useState(false);
  const openProfileEdit = () => {
    setProfileForm(savedProfile);
    setEditingProfile(true);
  };
  const setProfileField = (field) => (event) => {
    const { value } = event.target;
    setProfileForm((current) => ({ ...current, [field]: field === 'gstin' ? value.toUpperCase() : value }));
  };
  const saveProfile = async (event) => {
    event.preventDefault();
    if (savingProfile) return;
    const payload = {
      name: profileForm.name.trim(),
      state: profileForm.state.trim(),
      businessAddress: profileForm.businessAddress.trim(),
      gstin: profileForm.gstin.trim().toUpperCase()
    };
    if (!payload.name) {
      toast.error('Company name is required');
      return;
    }
    if (payload.gstin && !/^[0-9A-Z]{15}$/.test(payload.gstin)) {
      toast.error('GSTIN must be 15 letters / digits');
      return;
    }
    setSavingProfile(true);
    try {
      await updateUserSettings(payload);
      toast.success('Profile saved');
      setEditingProfile(false);
    } catch (error) {
      toast.error(error?.message || 'Could not save the profile');
    } finally {
      setSavingProfile(false);
    }
  };

  // Royalty per ton a sale with royalty starts with
  const savedRoyaltyRate = Number(user?.royaltyRate ?? 0);
  const [royaltyRateInput, setRoyaltyRateInput] = useState(String(savedRoyaltyRate || ''));
  const [savingRoyaltyRate, setSavingRoyaltyRate] = useState(false);
  useEffect(() => {
    setRoyaltyRateInput(String(savedRoyaltyRate || ''));
  }, [savedRoyaltyRate]);
  const saveRoyaltyRate = async (event) => {
    event.preventDefault();
    const value = royaltyRateInput === '' ? 0 : Number(royaltyRateInput);
    if (!Number.isFinite(value) || value < 0) {
      toast.error('Enter a valid royalty per ton');
      return;
    }
    if (value === savedRoyaltyRate || savingRoyaltyRate) return;
    setSavingRoyaltyRate(true);
    try {
      await updateUserSettings({ royaltyRate: value });
      toast.success('Royalty rate saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save the royalty rate');
    } finally {
      setSavingRoyaltyRate(false);
    }
  };

  const language = user?.language || 'en';
  const chooseLanguage = async (value) => {
    if (value === language) return;
    try {
      await changeLanguage(value);
      toast.success('Language saved');
    } catch (error) {
      toast.error(error?.message || 'Could not save the language');
    }
  };

  const chooseTheme = (value) => {
    setTheme(value);
    setStoredTheme(value);
  };

  useEffect(() => {
    setMaterialRates(readUserMaterialRates(user));
  }, [user]);

  // Fresh account details each time Settings opens, so a plan set by the admin shows without signing in again
  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    const isTypingTarget = (target) => {
      const tagName = target?.tagName?.toLowerCase();
      return tagName === 'input' || tagName === 'textarea' || tagName === 'select' || target?.isContentEditable;
    };

    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      if (isTypingTarget(event.target)) {
        return;
      }

      event.preventDefault();
      navigate('/', { replace: true });
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate]);

  const displayName = String(
    user?.name || user?.companyName || `${user?.firstName || ''} ${user?.lastName || ''}`
  ).trim() || '-';

  const accountDetails = [
    { label: 'Email', value: user?.email },
    { label: 'Phone', value: user?.mobile || user?.phone },
    { label: 'State', value: user?.state || user?.address?.state },
    { label: 'District', value: user?.district },
    ...(user?.role !== 'employee' ? [
      { label: 'GST Number', value: user?.gstin },
      { label: 'Address', value: user?.businessAddress, wide: true }
    ] : [])
  ];

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleMaterialRateChange = (event) => {
    const { name, value } = event.target;
    setMaterialRates((current) => ({ ...current, [name]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateUserSettings({
        materialRates: Object.fromEntries(RATE_KEYS.map((key) => [key, Number(materialRates[key] || 0)]))
      });
      toast.success('Rates saved');
    } catch (error) {
      toast.error(error?.message || 'Failed to save rates');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-fade-in max-w-5xl space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle">Your account, appearance, sale type, material rates and staff logins</p>
      </div>

      {/* Account */}
      <section className="card">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary-700 to-primary-500 text-xl font-bold text-white shadow-lg shadow-primary-700/20">
            {displayName[0].toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-slate-900">{displayName}</h2>
            {user?.role && <span className="badge-green capitalize">{user.role}</span>}
          </div>
          {user?.role !== 'employee' && (
            <button type="button" className="btn-secondary shrink-0" onClick={openProfileEdit}>
              <Pencil size={16} /> Edit
            </button>
          )}
          <button type="button" className="btn-secondary shrink-0 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700" onClick={handleLogout}>
            <LogOut size={16} /> Logout
          </button>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-4 md:grid-cols-4">
          {accountDetails.map((detail) => (
            <div key={detail.label} className={`min-w-0 ${detail.wide ? 'col-span-2' : ''}`}>
              <dt className="text-xs font-medium text-slate-500">{detail.label}</dt>
              <dd className={`mt-0.5 text-sm font-semibold text-slate-800 ${detail.wide ? 'whitespace-pre-line break-words' : 'truncate'}`} title={detail.value || undefined}>{detail.value || '-'}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Edit Profile popup (owner): company name, state, and the address / GSTIN printed on every sale invoice */}
      {editingProfile && (
        <FormPopup
          title="Edit Profile"
          subtitle="The name, address and GSTIN are printed on every sale invoice"
          submitLabel={savingProfile ? 'Saving...' : 'Save'}
          submitDisabled={savingProfile}
          onSubmit={saveProfile}
          onClose={() => { if (!savingProfile) setEditingProfile(false); }}
        >
          <div>
            <label className="label" htmlFor="settings-company-name">Company Name <span className="text-rose-500">*</span></label>
            <input
              id="settings-company-name"
              className="input"
              value={profileForm.name}
              onChange={setProfileField('name')}
              maxLength={100}
              placeholder="e.g. Shree Stone Crusher"
              autoComplete="off"
              autoFocus
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="settings-gstin">GST Number (optional)</label>
            <input
              id="settings-gstin"
              className="input uppercase"
              value={profileForm.gstin}
              onChange={setProfileField('gstin')}
              maxLength={15}
              placeholder="22AAAAA0000A1Z5"
              autoComplete="off"
            />
          </div>
          <div>
            <label className="label" htmlFor="settings-state">State</label>
            <input
              id="settings-state"
              className="input"
              value={profileForm.state}
              onChange={setProfileField('state')}
              maxLength={60}
              placeholder="e.g. Chhattisgarh"
              autoComplete="off"
            />
          </div>
          <div>
            <label className="label" htmlFor="settings-business-address">Address</label>
            <textarea
              id="settings-business-address"
              className="input min-h-[64px]"
              value={profileForm.businessAddress}
              onChange={setProfileField('businessAddress')}
              maxLength={300}
              placeholder="Village, road, tehsil"
            />
          </div>
        </FormPopup>
      )}

      {/* Plan: set by the admin, shown to the owner */}
      {user?.role !== 'employee' && user?.plan && (() => {
        const status = planStatus(user.plan);
        const isLifetime = user.plan.type === 'lifetime';
        return (
          <section className="card">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <Crown size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-slate-900">Your Plan</h2>
                <p className="text-xs text-slate-500">{isLifetime ? 'Lifetime plan' : 'Yearly plan'}</p>
              </div>
              <span className={`${status.badge} shrink-0`}>{status.label}</span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-100 pt-4">
              <div className="min-w-0">
                <dt className="flex items-center gap-1 text-xs font-medium text-slate-500"><CalendarCheck size={13} /> Plan started</dt>
                <dd className="mt-0.5 text-sm font-semibold text-slate-800">{formatPlanDate(user.plan.startAt)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="flex items-center gap-1 text-xs font-medium text-slate-500"><CalendarClock size={13} /> Plan expires</dt>
                <dd className="mt-0.5 text-sm font-semibold text-slate-800">{isLifetime ? 'Lifetime plan (never expires)' : formatPlanDate(user.plan.endAt)}</dd>
              </div>
            </dl>
          </section>
        );
      })()}

      {/* WhatsApp: its own page, opened only from here */}
      {user?.role !== 'employee' && (
        <button type="button" className="card flex w-full items-center gap-3 text-left transition hover:bg-slate-50" onClick={() => navigate('/whatsapp')}>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
            <MessageCircle size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-slate-900">WhatsApp</span>
            <span className="block text-xs text-slate-500">Connect WhatsApp to your account</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-slate-400" />
        </button>
      )}

      {/* Language: saved on this login, so it is the same on every device */}
      <section className="card">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Languages size={16} /> Language</h2>
        <p className="mt-0.5 text-xs text-slate-500">Choose the language for your login. It stays the same on every phone or computer you sign in on.</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {LANGUAGES.map((option) => {
            const active = language === option.value;
            return (
              <button
                key={option.value}
                type="button"
                translate="no"
                onClick={() => chooseLanguage(option.value)}
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${active ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                <span className="block text-sm font-semibold">{option.label}</span>
                <span className={`mt-0.5 block text-[11px] ${active ? 'text-white/80' : 'text-slate-400'}`}>{option.hint}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Appearance: kept on this device */}
      <section className="card">
        <h2 className="text-sm font-bold text-slate-900">Appearance</h2>
        <p className="mt-0.5 text-xs text-slate-500">Choose how the app looks on this device.</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {THEME_OPTIONS.map((option) => {
            const active = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => chooseTheme(option.value)}
                aria-pressed={active}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${active ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <option.Icon size={16} /> {option.label}
                </span>
                <span className={`mt-0.5 hidden text-[11px] sm:block ${active ? 'text-white/80' : 'text-slate-400'}`}>{option.hint}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Install App: for when the browser's own install popup was missed or closed */}
      <section className="card">
        <div className="flex items-center gap-3">
          <img src="/icon-192.png" alt="" className="h-10 w-10 shrink-0 rounded-xl border border-slate-200 bg-white object-contain" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-slate-900">Install App</h2>
            <p className="text-xs text-slate-500">Open CrusherBook from your home screen or desktop like an app.</p>
          </div>
          {installed ? (
            <span className="badge-green inline-flex shrink-0 items-center gap-1"><CheckCircle2 size={13} /> Installed</span>
          ) : (
            <button type="button" className="btn-primary inline-flex shrink-0 items-center gap-1.5 px-4" onClick={handleInstallApp}>
              <Download size={15} /> Download App
            </button>
          )}
        </div>
        {!installed && showInstallSteps && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-xs font-semibold text-slate-700">This browser did not open its install popup. Install it by hand:</p>
            <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-xs text-slate-600">
              {manualInstallSteps().map((step) => <li key={step}>{step}</li>)}
            </ol>
            <p className="mt-1.5 text-[11px] text-slate-400">If CrusherBook is already installed on this device, open it from your home screen or apps list.</p>
          </div>
        )}
      </section>

      {/* Additional Settings: closed by default, opened to show the default sale type, record both and own boulder */}
      {user?.role !== 'employee' && (
        <section className="card">
          <button
            type="button"
            onClick={() => setShowAdditional((open) => !open)}
            aria-expanded={showAdditional}
            className="flex w-full items-center gap-3 text-left"
          >
            <SlidersHorizontal size={16} className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-900">Additional Settings</span>
              <span className="block text-xs text-slate-500">Default sale type, record both cubic feet and weight, own boulder</span>
            </span>
            <ChevronDown size={18} className={`shrink-0 text-slate-400 transition-transform ${showAdditional ? 'rotate-180' : ''}`} />
          </button>
        </section>
      )}

      {/* Default sale type: the owner's choice for every new sale */}
      {user?.role !== 'employee' && showAdditional && (
        <section className="card">
          <h2 className="text-sm font-bold text-slate-900">Default Sale Type</h2>
          <p className="mt-0.5 text-xs text-slate-500">A new sale starts with this. You can still change it on each sale.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {SALE_TYPE_OPTIONS.map((option) => {
              const active = defaultPricingMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => chooseSaleType(option.value)}
                  disabled={savingSaleType}
                  aria-pressed={active}
                  className={`rounded-xl border px-3 py-2.5 text-left transition ${active ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
                >
                  <span className="block text-sm font-semibold">{option.label}</span>
                  <span className={`mt-0.5 block text-[11px] ${active ? 'text-white/80' : 'text-slate-400'}`}>{option.hint}</span>
                </button>
              );
            })}
          </div>
          {/* Billed one way, weighed and measured both: the weight keeps tons sold right for the stock */}
          <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-3 py-2.5 hover:bg-slate-50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
              checked={recordBoth}
              disabled={savingSaleType}
              onChange={toggleRecordBoth}
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-800">Record both cubic feet and weight</span>
              <span className="block text-xs text-slate-500">Each sale shows the cubic feet box and the Gross / Tare / Net boxes. The bill uses the Sale Basis you pick; the other is kept as a record, and every weight counts in tons sold for your stock.</span>
            </span>
          </label>
        </section>
      )}

      {/* Own boulder: new boulder entries start with supplier N/A */}
      {user?.role !== 'employee' && showAdditional && (
        <section className="card">
          <h2 className="text-sm font-bold text-slate-900">Boulder Entry</h2>
          <p className="mt-0.5 text-xs text-slate-500">How the supplier box of a new boulder entry starts.</p>
          <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-3 py-2.5 hover:bg-slate-50">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
              checked={ownBoulderDefault}
              disabled={savingOwnBoulder}
              onChange={toggleOwnBoulder}
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-800">We manage our own boulder</span>
              <span className="block text-xs text-slate-500">Every new boulder entry starts with Supplier N/A: no supplier and nothing to pay for the boulder. When a load does come from a supplier, just pick that supplier on the entry.</span>
            </span>
          </label>
        </section>
      )}

      {/* GST rate: what a GST sale charges on material + royalty (not on transport) */}
      {user?.role !== 'employee' && (
        <section className="card">
          <h2 className="text-sm font-bold text-slate-900">GST Rate</h2>
          <p className="mt-0.5 text-xs text-slate-500">When you mark a sale as GST Sale, this GST is added on top of the material amount (and the royalty, if any). The transport charge is added separately, without GST. You can still change it on each sale.</p>
          <form onSubmit={saveGstRate} className="mt-3 flex items-center gap-2">
            <div className="relative w-32">
              <input
                type="number"
                className="input pr-8 font-semibold"
                value={gstRateInput}
                onChange={(event) => setGstRateInput(event.target.value)}
                min="0"
                max="100"
                step="0.01"
                aria-label="GST rate"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-slate-400">%</span>
            </div>
            <button type="submit" className="btn-primary px-4" disabled={savingGstRate || Number(gstRateInput) === savedGstRate}>
              {savingGstRate ? 'Saving...' : 'Save'}
            </button>
          </form>
        </section>
      )}

      {/* Royalty: what a sale with royalty charges per ton */}
      {user?.role !== 'employee' && (
        <section className="card">
          <h2 className="text-sm font-bold text-slate-900">Royalty Per Ton</h2>
          <p className="mt-0.5 text-xs text-slate-500">When you turn on Royalty on a sale, the tons x this rate is added to the bill (and GST, if it is a GST sale, is worked out on material + royalty). You can still change it on each sale.</p>
          <form onSubmit={saveRoyaltyRate} className="mt-3 flex items-center gap-2">
            <div className="relative w-36">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm font-semibold text-slate-400">₹</span>
              <input
                type="number"
                className="input pl-7 pr-12 font-semibold"
                value={royaltyRateInput}
                onChange={(event) => setRoyaltyRateInput(event.target.value)}
                min="0"
                step="0.01"
                placeholder="80"
                aria-label="Royalty per ton"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-400">/ton</span>
            </div>
            <button type="submit" className="btn-primary px-4" disabled={savingRoyaltyRate || (royaltyRateInput === '' ? 0 : Number(royaltyRateInput)) === savedRoyaltyRate}>
              {savingRoyaltyRate ? 'Saving...' : 'Save'}
            </button>
          </form>
        </section>
      )}

      {/* Weighbridge: the test page checks the indicator reading; the kanta screen when the plan has it */}
      {user?.role !== 'employee' && (
        <section className="card">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Scale size={16} /> Weighbridge</h2>
          <p className="mt-1 text-xs text-slate-500">Connect the weighbridge indicator to this computer and check the weight reading. Works in Chrome or Edge.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn-primary inline-flex items-center gap-1.5 px-4" onClick={() => navigate('/settings/weighbridge')}>
              <Scale size={15} /> Test Weight Reading
            </button>
            {hasFeatureAccess(user, 'weighbridge') && (
              <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100" onClick={() => navigate('/weighbridge')}>
                Open Weighbridge
              </button>
            )}
          </div>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2 className="text-sm font-bold text-slate-900">Material Rates</h2>
          <p className="text-xs text-slate-500">
            Your usual selling rates. They fill in automatically when you add a sale. Sell other materials too?{' '}
            <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => navigate('/material-types')}>Add them in Material Types</button>
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className="tbl-head w-28 md:w-40">Material</th>
                <th className="tbl-head text-right">Rate per Ton (₹)</th>
                <th className="tbl-head text-right">Rate per Cft (₹)</th>
              </tr>
            </thead>
            <tbody>
              {MATERIALS.map((material) => (
                <tr key={material.tonKey} className="border-b border-slate-100 last:border-b-0">
                  <td className="px-3 py-2 text-sm font-semibold text-slate-800 md:px-5">{material.label}</td>
                  <td className="px-3 py-2 md:px-5">
                    <RateInput name={material.tonKey} value={materialRates[material.tonKey]} onChange={handleMaterialRateChange} />
                  </td>
                  <td className="px-3 py-2 md:px-5">
                    <RateInput name={material.cubicKey} value={materialRates[material.cubicKey]} onChange={handleMaterialRateChange} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end border-t border-slate-100 bg-slate-50 px-4 py-3 md:px-5">
          <button type="button" className="btn-primary w-full px-8 sm:w-auto" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Rates'}
          </button>
        </div>
      </section>

      {user?.role !== 'employee' && <EmployeeManagement />}

      {/* Security: always the last section */}
      {!user?.adminAccess && <SecuritySection />}
    </div>
  );
}
