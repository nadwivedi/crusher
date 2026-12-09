import { useState } from 'react';
import { toast } from 'react-toastify';
import apiClient from '../../utils/api';
import FormPopup from '../../components/FormPopup';
import { handlePopupFormKeyDown } from '../../utils/popupFormKeyboard';

/**
 * Quick "Add New Supplier" popup for the Boulder Entry form: name, mobile and address only.
 * The supplier is saved as a party of type supplier; onSaved gets the created party.
 */
export default function AddSupplierPopup({ initialName = '', onClose, onSaved }) {
  const [formData, setFormData] = useState({ name: initialName, mobile: '', address: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async () => {
    const name = String(formData.name || '').trim();
    if (!name) {
      setError('Supplier name is required');
      return;
    }
    const mobile = String(formData.mobile || '').trim();
    if (mobile && !/^\d{10}$/.test(mobile)) {
      setError('Mobile number must be 10 digits');
      return;
    }

    try {
      setLoading(true);
      setError('');
      const createdParty = await apiClient.post('/parties', {
        type: 'supplier',
        name,
        mobile,
        address: String(formData.address || '').trim(),
        openingBalance: 0,
        openingBalanceType: 'payable'
      });
      if (!createdParty?._id) throw new Error('Supplier created but response was incomplete');
      toast.success('Supplier added');
      onSaved(createdParty);
    } catch (err) {
      setError(err?.message || 'Error adding supplier');
    } finally {
      setLoading(false);
    }
  };

  return (
    <FormPopup
      title="Add New Supplier"
      subtitle="Saved to your parties as a supplier"
      submitLabel={loading ? 'Saving...' : 'Save'}
      submitDisabled={loading}
      onSubmit={handleSubmit}
      onClose={onClose}
      onKeyDown={(event) => handlePopupFormKeyDown(event, onClose)}
    >
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">{error}</p>}

      <div>
        <label className="label" htmlFor="new-supplier-name">Supplier Name <span className="text-rose-500">*</span></label>
        <input
          id="new-supplier-name"
          className="input"
          type="text"
          name="name"
          value={formData.name}
          onChange={handleChange}
          placeholder="Supplier name"
          autoComplete="off"
          autoFocus
        />
      </div>

      <div>
        <label className="label" htmlFor="new-supplier-mobile">Mobile Number</label>
        <input
          id="new-supplier-mobile"
          className="input"
          type="tel"
          name="mobile"
          value={formData.mobile}
          onChange={(event) => handleChange({ target: { name: 'mobile', value: event.target.value.replace(/\D/g, '').slice(0, 10) } })}
          placeholder="10 digit mobile"
          inputMode="numeric"
          autoComplete="off"
        />
      </div>

      <div>
        <label className="label" htmlFor="new-supplier-address">Address</label>
        <textarea
          id="new-supplier-address"
          className="input resize-none"
          rows="2"
          name="address"
          value={formData.address}
          onChange={handleChange}
          placeholder="Optional"
        />
      </div>
    </FormPopup>
  );
}
