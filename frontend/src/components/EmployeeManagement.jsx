import React, { useState, useEffect } from 'react';
import apiClient from '../utils/api';
import { toast } from 'react-toastify';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { STAFF_SECTIONS, allSectionsOn } from '../utils/staffAccess';
import FormPopup from './FormPopup';
import FormSection from './FormSection';

const MAX_STAFF = 5;

const HISTORY_LIMITS = [
  { value: 1, label: 'Today and yesterday' },
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 1 month' },
  { value: 90, label: 'Last 3 months' },
  { value: 365, label: 'Last 1 year' },
  { value: 'all', label: 'All data' }
];
// Whose entries the staff login sees; their own are always shown
const SEE_ENTRIES_OF = [
  { value: 'all', label: "Everyone's entries", hint: 'Their own, yours (owner) and other staff' },
  { value: 'own_owner', label: "Their own + owner's", hint: 'Not other staff entries' },
  { value: 'own_staff', label: 'Their own + other staff', hint: 'Not the entries you (owner) added' },
  { value: 'own', label: 'Only their own entries', hint: 'Nothing added by you or other staff' }
];
const seeEntriesLabel = (value) => SEE_ENTRIES_OF.find((item) => item.value === (value || 'all'))?.label || SEE_ENTRIES_OF[0].label;
const historyLabel = (value) => HISTORY_LIMITS.find((item) => String(item.value) === String(value))?.label || `Last ${value} days`;

