import React, { useState, useEffect } from 'react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from '@/api/base44Client';
import { Loader, X, ChevronDown, Eye, EyeOff } from 'lucide-react';
import AddressLookupInput from './AddressLookupInput';
import { VEHICLE_MANUFACTURERS } from './vehicleManufacturers';
import { SUPPLIER_PART_TYPES } from './supplierParts';
import { updateAndLog, createAndLog } from '@/components/shared/useActivityLogger';
import { warn } from '@/lib/dialogs';

import useEscapeToClose from '@/hooks/useEscapeToClose';
export default function AddSupplierModal({ isOpen, onClose, onSuccess, editingSupplier = null }) {
  useEscapeToClose(onClose, isOpen);
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    name: '',
    contact_name: '',
    phone: '',
    emails: [],
    part_supply_type: '',
    address_line_1: '',
    address_line_2: '',
    town: '',
    county: '',
    postcode: '',
    website: '',
    account_number: '',
    portal_username: '',
    portal_password: '',
    notes: '',
    manufacturer_associations: [],
    part_types: [],
  });
  const [newEmail, setNewEmail] = useState('');
  const [showManufacturers, setShowManufacturers] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (editingSupplier) {
      setFormData({
        name: editingSupplier.name || '',
        contact_name: editingSupplier.contact_name || '',
        phone: editingSupplier.phone || '',
        emails: editingSupplier.emails || (editingSupplier.email ? [editingSupplier.email] : []),
        part_supply_type: editingSupplier.part_supply_type || '',
        address_line_1: editingSupplier.address_line_1 || '',
        address_line_2: editingSupplier.address_line_2 || '',
        town: editingSupplier.town || '',
        county: editingSupplier.county || '',
        postcode: editingSupplier.postcode || '',
        website: editingSupplier.website || '',
        account_number: editingSupplier.account_number || '',
        portal_username: editingSupplier.portal_username || '',
        portal_password: editingSupplier.portal_password || '',
        notes: editingSupplier.notes || '',
        manufacturer_associations: editingSupplier.manufacturer_associations || [],
        part_types: editingSupplier.part_types || [],
      });
    }
  }, [editingSupplier]);

  const createMutation = useMutation({
    mutationFn: (data) => editingSupplier 
      ? updateAndLog('Supplier', editingSupplier.id, data, { before: editingSupplier })
      : createAndLog('Supplier', data, { label: 'supplier' }),
    onSuccess: (newSupplier) => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      onSuccess(newSupplier);
      handleClose();
    },
    onError: (error) => {
      warn("Failed to add supplier: " + error.message);
    },
  });

  const handleAddressChange = (addressData) => {
    setFormData(prev => ({
      ...prev,
      address_line_1: addressData.address_line_1 || '',
      address_line_2: addressData.address_line_2 || '',
      town: addressData.town || '',
      county: addressData.county || '',
      postcode: addressData.postcode || ''
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!formData.name || !formData.contact_name || !formData.phone || !formData.emails || formData.emails.length === 0) {
      warn('Please fill in all required fields: Name, Contact Name, Phone, and at least one Email.');
      return;
    }

    createMutation.mutate(formData);
  };

  const handleAddEmail = () => {
    if (!newEmail.trim()) return;
    
    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(newEmail)) {
      warn('Please enter a valid email address');
      return;
    }

    if (formData.emails.includes(newEmail)) {
      warn('This email has already been added');
      return;
    }

    setFormData({
      ...formData,
      emails: [...formData.emails, newEmail]
    });
    setNewEmail('');
  };

  const handleRemoveEmail = (emailToRemove) => {
    setFormData({
      ...formData,
      emails: formData.emails.filter(e => e !== emailToRemove)
    });
  };

  const handleManufacturerToggle = (manufacturer) => {
    setFormData(prev => {
      const current = prev.manufacturer_associations || [];
      const isSelected = current.includes(manufacturer);
      return {
        ...prev,
        manufacturer_associations: isSelected
          ? current.filter(m => m !== manufacturer)
          : [...current, manufacturer]
      };
    });
  };

  // What the supplier actually stocks — an aftermarket supplier may only do lighting.
  const handlePartTypeToggle = (partType) => {
    setFormData(prev => {
      const current = prev.part_types || [];
      return {
        ...prev,
        part_types: current.includes(partType)
          ? current.filter(p => p !== partType)
          : [...current, partType],
      };
    });
  };

  const handleSelectAllManufacturers = () => {
    setFormData(prev => ({
      ...prev,
      manufacturer_associations: [...VEHICLE_MANUFACTURERS]
    }));
  };

  const handleDeselectAllManufacturers = () => {
    setFormData(prev => ({
      ...prev,
      manufacturer_associations: []
    }));
  };

  // Auto-select all manufacturers for Green, Aftermarket, Reconditioned, and Glass
  useEffect(() => {
    if (formData.part_supply_type === 'Green' || 
        formData.part_supply_type === 'Aftermarket' || 
        formData.part_supply_type === 'Reconditioned' ||
        formData.part_supply_type === 'Glass') {
      setFormData(prev => ({
        ...prev,
        manufacturer_associations: [...VEHICLE_MANUFACTURERS]
      }));
    }
  }, [formData.part_supply_type]);

  const handleClose = () => {
    setFormData({
      name: '',
      contact_name: '',
      phone: '',
      emails: [],
      part_supply_type: '',
      address_line_1: '',
      address_line_2: '',
      town: '',
      county: '',
      postcode: '',
      website: '',
      account_number: '',
      portal_username: '',
      portal_password: '',
      notes: '',
      manufacturer_associations: [],
      part_types: [],
    });
    setNewEmail('');
    setShowManufacturers(false);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-window fm-scrim flex items-center justify-center p-4">
      <div className="fm-glass-window rounded-2xl text-foreground p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-xl font-bold text-foreground">
            {editingSupplier ? 'Edit Supplier' : 'Add New Supplier'}
          </h2>
          <Button aria-label="Close" onClick={handleClose} variant="ghost" size="icon" disabled={createMutation.isPending}>
            <X className="w-5 h-5" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Supplier Name *</label>
            <Input
              value={formData.name}
              onChange={(e) => setFormData({...formData, name: e.target.value})}
              className="neomorph-inset"
              required
              placeholder="Supplier Company Name"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Contact Name *</label>
            <Input
              value={formData.contact_name}
              onChange={(e) => setFormData({...formData, contact_name: e.target.value})}
              className="neomorph-inset"
              required
              placeholder="Main Contact Person"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Phone *</label>
            <Input
              value={formData.phone}
              onChange={(e) => setFormData({...formData, phone: e.target.value})}
              className="neomorph-inset"
              required
              placeholder="Phone Number"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Email Addresses *</label>
            <div className="neomorph-inset p-3 space-y-2">
              <div className="flex gap-2">
                <Input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  onKeyPress={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddEmail();
                    }
                  }}
                  className="flex-1"
                  placeholder="Enter email address"
                />
                <Button
                  type="button"
                  onClick={handleAddEmail}
                  className="neomorph-flat px-4"
                >
                  Add
                </Button>
              </div>
              
              {formData.emails.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-border">
                  {formData.emails.map((email, index) => (
                    <div key={index} className="flex items-center justify-between p-2 rounded bg-surface hover:bg-surface-hover">
                      <span className="text-sm">{email}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveEmail(email)}
                        className="text-danger-fg hover:text-danger-fg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              
              {formData.emails.length === 0 && (
                <p className="text-xs text-muted-foreground">At least one email address is required</p>
              )}
            </div>
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Part Supply Type</label>
            <select
              value={formData.part_supply_type}
              onChange={(e) => setFormData({...formData, part_supply_type: e.target.value})}
              className="neomorph-inset w-full px-4 py-2 rounded-xl border-0"
            >
              <option value="">Select type...</option>
              <option value="OEM">OEM (Original Equipment Manufacturer)</option>
              <option value="Green">Green (Used Parts)</option>
              <option value="Aftermarket">Aftermarket Parts</option>
              <option value="Reconditioned">Reconditioned Parts</option>
              <option value="Glass">Glass</option>
            </select>
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Parts supplied</label>
            <div className="neomorph-inset p-3">
              <div className="flex flex-wrap gap-1.5">
                {SUPPLIER_PART_TYPES.map((partType) => {
                  const on = formData.part_types?.includes(partType);
                  return (
                    <button
                      key={partType}
                      type="button"
                      onClick={() => handlePartTypeToggle(partType)}
                      aria-pressed={on}
                      className={`text-xs px-2 py-1 rounded-full border transition-colors ${
                        on
                          ? 'bg-primary text-primary-foreground border-primary'
                          : 'bg-card text-foreground border-input hover:bg-accent'
                      }`}
                    >
                      {partType}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Tick the parts this supplier actually supplies, so they can be filtered by part
              </p>
            </div>
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Website</label>
            <Input
              value={formData.website}
              onChange={(e) => setFormData({...formData, website: e.target.value})}
              className="neomorph-inset"
              placeholder="https://www.example.com"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Account Number</label>
            <Input
              value={formData.account_number}
              onChange={(e) => setFormData({...formData, account_number: e.target.value})}
              className="neomorph-inset"
              placeholder="Your account number with this supplier"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Portal Username</label>
            <Input
              value={formData.portal_username}
              onChange={(e) => setFormData({...formData, portal_username: e.target.value})}
              className="neomorph-inset"
              placeholder="Username for supplier portal"
              autoComplete="off"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Portal Password</label>
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                value={formData.portal_password}
                onChange={(e) => setFormData({...formData, portal_password: e.target.value})}
                className="neomorph-inset pr-10"
                placeholder="Password for supplier portal"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm text-muted-foreground mb-2">Address Lookup</label>
            <AddressLookupInput
              value={formData.address_line_1} // Use address_line_1 to seed the lookup input
              onChange={handleAddressChange}
              placeholder="Start typing address or postcode..."
              className="neomorph-inset"
            />
            <p className="text-xs text-muted-foreground mt-1">Start typing to search, or fill in fields manually below</p>
          </div>

          <div>
            <label className="block text-sm text-muted-foreground mb-2">Address Line 1</label>
            <Input
              value={formData.address_line_1}
              onChange={(e) => setFormData({...formData, address_line_1: e.target.value})}
              className="neomorph-inset"
              placeholder="Street Address"
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Address Line 2</label>
            <Input
              value={formData.address_line_2}
              onChange={(e) => setFormData({...formData, address_line_2: e.target.value})}
              className="neomorph-inset"
              placeholder="Apartment, suite, etc. (optional)"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm text-muted-foreground mb-2">Town</label>
              <Input
                value={formData.town}
                onChange={(e) => setFormData({...formData, town: e.target.value})}
                className="neomorph-inset"
                placeholder="Town or City"
              />
            </div>
            <div>
              <label className="block text-sm text-muted-foreground mb-2">County</label>
              <Input
                value={formData.county}
                onChange={(e) => setFormData({...formData, county: e.target.value})}
                className="neomorph-inset"
                placeholder="County or State"
              />
            </div>
            <div>
              <label className="block text-sm text-muted-foreground mb-2">Postcode</label>
              <Input
                value={formData.postcode}
                onChange={(e) => setFormData({...formData, postcode: e.target.value})}
                className="neomorph-inset"
                placeholder="Postal Code"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">Notes</label>
            <Textarea
              value={formData.notes}
              onChange={(e) => setFormData({...formData, notes: e.target.value})}
              className="neomorph-inset h-24"
              placeholder="Additional notes about this supplier..."
            />
          </div>

          <div>
            <label className="block text-sm text-muted-foreground mb-2">Manufacturer Associations</label>
            <div className="neomorph-inset p-3">
              <div className="flex gap-2 mb-2">
                <Button
                  type="button"
                  onClick={() => setShowManufacturers(!showManufacturers)}
                  className="flex-1 flex items-center justify-between neomorph-flat"
                >
                  <span className="text-sm">
                    {formData.manufacturer_associations?.length > 0
                      ? `${formData.manufacturer_associations.length} manufacturer(s) selected`
                      : 'Select manufacturers...'}
                  </span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${showManufacturers ? 'rotate-180' : ''}`} />
                </Button>
                {formData.manufacturer_associations?.length === VEHICLE_MANUFACTURERS.length ? (
                  <Button
                    type="button"
                    onClick={handleDeselectAllManufacturers}
                    className="neomorph-flat px-3 text-xs"
                  >
                    Deselect All
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={handleSelectAllManufacturers}
                    className="neomorph-flat px-3 text-xs"
                  >
                    Select All
                  </Button>
                )}
              </div>

              {showManufacturers && (
                <div className="max-h-48 overflow-y-auto space-y-2 border border-border rounded-lg p-2">
                  {VEHICLE_MANUFACTURERS.map((manufacturer) => (
                    <label
                      key={manufacturer}
                      className="flex items-center gap-2 p-2 hover:bg-surface-hover rounded cursor-pointer"
                    >
                      <Checkbox
                        checked={formData.manufacturer_associations?.includes(manufacturer)}
                        onCheckedChange={() => handleManufacturerToggle(manufacturer)}
                      />
                      <span className="text-sm">{manufacturer}</span>
                    </label>
                  ))}
                </div>
              )}

              {formData.manufacturer_associations?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {formData.manufacturer_associations.map((mfr) => (
                    <span
                      key={mfr}
                      className="text-xs px-2 py-1 rounded-full bg-primary/10 text-primary flex items-center gap-1"
                    >
                      {mfr}
                      <button
                        type="button"
                        onClick={() => handleManufacturerToggle(mfr)}
                        className="hover:text-danger-fg"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {(formData.part_supply_type === 'Green' || formData.part_supply_type === 'Aftermarket' || formData.part_supply_type === 'Reconditioned' || formData.part_supply_type === 'Glass')
                ? 'All manufacturers automatically selected for this supplier type'
                : 'Select which vehicle manufacturers this supplier can supply parts for'}
            </p>
          </div>
          <div className="flex justify-end gap-4 pt-4">
            <Button
              type="button"
              onClick={handleClose}
              variant="outline"
              className="neomorph-flat px-6 py-3"
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="neomorph-flat px-6 py-3 text-gold"
              disabled={createMutation.isPending}
            >
              {createMutation.isPending ? (
                <>
                  <Loader className="w-4 h-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                editingSupplier ? 'Update Supplier' : 'Create Supplier'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}