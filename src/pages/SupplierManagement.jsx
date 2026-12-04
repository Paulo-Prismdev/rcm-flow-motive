import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Plus,
  Building2,
  Phone,
  Mail,
  MapPin,
  Edit,
  Trash2,
  Upload,
  Download,
  Loader,
  Copy } from
'lucide-react';
import AddSupplierModal from '../components/shared/AddSupplierModal';
import MailingListModal from '@/components/suppliers/MailingListModal';
import { supplierPartTypes } from '@/components/shared/supplierParts';
import { Link } from 'react-router-dom';
import { createPageUrl } from '@/utils';
import { ArrowLeft, Search } from 'lucide-react';
import PageHeader from '@/components/shared/PageHeader';
import { deleteAndLog } from "@/components/shared/useActivityLogger";
import { askConfirm, notify, warn } from '@/lib/dialogs';

export default function SupplierManagement() {
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [filterManufacturer, setFilterManufacturer] = useState('all');
  const [filterPart, setFilterPart] = useState('all');
  const [mailingListOpen, setMailingListOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const queryClient = useQueryClient();

  const { data: suppliers = [], isLoading } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => base44.entities.Supplier.list('name')
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => deleteAndLog("Supplier", id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    }
  });

  const handleDelete = async (supplier) => {
    if (await askConfirm(`Are you sure you want to delete ${supplier.name}?`)) {
      deleteMutation.mutate(supplier.id);
    }
  };

  const handleEdit = (supplier) => {
    setEditingSupplier(supplier);
    setIsAddModalOpen(true);
  };

  const handleModalClose = () => {
    setIsAddModalOpen(false);
    setEditingSupplier(null);
  };

  const handleCSVUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const text = await file.text();
      const lines = text.split('\n').filter((line) => line.trim());
      const headers = lines[0].split(',').map((h) => h.trim());

      const suppliers = [];
      for (let i = 1; i < lines.length; i++) {
        const values = lines[i].split(',').map((v) => v.trim());
        const supplier = {};

        headers.forEach((header, index) => {
          const value = values[index] || '';

          // Handle emails and manufacturer_associations - expect pipe-separated list
          if (header === 'emails' || header === 'manufacturer_associations' || header === 'part_types') {
            supplier[header] = value ? value.split('|').map((m) => m.trim()).filter(Boolean) : [];
          } else {
            supplier[header] = value;
          }
        });

        // Only add if required fields are present
        if (supplier.name && supplier.contact_name && supplier.phone && supplier.emails && supplier.emails.length > 0) {
          suppliers.push(supplier);
        }
      }

      // Bulk create suppliers
      await base44.entities.Supplier.bulkCreate(suppliers);
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      notify(`Successfully imported ${suppliers.length} suppliers`);
    } catch (error) {
      console.error('CSV upload error:', error);
      warn('Failed to import suppliers: ' + error.message);
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleExportCSV = () => {
    const headers = ['name', 'contact_name', 'phone', 'emails', 'part_supply_type', 'part_types', 'address_line_1', 'address_line_2', 'town', 'county', 'postcode', 'website', 'account_number', 'portal_username', 'portal_password', 'manufacturer_associations', 'notes'];
    const csvContent = [
    headers.join(','),
    ...suppliers.map((s) =>
    headers.map((h) => {
      const value = s[h];
      // Join emails and manufacturer_associations with pipe separator
      if ((h === 'emails' || h === 'manufacturer_associations' || h === 'part_types') && Array.isArray(value)) {
        return value.join('|');
      }
      // Backward compatibility: if old 'email' field exists, migrate it
      if (h === 'emails' && !value && s.email) {
        return s.email;
      }
      return value || '';
    }).join(',')
    )].
    join('\n');

    // Add UTF-8 BOM to ensure proper encoding recognition
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `suppliers-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  // Extract unique manufacturers from all suppliers for filter dropdown
  const allManufacturers = suppliers.flatMap((s) => s.manufacturer_associations || []).filter(Boolean);
  const uniqueManufacturers = [...new Set(allManufacturers)].sort();

  // The parts any supplier carries, for the part filter.
  const uniquePartTypes = supplierPartTypes(suppliers);

  const filteredSuppliers = suppliers.filter((supplier) => {
    const term = searchTerm.toLowerCase();
    const matchesSearch = !term ||
    supplier.name?.toLowerCase().includes(term) ||
    supplier.contact_name?.toLowerCase().includes(term) ||
    supplier.phone?.toLowerCase().includes(term) ||
    supplier.emails?.some((email) => email.toLowerCase().includes(term)) ||
    supplier.email?.toLowerCase().includes(term) ||
    supplier.town?.toLowerCase().includes(term) ||
    supplier.county?.toLowerCase().includes(term) ||
    supplier.postcode?.toLowerCase().includes(term) ||
    supplier.part_supply_type?.toLowerCase().includes(term) ||
    supplier.manufacturer_associations && supplier.manufacturer_associations.some((m) => m.toLowerCase().includes(term));

    const matchesType = filterType === 'all' || supplier.part_supply_type === filterType;

    const matchesManufacturer = filterManufacturer === 'all' ||
    supplier.manufacturer_associations && supplier.manufacturer_associations.includes(filterManufacturer);

    const matchesPart = filterPart === 'all' || (supplier.part_types || []).includes(filterPart);

    return matchesSearch && matchesType && matchesManufacturer && matchesPart;
  });

  return (
    <div className="space-y-4 h-full overflow-y-auto">
      <AddSupplierModal
        isOpen={isAddModalOpen}
        onClose={handleModalClose}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['suppliers'] });
        }}
        editingSupplier={editingSupplier} />

      <MailingListModal
        isOpen={mailingListOpen}
        onClose={() => setMailingListOpen(false)}
        suppliers={filteredSuppliers}
        filterLabel={[
          filterType !== 'all' ? filterType : '',
          filterPart !== 'all' ? filterPart : '',
          filterManufacturer !== 'all' ? filterManufacturer : '',
        ].filter(Boolean).join(' · ')} />
      

      <div className="neomorph p-4">
        <div className="flex items-center gap-3 mb-4">
          <Button asChild variant="outline" size="icon" aria-label="Back to settings">
            <Link to={createPageUrl("Settings")}>
              <ArrowLeft className="w-4 h-4" />
            </Link>
          </Button>
          <PageHeader
            className="flex-1 min-w-0"
            icon={Building2}
            title="Suppliers"
            subtitle="Suppliers and the manufacturers they cover"
          />
          <div className="flex gap-2 flex-wrap justify-end">
            <input
              type="file"
              accept=".csv"
              onChange={handleCSVUpload}
              className="hidden"
              id="csv-upload"
              disabled={isUploading} />
            
            <label htmlFor="csv-upload">
              <Button variant="outline" size="sm" className="gap-1.5" disabled={isUploading} as="span">
                {isUploading ?
                <>
                    <Loader className="w-4 h-4 animate-spin" />
                    Uploading…
                  </> :

                <>
                    <Upload className="w-4 h-4" />
                    Import CSV
                  </>
                }
              </Button>
            </label>
            <Button onClick={handleExportCSV} variant="outline" size="sm" className="gap-1.5">
              <Download className="w-4 h-4" />
              Export CSV
            </Button>
            <Button
              onClick={() => setMailingListOpen(true)}
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={filteredSuppliers.length === 0}>
              <Mail className="w-4 h-4" />
              Mailing list
            </Button>
            <Button onClick={() => setIsAddModalOpen(true)} size="sm" className="gap-1.5">
              <Plus className="w-4 h-4" />
              Add supplier
            </Button>
          </div>
        </div>

        <div className="flex gap-3 flex-wrap items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-subtle" aria-hidden="true" />
            <Input
              placeholder="Search name, contact, email, phone, location, manufacturer…"
              aria-label="Search suppliers"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8" />
          </div>
          
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            aria-label="Supplier type"
            className="h-8 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground min-w-[150px]">
            
            <option value="all">All types</option>
            <option value="OEM">OEM</option>
            <option value="Green">Green (Used)</option>
            <option value="Aftermarket">Aftermarket</option>
            <option value="Reconditioned">Reconditioned</option>
            <option value="Glass">Glass</option>
          </select>
          <select
            value={filterManufacturer}
            onChange={(e) => setFilterManufacturer(e.target.value)}
            aria-label="Manufacturer"
            className="h-8 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground min-w-[200px]">
            
            <option value="all">All manufacturers</option>
            {uniqueManufacturers.map((mfr) =>
            <option key={mfr} value={mfr}>{mfr}</option>
            )}
          </select>
          <select
            value={filterPart}
            onChange={(e) => setFilterPart(e.target.value)}
            aria-label="Part supplied"
            className="h-8 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground min-w-[170px]">
            
            <option value="all">All parts</option>
            {uniquePartTypes.map((partType) =>
            <option key={partType} value={partType}>{partType}</option>
            )}
          </select>
          {(filterManufacturer !== 'all' || filterType !== 'all' || filterPart !== 'all' || searchTerm) &&
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearchTerm('');
              setFilterType('all');
              setFilterManufacturer('all');
              setFilterPart('all');
            }}
            className="w-fit">
            
              Clear Filters
            </Button>
          }
        </div>
      </div>

      <div className="neomorph p-4">
        {isLoading ?
        <div className="text-center py-12">
            <Loader className="w-8 h-8 animate-spin mx-auto mb-2 text-primary" />
            <p className="text-foreground-muted">Loading suppliers…</p>
          </div> :
        filteredSuppliers.length === 0 ?
        <div className="text-center py-12">
            <Building2 className="w-10 h-10 mx-auto mb-3 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground mb-4">No suppliers found</p>
            <Button onClick={() => setIsAddModalOpen(true)} size="sm" className="gap-1.5">
              <Plus className="w-4 h-4" />
              Add the first supplier
            </Button>
          </div> :

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredSuppliers.map((supplier) =>
          <div key={supplier.id} className="neomorph-flat p-4 hover:shadow-lg transition-all overflow-hidden">
                <div className="flex justify-between items-start mb-3">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h3 className="font-bold text-lg">{supplier.name}</h3>
                      {supplier.part_supply_type &&
                  <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                  supplier.part_supply_type === 'OEM' ? 'bg-warning-bg text-warning-fg' :
                  supplier.part_supply_type === 'Green' ? 'bg-success-bg text-success-fg' :
                  supplier.part_supply_type === 'Aftermarket' ? 'bg-info-bg text-info-fg' :
                  supplier.part_supply_type === 'Reconditioned' ? 'bg-purple-100 text-purple-700' :
                  'bg-muted text-foreground'}`
                  }>
                          {supplier.part_supply_type}
                        </span>
                  }
                    </div>
                    <p className="text-sm text-foreground-muted">{supplier.contact_name}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => handleEdit(supplier)}
                  className="h-8 w-8">
                  
                      <Edit className="w-4 h-4" />
                    </Button>
                    <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => handleDelete(supplier)}
                  className="h-8 w-8 text-danger-fg hover:text-danger-fg">
                  
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-foreground-muted">
                    <Phone className="w-3 h-3" />
                    <span>{supplier.phone}</span>
                  </div>
                  {supplier.emails && supplier.emails.length > 0 ?
              <div className="space-y-1">
                      {supplier.emails.map((email, idx) =>
                <div key={idx} className="flex items-center gap-2 text-foreground-muted">
                          <Mail className="w-3 h-3 flex-shrink-0" />
                          <span className="truncate flex-1">{email}</span>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(email); }}
                            title="Copy email"
                            className="p-1 rounded text-foreground-muted hover:text-primary hover:bg-primary/10 transition-colors flex-shrink-0"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                )}
                    </div> :
              supplier.email ?
              <div className="flex items-center gap-2 text-foreground-muted">
                      <Mail className="w-3 h-3 flex-shrink-0" />
                      <span className="truncate flex-1">{supplier.email}</span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); navigator.clipboard?.writeText(supplier.email); }}
                        title="Copy email"
                        className="p-1 rounded text-foreground-muted hover:text-primary hover:bg-primary/10 transition-colors flex-shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div> :
              null}
                  {supplier.postcode &&
              <div className="flex items-center gap-2 text-foreground-muted">
                      <MapPin className="w-3 h-3" />
                      <span>{supplier.postcode}</span>
                    </div>
              }
                </div>

                {supplier.manufacturer_associations && supplier.manufacturer_associations.length > 0 &&
                (() => {
                const allMfrs = supplier.manufacturer_associations
                  .flatMap(m => String(m).split('|'))
                  .map(m => m.trim())
                  .filter(m => m.length > 0);
                if (allMfrs.length === 0) return null;
                return (
                  <div className="mt-3 pt-3 border-t border-border">
                    <p className="text-xs font-semibold text-foreground-muted mb-2">Manufacturers:</p>
                    <div className="flex flex-wrap gap-1 max-w-full">
                      {allMfrs.slice(0, 3).map((mfr, idx) => (
                        <span key={idx} title={mfr} className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary max-w-full truncate">
                          {mfr}
                        </span>
                      ))}
                      {allMfrs.length > 3 && (
                        <span
                          title={allMfrs.slice(3).join(', ')}
                          className="text-xs px-2 py-0.5 rounded-full bg-surface text-foreground-muted cursor-help">
                          +{allMfrs.length - 3} more
                        </span>
                      )}
                    </div>
                  </div>
                );
                })()
                }
              </div>
          )}
          </div>
        }
      </div>
    </div>);

}