export default function EmployeeManagement() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [isAdding, setIsAdding] = useState(false);
  const [saving, setSaving] = useState(false);

  const [formData, setFormData] = useState({
    name: '',
    mobile: '',
    password: '',
    historyLimitDays: 30,
    seeEntriesOf: 'all',
    permissions: { view: true, add: true, edit: true },
    sections: allSectionsOn(),
    isActive: true
  });

  const fetchEmployees = async () => {
    setLoading(true);
    try {
      const response = await apiClient.get('/employees');
      setEmployees(response.data || []);
    } catch {
      toast.error('Failed to load employees');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  const resetForm = () => {
    setFormData({
      name: '',
      mobile: '',
      password: '',
      historyLimitDays: 30,
      seeEntriesOf: 'all',
      permissions: { view: true, add: true, edit: true },
      sections: allSectionsOn(),
      isActive: true
    });
    setEditingId(null);
    setIsAdding(false);
  };

  const handleEdit = (emp) => {
    setFormData({
      name: emp.name,
      mobile: emp.mobile,
      password: '', // blank password when editing
      historyLimitDays: emp.historyLimitDays,
      seeEntriesOf: emp.seeEntriesOf || 'all',
      permissions: emp.permissions,
      sections: { ...allSectionsOn(), ...(emp.sections || {}) },
      isActive: emp.isActive
    });
    setEditingId(emp._id);
    setIsAdding(true);
  };

  const handleSubmit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saveStaff();
    } finally {
      setSaving(false);
    }
  };

  const saveStaff = async () => {
    if (editingId) {
      try {
        const payload = { ...formData };
        if (!payload.password) delete payload.password; // Don't send empty pass

        await apiClient.patch(`/employees/${editingId}`, payload);
        toast.success("Employee updated!");
        fetchEmployees();
        resetForm();
      } catch (e) { toast.error(e?.message || "Update failed"); }
    } else {
      if (!formData.password) { toast.error('Password required for new employee'); return;}
      try {
        await apiClient.post('/employees', formData);
        toast.success("Employee added!");
        fetchEmployees();
        resetForm();
      } catch (e) { toast.error(e?.message || "Failed to add"); }
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this employee?")) return;
    try {
      await apiClient.delete(`/employees/${id}`);
      toast.success("Employee removed");
      fetchEmployees();
    } catch { toast.error("Failed to delete"); }
  };

  const handleToggleAccess = (emp) => {
    if (!window.confirm(emp.isActive ? "Revoke access for this employee?" : "Restore access?")) return;
    apiClient.patch(`/employees/${emp._id}`, { isActive: !emp.isActive }).then(fetchEmployees);
  };

  const setPermission = (key) => (e) => setFormData({ ...formData, permissions: { ...formData.permissions, [key]: e.target.checked } });
  const setSection = (key) => (e) => setFormData({ ...formData, sections: { ...formData.sections, [key]: e.target.checked } });
  const sectionsOf = (emp) => STAFF_SECTIONS.filter((section) => emp.sections?.[section.key] !== false);

  return (
    <section className="panel">
      <div className="panel-header flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">Staff Logins</h2>
          <p className="text-xs text-slate-500">Up to {MAX_STAFF} logins for your staff. Staff never see the dashboard numbers, reports or cash & bank, and can edit only the entries they added.</p>
        </div>
        {employees.length < MAX_STAFF && (
          <button type="button" onClick={() => setIsAdding(true)} className="btn-primary btn-sm shrink-0">
            <Plus size={16} /> Add Staff
          </button>
        )}
      </div>

      {isAdding && (
        <FormPopup
          title={editingId ? `Edit Staff · ${formData.name || 'Staff'}` : 'Add Staff'}
          subtitle="A separate login for your staff. They see only the entry buttons and the entries you allow."
          maxWidth="max-w-3xl"
          submitLabel={editingId ? 'Update Staff' : 'Save Staff'}
          submitDisabled={saving}
          onSubmit={handleSubmit}
          onClose={resetForm}
        >
          <FormSection number={1} title="Login" tone="blue" hint="Staff sign in on the Staff tab of the login page with this mobile and password.">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="label" htmlFor="staff-name">Name</label>
                <input id="staff-name" type="text" value={formData.name} onChange={e=>setFormData({...formData, name: e.target.value})} required autoFocus className="input" />
              </div>
              <div>
                <label className="label" htmlFor="staff-mobile">Mobile (used to log in)</label>
                <input
                  id="staff-mobile"
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  pattern="[0-9]{10}"
                  title="Enter a 10-digit mobile number"
                  placeholder="10 digits"
                  value={formData.mobile}
                  onChange={e=>setFormData({...formData, mobile: e.target.value.replace(/\D/g, '').slice(0, 10)})}
                  required
                  className="input font-mono"
                />
              </div>
              <div>
                <label className="label" htmlFor="staff-password">{editingId ? 'New Password' : 'Password'}</label>
                <input id="staff-password" type="text" placeholder={editingId ? 'Leave blank to keep' : 'Min 6 chars'} value={formData.password} onChange={e=>setFormData({...formData, password: e.target.value})} required={!editingId} autoComplete="new-password" className="input" />
              </div>
            </div>
          </FormSection>

          <FormSection number={2} title="What They Can See" tone="indigo" hint="Their own entries always show. Older entries than this are never sent to them.">
            <div className="max-w-xs">
              <label className="label" htmlFor="staff-history">Can see entries from</label>
              <select id="staff-history" value={formData.historyLimitDays} onChange={e=>setFormData({...formData, historyLimitDays: e.target.value})} className="input">
                {HISTORY_LIMITS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Entries they can see</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SEE_ENTRIES_OF.map((option) => (
                  <label key={option.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 has-[:checked]:border-primary-300 has-[:checked]:bg-primary-50/50">
                    <input type="radio" name="seeEntriesOf" value={option.value} checked={(formData.seeEntriesOf || 'all') === option.value} onChange={() => setFormData({ ...formData, seeEntriesOf: option.value })} className="mt-0.5 accent-primary-600" />
                    <span className="min-w-0">
                      <span className="block font-semibold">{option.label}</span>
                      <span className="block text-[11px] text-slate-500">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </FormSection>

          <FormSection number={3} title="Allowed To" tone="amber" hint="They can edit only the entries they added. Deleting is for you only.">
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-500">
                <input type="checkbox" checked={formData.permissions.view} readOnly disabled className="accent-primary-600" /> View
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">
                <input type="checkbox" checked={formData.permissions.add} onChange={setPermission('add')} className="accent-primary-600" /> Add entries
              </label>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700">
                <input type="checkbox" checked={formData.permissions.edit} onChange={setPermission('edit')} className="accent-primary-600" /> Edit own entries
              </label>
            </div>
          </FormSection>

          <FormSection
            number={4}
            title="Can Work On"
            tone="emerald"
            hint="Only these parts of the app show for this login."
            action={(
              <div className="flex shrink-0 gap-3 text-xs font-semibold">
                <button type="button" className="text-primary-700 hover:underline" onClick={() => setFormData({ ...formData, sections: allSectionsOn() })}>Tick all</button>
                <button type="button" className="text-slate-500 hover:underline" onClick={() => setFormData({ ...formData, sections: Object.fromEntries(STAFF_SECTIONS.map((section) => [section.key, false])) })}>Clear</button>
              </div>
            )}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {STAFF_SECTIONS.map((section) => (
                <label key={section.key} className="flex cursor-pointer items-start gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 has-[:checked]:border-primary-300 has-[:checked]:bg-primary-50/50">
                  <input type="checkbox" checked={formData.sections?.[section.key] !== false} onChange={setSection(section.key)} className="mt-0.5 accent-primary-600" />
                  <span className="min-w-0">
                    <span className="block font-semibold">{section.label}</span>
                    <span className="block text-[11px] text-slate-500">{section.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </FormSection>
        </FormPopup>
      )}

      {loading ? (
        <p className="px-4 py-8 text-center text-sm text-slate-400">Loading staff...</p>
      ) : employees.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-500">No staff logins yet. Use "Add Staff" to create one.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {employees.map(emp => (
            <li key={emp._id} className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:px-5 ${emp.isActive ? '' : 'bg-slate-50'}`}>
              <div className={`min-w-0 ${emp.isActive ? '' : 'opacity-60'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-800">{emp.name}</p>
                  {!emp.isActive && <span className="badge-red">Access revoked</span>}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {emp.mobile} · Sees {historyLabel(emp.historyLimitDays).toLowerCase()} · {seeEntriesLabel(emp.seeEntriesOf)}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className="badge-gray">View</span>
                  {emp.permissions.add && <span className="badge-green">Add</span>}
                  {emp.permissions.edit && <span className="badge-green">Edit own</span>}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {sectionsOf(emp).length === STAFF_SECTIONS.length
                    ? 'Works on: everything'
                    : sectionsOf(emp).length === 0
                      ? 'Works on: nothing yet'
                      : `Works on: ${sectionsOf(emp).map((section) => section.label).join(', ')}`}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button type="button" onClick={() => handleToggleAccess(emp)} className="btn-secondary btn-sm">
                  {emp.isActive ? 'Revoke Login' : 'Restore Login'}
                </button>
                <button type="button" onClick={() => handleEdit(emp)} className="icon-btn hover:bg-blue-50 hover:text-blue-600" title="Edit">
                  <Edit2 size={16} />
                </button>
                <button type="button" onClick={() => handleDelete(emp._id)} className="icon-btn hover:bg-rose-50 hover:text-rose-600" title="Delete">
                  <Trash2 size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
