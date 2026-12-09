import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Archive, Filter, X, AlertTriangle, Clock, Upload, Package, ChevronDown, ChevronRight, Settings2, ArrowUpDown, MessageSquare, Eye, FileText, List, Layers, Check, PoundSterling } from 'lucide-react';
import ClaimDetail from '../components/claims/ClaimDetail';
import ClaimFormWrapper from '../components/claims/ClaimFormWrapper';
import ImportClaimsModal from '../components/claims/ImportClaimsModal';
import ClaimCardFieldsModal from '../components/claims/ClaimCardFieldsModal';
import UpdateStatusBadge from '../components/shared/UpdateStatusBadge';
import StatusBadge from '../components/shared/StatusBadge';
import ClaimUpdatesQuickView from '../components/claims/ClaimUpdatesQuickView';
import ClaimQuickViewModal from '../components/claims/ClaimQuickViewModal';
import { formatUKRegistration } from '../components/shared/formatRegistration';
import { format } from 'date-fns';
import { useStatusConfigs } from '../components/shared/StatusConfigContext';
import { getJourneyColor, isExceptionJourney, SECONDARY_STATUSES, JOURNEY_STATUSES, INTERNAL_PHASES, EXTRA_STATUSES } from '@/components/shared/claimStatusV2';
import { getGroupKey, OPEN_GROUP_STATUSES } from '@/components/shared/claimGrouping';
import { OUTCOMES, getClaimOutcome, isExceptionOutcome, isCancelledClaim } from '@/components/shared/claimOutcome';
import { isClosedJourney, isUpdateTrackingClosed, computeClientCommStatusFlag } from '@/components/shared/claimStatusUpdate';
import { useToast } from "@/components/ui/use-toast";
import { sanitizeClaimData } from '@/components/shared/sanitizeClaimData';
import { formatAuthorisingParty, authorisingPartyOrganisation, AUTHORISING_PARTY_LABELS } from '@/components/shared/authorisingParty';
import { claimInvoiceSummary, deriveInvoiceStatus } from '@/components/shared/invoiceChecklist';
import { claimInvoicesChased } from '@/components/shared/invoicingQueue';
import { hireFlagged } from '@/components/shared/hireCharge';
import InvoiceStatusReviewBanner from '../components/claims/InvoiceStatusReviewBanner';
import ClaimDateFilter from '../components/claims/ClaimDateFilter';
import { matchesClaimDate } from '@/components/shared/claimDateFields';
import PullToRefresh from '../components/shared/PullToRefresh';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger } from
"@/components/ui/dropdown-menu";
import { activateOnKey } from '@/lib/a11y';
import { withStatusRules } from '@/components/shared/claimStatusRules';

// ── Repairs table — fixed column widths (global config) ──
// Every column has a fixed width (min = max) so the table never recomputes
// column sizes based on cell content. Sticky right-column offsets are derived
// from these constants so they stay in sync if widths change.
const COL_WIDTHS = {
  client_name: 150, make_model: 150, loss_date: 100, referrer: 140,
  claim_type: 120, insurer: 130, bodyshop: 140, driver_contact_name: 130,
  booking_in_date: 110, ecd: 100, authority_cost_gross: 110, final_repair_cost: 110,
  claim_ref: 120, policy_number: 120, client_phone: 120, business_division: 120,
  vehicle_location: 150, documents: 90, vehicle_damage: 160, referrer_ref: 120,
  client_ref: 120,
  authorising_party: 160,
};
const DEFAULT_COL_WIDTH = 130;
const colWidth = (id) => COL_WIDTHS[id] || DEFAULT_COL_WIDTH;
const REG_W = 112;
const CASE_W = 105, CLIENT_W = 105, STATUS_W = 160, UPDATES_W = 80, INFO_W = 52;

// Sort options — shared by the desktop select and the phone sort menu
const SORT_OPTIONS = [
{ value: 'priority', label: 'Sort: Priority', short: 'Priority' },
{ value: 'created_desc', label: 'Sort: Created (Newest)', short: 'Newest' },
{ value: 'created_asc', label: 'Sort: Created (Oldest)', short: 'Oldest' },
{ value: 'loss_desc', label: 'Sort: Accident Date (Newest)', short: 'Accident ↓' },
{ value: 'loss_asc', label: 'Sort: Accident Date (Oldest)', short: 'Accident ↑' },
{ value: 'updated_desc', label: 'Sort: Last Updated', short: 'Updated' }];


// Status dot colour map
const STATUS_COLORS = {
  blue: '#3b82f6', green: '#22c55e', orange: '#f97316',
  red: '#ef4444', purple: '#a855f7', yellow: '#eab308', gray: '#6b7280',
  cyan: '#06b6d4', indigo: '#6366f1', amber: '#f59e0b',
};

// Invoicing statuses worth flagging on a claim card — derived from the invoices
// themselves rather than the stored invoice_status field.
const INVOICE_STATUS_ATTENTION = {
  'Not Ready for Invoicing': {
    short: 'Figures', title: 'figures missing',
    chip: 'bg-warning-bg text-warning-fg',
  },
  'Invoice Required - Pending': {
    short: 'Invoices', title: 'invoices still outstanding',
    chip: 'bg-warning-bg text-warning-fg',
  },
  'Invoice Overdue': {
    short: 'Overdue', title: 'invoice overdue',
    chip: 'bg-danger text-on-solid',
  },
};

const calculateUpdateStatus = (claim) => {
  const now = new Date();
  if (isUpdateTrackingClosed(claim)) return 'Gray';
  if (claim.override_active && claim.override_expiry_at && now < new Date(claim.override_expiry_at)) return 'Blue';
  // 48-hour update tracker: based on time since last update or status change
  const lastUpdate = claim.last_updated_at;
  if (lastUpdate) {
    const hours = (now - new Date(lastUpdate)) / 3600000;
    if (hours >= 48) return 'Red';
    if (hours >= 24) return 'Amber';
    return 'Green';
  }
  // No update has ever been logged — never show Green
  const sinceCreated = claim.created_date ? (now - new Date(claim.created_date)) / 3600000 : 48;
  return sinceCreated >= 48 ? 'Red' : 'Amber';
};

// Sub-group key: within a top-level group, further group by the secondary status
// A cancelled job is closed on its own: it never sits in a stage sub-group, so
// whatever stage it was cancelled from is not shown against it.
const getSubGroupKey = (c) => {
  if (isCancelledClaim(c)) return 'Cancelled';
  return c.secondary_status || 'No internal status';
};

// Group claims by sub-group key, sorted by the configured status order.
// `statusOrder` is the ordered list of status names from ClaimStatusConfig.
// Sub-groups not in the config are appended at the end in order of appearance.
const groupBySub = (claims, statusOrder = []) => {
  const map = {};
  const seen = [];
  claims.forEach(c => {
    const k = getSubGroupKey(c);
    if (!map[k]) { map[k] = []; seen.push(k); }
    map[k].push(c);
  });
  const orderIdx = (k) => {
    const i = statusOrder.indexOf(k);
    return i === -1 ? Infinity : i;
  };
  seen.sort((a, b) => {
    const diff = orderIdx(a) - orderIdx(b);
    return diff !== 0 ? diff : seen.indexOf(a) - seen.indexOf(b);
  });
  return seen.map(k => [k, map[k]]);
};

// What the list search looks through: registrations, every reference and number,
// and the people and companies on the claim. Spaces, dashes and slashes are ignored
// (so "VO75 CSU" finds VO75CSU and "001 01 331181" finds 001-01-331181).
const SEARCH_FIELDS = [
  // Vehicles
  'reg', 'tp_reg', 'make_model', 'tp_make_model',
  // Numbers and references
  'job_number', 'claim_ref', 'policy_number', 'referrer_ref', 'client_ref',
  'tp_claim_ref', 'tp_policy_number', 'external_invoice_ref', 'audatex_code',
  'credit_repair_company_account_ref',
  // People and companies
  'client_name', 'driver_contact_name', 'driver_name', 'tp_name', 'tp_driver_contact',
  'insurer', 'tp_insurer', 'broker_name', 'tp_broker_name', 'referrer', 'file_handler',
  'bodyshop', 'credit_repair_company_name', 'authorising_party_name', 'business_division',
  // Contact details
  'client_phone', 'client_email', 'driver_contact_phone', 'driver_contact_email', 'tp_phone', 'tp_email',
];
const squash = (v) => String(v ?? '').toLowerCase().replace(/[\s\-/.]+/g, '');
const claimMatchesSearch = (c, term) => {
  const words = String(term).toLowerCase().trim().split(/\s+/).filter(Boolean);
  const whole = squash(term);
  const fields = SEARCH_FIELDS.map((f) => c[f]).filter((v) => v !== null && v !== undefined && v !== '');
  // Also the invoice numbers recorded in Financials.
  const items = c.invoice_tracker?.items || {};
  Object.values(items).forEach((it) => { if (it?.invoice_number) fields.push(it.invoice_number); });
  const text = fields.map((v) => String(v).toLowerCase()).join(' | ');
  const squashed = fields.map(squash).join('|');
  // The whole term with spacing ignored (a reg or reference typed with spaces),
  // or every word found somewhere on the claim ("orkin ford").
  return (whole && squashed.includes(whole)) || words.every((w) => text.includes(w));
};

// Whether record a was saved more recently than record b (by the server's updated time).
const isNewer = (a, b) => {
  const ta = Date.parse(a?.updated_date || '');
  const tb = Date.parse(b?.updated_date || '');
  if (Number.isNaN(ta)) return false;
  if (Number.isNaN(tb)) return true;
  return ta > tb;
};

// Only the fields this person actually changed. Saves are built from the whole claim
// as it was on their screen, so sending all of it would put back anything a colleague
// saved in the meantime (two people in one claim lost each other's work this way).
const SKIP_KEYS = new Set(['id', 'created_date', 'updated_date', 'created_by']);
const changedFields = (next, prev) => {
  if (!next || !prev || prev.id !== next.id) return next;
  const out = {};
  for (const key of Object.keys(next)) {
    if (SKIP_KEYS.has(key)) continue;
    if (JSON.stringify(next[key]) !== JSON.stringify(prev[key])) out[key] = next[key];
  }
  return out;
};

export default function ClaimsPage() {
  const [searchTerm, setSearchTerm] = useState('');
  // Status filters, one per level.
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [journeyFilter, setJourneyFilter] = useState('');
  const [internalFilter, setInternalFilter] = useState('');
  const [extraFilter, setExtraFilter] = useState('');
  const [claimTypeFilter, setClaimTypeFilter] = useState('');
  const [insurerFilter, setInsurerFilter] = useState('');
  const [authorisingPartyFilter, setAuthorisingPartyFilter] = useState('');
  const [referrerFilter, setReferrerFilter] = useState('');
  const [updateStatusFilter, setUpdateStatusFilter] = useState('');
  // A link from the dashboard can open the list already filtered
  // (?acceptance=awaiting, ?allocation=awaiting).
  const [repairerAcceptanceFilter, setRepairerAcceptanceFilter] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('allocation') === 'awaiting') return 'unallocated';
    return p.get('acceptance') || '';
  });
  const [repairerFilter, setRepairerFilter] = useState('');
  const [businessDivisionFilter, setBusinessDivisionFilter] = useState('');
  const [invoiceFilter, setInvoiceFilter] = useState('');
  // One date filter for the whole list: which date on the claim, and the range.
  const [dateField, setDateField] = useState('date_received');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showFilters, setShowFilters] = useState(() => /[?&](acceptance|allocation)=/.test(window.location.search));
  const [showForm, setShowForm] = useState(false);
  const [selectedClaim, setSelectedClaim] = useState(null);
  const { toast } = useToast();
  const [showArchived, setShowArchived] = useState(false);
  const [showFieldsModal, setShowFieldsModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [hasBackorderedPartsFilter, setHasBackorderedPartsFilter] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [claimIdsWithBackorders, setClaimIdsWithBackorders] = useState(new Set());
  const [sortBy, setSortBy] = useState('priority');
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [collapsedSubGroups, setCollapsedSubGroups] = useState({});
  const [quickViewClaim, setQuickViewClaim] = useState(null);
  const [quickInfoClaim, setQuickInfoClaim] = useState(null);
  // Private jobs (client or third party paying) sit in the one list; this narrows to them.
  const [privateOnly, setPrivateOnly] = useState(false);
  // Phones only: a flat list (most urgent first) or the stage groups, a stage chip
  // filter, and search tucked behind an icon. Tablets and desktop are unchanged.
  const isPhone = useIsMobile();
  const [phoneView, setPhoneView] = useState(() => {
    try { return localStorage.getItem('fm-repairs-phone-view') || 'list'; } catch { return 'list'; }
  });
  const [phoneChip, setPhoneChip] = useState('all');
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  useEffect(() => {
    try { localStorage.setItem('fm-repairs-phone-view', phoneView); } catch { /* storage unavailable */ }
  }, [phoneView]);
  const containerRef = React.useRef(null);
  const scrollRef = React.useRef(null);
  const savedScrollTop = React.useRef(0);
  const queryClient = useQueryClient();
  const { allStatuses: statusConfigs } = useStatusConfigs();

  const { data: currentUser } = useQuery({ queryKey: ['currentUser'], queryFn: () => base44.auth.me() });
  const isInternalUser = currentUser?.user_type === 'internal';
  const isAdminUser = (currentUser?.user_type === 'internal' && ['admin', 'super_admin', 'company_admin'].includes(currentUser?.role));
  const MANDATORY_FIELDS = ['client_name', 'make_model', 'loss_date', 'referrer'];
  const savedFields = currentUser?.claim_card_fields || [];
  const userCardFields = [...MANDATORY_FIELDS, ...savedFields.filter(f => !MANDATORY_FIELDS.includes(f))];
  const TABLE_WIDTH = REG_W + userCardFields.reduce((s, id) => s + colWidth(id), 0) + CASE_W + CLIENT_W + STATUS_W + UPDATES_W + INFO_W;

  const updateUserFieldsMutation = useMutation({
    mutationFn: (fields) => base44.auth.updateMe({ claim_card_fields: fields }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['currentUser'] }),
  });

  const { data: claims = [], isLoading } = useQuery({
    queryKey: ['claims'],
    queryFn: () => base44.entities.Claim.list('-created_date', 5000),
    staleTime: 30000,
    refetchInterval: 30000,
  });

  const { data: backorderedParts = [] } = useQuery({
    queryKey: ['backorderedParts'],
    queryFn: () => base44.entities.BackorderedPart.list(),
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (backorderedParts.length > 0) {
      setClaimIdsWithBackorders(new Set(
        backorderedParts.filter(p => !p.received_by_repairer).map(p => p.claim_id)
      ));
    }
  }, [backorderedParts]);

  // The group headers, in order (Claim Complete and Cancelled sit in the Closed
  // bucket at the bottom). Sub-groups within each are ordered by internal status.
  const availableStatuses = OPEN_GROUP_STATUSES;
  const subGroupOrder = SECONDARY_STATUSES;

  // Collapse all groups by default on load; a link from the dashboard
  // (?group=Invoiced) opens that one group.
  useEffect(() => {
    if (availableStatuses.length > 0) {
      const params = new URLSearchParams(window.location.search);
      const open = params.get('group');
      // Arriving filtered from the dashboard: show every matching claim.
      const showAll = !!(params.get('acceptance') || params.get('allocation'));
      const collapsed = {};
      availableStatuses.forEach(s => { collapsed[s] = !showAll && s !== open; });
      collapsed['__other__'] = !showAll && open !== 'Closed';
      setCollapsedGroups(collapsed);
    }
  }, [availableStatuses.length]);

  const uniqueInsurers = [...new Set(claims.map(c => c.insurer).filter(Boolean))].sort();
  const uniqueAuthorisingParties = [...new Set(
    claims.map(c => authorisingPartyOrganisation(c)).filter(Boolean)
  )].sort();
  const uniqueReferrers = [...new Set(claims.map(c => c.referrer).filter(Boolean))].sort();
  const uniqueRepairers = [...new Set(claims.map(c => c.bodyshop).filter(Boolean))].sort();
  const uniqueBusinessDivisions = [...new Set(claims.map(c => c.business_division).filter(Boolean))].sort();
  const uniqueClaimTypes = [...new Set(claims.map(c => c.claim_type).filter(Boolean))].sort();

  const location = useLocation();
  const navigate = useNavigate();
  const consumedIdRef = useRef(null);
  // A claim opened from another page (the Financials page passes from=Invoicing):
  // closing it goes back to that page rather than to the claims list.
  const returnToRef = useRef(null);
  const [openSection, setOpenSection] = useState('status');
  useEffect(() => {
    const urlParams = new URLSearchParams(location.search);
    const claimId = urlParams.get('id');
    if (claimId && claims.length > 0 && consumedIdRef.current !== claimId) {
      const claim = claims.find(c => c.id === claimId);
      if (claim) {
        consumedIdRef.current = claimId;
        // A link from the Invoicing page opens the claim on its Financials.
        if (urlParams.get('section') === 'financials') setOpenSection('financials');
        returnToRef.current = urlParams.get('from') || null;
        setSelectedClaim(claim);
        navigate(location.pathname, { replace: true });
      }
    }
  }, [claims, location.search, location.pathname, navigate]);

  const [createError, setCreateError] = useState(null);

  const createMutation = useMutation({
    mutationFn: (newClaim) => base44.entities.Claim.create(withStatusRules({}, newClaim)),
    onSuccess: () => { 
      queryClient.invalidateQueries({ queryKey: ['claims'] }); 
      setShowForm(false); 
      setCreateError(null);
    },
    onError: (error) => {
      setCreateError(error?.response?.data?.message || error?.message || 'Failed to create claim. Please try again.');
    },
  });

  // Saves still on their way to the server (see the list sync below).
  const savesInFlight = useRef(0);
  const updateMutation = useMutation({
    mutationFn: ({ id, data }) => base44.entities.Claim.update(id, data),
    onSuccess: (savedClaim) => {
      queryClient.invalidateQueries({ queryKey: ['claims'] });
      // The saved copy replaces the screen's only if it is at least as new: with two
      // saves close together, the first one's reply must not undo the second.
      if (savedClaim) setSelectedClaim((current) => (current && current.id === savedClaim.id && isNewer(current, savedClaim) ? current : savedClaim));
    },
    onError: (error, variables) => {
      // Revert the optimistic UI to the server's actual current state
      const serverClaim = claims.find(c => c.id === variables.id);
      setSelectedClaim(serverClaim || null);
      toast({
        title: "Failed to save changes",
        description: error?.response?.data?.message || error?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  // updatedClaim = the claim with this person's change applied (most callers pass the
  // whole claim); only the fields that differ from the screen's copy are sent.
  // localClaim  = optional full object for immediate UI state before the
  // refetch lands; defaults to updatedClaim for backward compatibility.
  // Resolves true once the change is saved, false if it wasn't (the screen is put
  // back and a message shown by onError), so callers only record what really saved.
  const handleUpdate = async (updatedClaim, localClaim) => {
    const data = sanitizeClaimData(changedFields(updatedClaim, selectedClaim), selectedClaim);
    setSelectedClaim(localClaim || updatedClaim);
    savesInFlight.current += 1;
    try {
      await updateMutation.mutateAsync({ id: updatedClaim.id, data });
      return true;
    } catch {
      return false;
    } finally {
      savesInFlight.current -= 1;
    }
  };

  const clearAllFilters = () => {
    setSearchTerm(''); setOutcomeFilter(''); setJourneyFilter(''); setInternalFilter(''); setExtraFilter(''); setClaimTypeFilter('');
    setInsurerFilter(''); setAuthorisingPartyFilter(''); setReferrerFilter(''); setRepairerFilter('');
    setUpdateStatusFilter(''); setRepairerAcceptanceFilter(''); setHasBackorderedPartsFilter(false);
    setBusinessDivisionFilter(''); setOverdueOnly(false);
    setDateFrom(''); setDateTo(''); setDateField('date_received');
    setInvoiceFilter(''); setPrivateOnly(false);
  };

  const activeFiltersCount = [outcomeFilter, journeyFilter, internalFilter, extraFilter, claimTypeFilter, insurerFilter, authorisingPartyFilter, referrerFilter, repairerFilter, businessDivisionFilter, updateStatusFilter, repairerAcceptanceFilter, hasBackorderedPartsFilter, overdueOnly, privateOnly, dateFrom, dateTo, invoiceFilter].filter(Boolean).length;

  const allClaims = showArchived ? claims : claims.filter(c => !c.archived);
  const isPrivateJob = (c) => c.claim_type === 'Paying Privately' || c.claim_type === '3rd Party Paying Privately';
  const privateCount = allClaims.filter(isPrivateJob).length;
  const tabClaims = privateOnly ? allClaims.filter(isPrivateJob) : allClaims;

  const filteredClaims = tabClaims.filter(c => {
    const matchesSearch = !searchTerm.trim() || claimMatchesSearch(c, searchTerm);
    const matchesStatus = (!outcomeFilter || getClaimOutcome(c) === outcomeFilter)
      && (!journeyFilter || (c.journey_status || c.job_status) === journeyFilter)
      && (!internalFilter || (internalFilter === '__none__' ? !c.secondary_status : c.secondary_status === internalFilter))
      && (!extraFilter || (extraFilter === '__any__' ? !!c.tertiary_status : c.tertiary_status === extraFilter));
    const matchesClaimType = !claimTypeFilter || c.claim_type === claimTypeFilter;
    const matchesInsurer = !insurerFilter || c.insurer === insurerFilter;
    const matchesAuthorisingParty = !authorisingPartyFilter || authorisingPartyOrganisation(c) === authorisingPartyFilter;
    const matchesReferrer = !referrerFilter || c.referrer === referrerFilter;
    const matchesRepairer = !repairerFilter || c.bodyshop === repairerFilter;
    const matchesUpdateStatus = !updateStatusFilter || calculateUpdateStatus(c) === updateStatusFilter;
    let matchesRepairerAcceptance = true;
    if (repairerAcceptanceFilter === 'unallocated') matchesRepairerAcceptance = !c.bodyshop_id && !isCancelledClaim(c) && getClaimOutcome(c) !== 'Total Loss' && !c.hand_over_date;
    else if (repairerAcceptanceFilter === 'awaiting') matchesRepairerAcceptance = c.bodyshop_id && !c.repairer_accepted && !isCancelledClaim(c) && getClaimOutcome(c) !== 'Total Loss' && !c.hand_over_date;
    else if (repairerAcceptanceFilter === 'accepted') matchesRepairerAcceptance = c.repairer_accepted === true;
    const matchesBackorders = !hasBackorderedPartsFilter || claimIdsWithBackorders.has(c.id);
    const matchesBusinessDivision = !businessDivisionFilter || c.business_division === businessDivisionFilter;
    let matchesInvoice = true;
    if (invoiceFilter) {
      const s = claimInvoiceSummary(c);
      if (invoiceFilter === 'owed_to_us') matchesInvoice = s.owedToUs > 0;
      else if (invoiceFilter === 'we_owe') matchesInvoice = s.weOwe > 0;
      // Outstanding = any applicable item not yet paid (or, for close-out
      // documents, not yet received) — an amount is not required. Only a job whose
      // invoicing has started counts: the vehicle is back, or an invoice on it has
      // already gone out, come in or been paid.
      else matchesInvoice = s.outstanding > 0 && claimInvoicesChased(c, s);
    }
    const matchesOverdue = !overdueOnly || calculateUpdateStatus(c) === 'Red' || computeClientCommStatusFlag(c) === 'Red';
    const matchesDate = matchesClaimDate(c, dateField, dateFrom, dateTo);
    return matchesSearch && matchesStatus && matchesClaimType && matchesInsurer && matchesAuthorisingParty && matchesReferrer && matchesRepairer && matchesUpdateStatus && matchesRepairerAcceptance && matchesBackorders && matchesBusinessDivision && matchesInvoice && matchesOverdue && matchesDate;
  }).sort((a, b) => {
    if (sortBy === 'created_asc') return new Date(a.created_date) - new Date(b.created_date);
    if (sortBy === 'created_desc') return new Date(b.created_date) - new Date(a.created_date);
    if (sortBy === 'loss_asc') return new Date(a.loss_date || 0) - new Date(b.loss_date || 0);
    if (sortBy === 'loss_desc') return new Date(b.loss_date || 0) - new Date(a.loss_date || 0);
    if (sortBy === 'updated_desc') return new Date(b.last_updated_at || b.created_date) - new Date(a.last_updated_at || a.created_date);
    // Default: priority sort
    const prio = { Red: 1, Amber: 2, Green: 3, Blue: 3, Gray: 4 };
    const pa = prio[calculateUpdateStatus(a)] || 3, pb = prio[calculateUpdateStatus(b)] || 3;
    if (pa !== pb) return pa - pb;
    return new Date(b.created_date) - new Date(a.created_date);
  });

  // Phone chip filter: "Needs action" is any claim whose case or client update is
  // overdue or due soon; the other chips are the same stage groups as the list.
  const needsAction = (c) => !isUpdateTrackingClosed(c) &&
    (['Red', 'Amber'].includes(calculateUpdateStatus(c)) || ['Red', 'Amber'].includes(computeClientCommStatusFlag(c)));
  const chipMatches = (c, chip) => chip === 'all' || (chip === 'action' ? needsAction(c) : getGroupKey(c) === chip);
  const cardClaims = isPhone ? filteredClaims.filter(c => chipMatches(c, phoneChip)) : filteredClaims;

  // An open claim lives in the page address (?claim=<id>), so it is an ordinary
  // step in the browser's history: the phone's back gesture, the browser's back
  // button and the claim's own Back all close it the same way.
  const urlClaimId = new URLSearchParams(location.search).get('claim');
  const prevUrlClaimId = useRef(urlClaimId);
  const claimPushed = useRef(false);
  // Opening a claim adds its step.
  useEffect(() => {
    if (!selectedClaim) return;
    const params = new URLSearchParams(location.search);
    if (params.get('claim') === selectedClaim.id) return;
    const wasOpen = !!params.get('claim');
    params.set('claim', selectedClaim.id);
    params.delete('section');
    navigate({ search: `?${params.toString()}` }, { replace: wasOpen });
    if (!wasOpen) claimPushed.current = true;
     
  }, [selectedClaim?.id]);
  // Back (gesture or button) took the claim out of the address: close it.
  useEffect(() => {
    if (prevUrlClaimId.current && !urlClaimId && selectedClaim) {
      claimPushed.current = false;
      setSelectedClaim(null);
      setOpenSection('status');
      // Opened from another page: one more step back lands on it, not the list.
      if (returnToRef.current) {
        returnToRef.current = null;
        navigate(-1);
      }
    }
    prevUrlClaimId.current = urlClaimId;
     
  }, [urlClaimId]);
  // Closed on screen: take its step (and an open section's) back off the history.
  useEffect(() => {
    if (selectedClaim || !urlClaimId) return;
    const params = new URLSearchParams(location.search);
    if (claimPushed.current) {
      claimPushed.current = false;
      // Opened from another page, the claims list's own step sits between: skip it too.
      const fromPage = !!returnToRef.current;
      returnToRef.current = null;
      navigate(-((params.get('section') ? 2 : 1) + (fromPage ? 1 : 0)));
    } else {
      params.delete('claim');
      params.delete('section');
      const s = params.toString();
      navigate({ search: s ? `?${s}` : '' }, { replace: true });
    }
     
  }, [selectedClaim]);

  // Hide the global layout header on mobile when a claim detail is open
  useEffect(() => {
    if (selectedClaim) {
      document.body.classList.add('claim-detail-open');
    } else {
      document.body.classList.remove('claim-detail-open');
    }
    return () => document.body.classList.remove('claim-detail-open');
  }, [selectedClaim]);

  // Sync selectedClaim with the latest refetched claims data so that
  // external updates (e.g. wizard saving a PDF directly via Claim.update)
  // are reflected in ClaimDetail without requiring a manual refresh.
  //
  // Only ever a NEWER copy, and never while a save is on its way: the list is refetched
  // every 30 seconds and takes a few seconds to load, so a list that started loading
  // before a save landed would otherwise put the older copy back on screen, and the
  // next save would write that older copy over what was just saved (this lost two
  // recorded referrer invoices on CLM-0007).
  useEffect(() => {
    if (!selectedClaim || savesInFlight.current > 0) return;
    const fresh = claims.find(c => c.id === selectedClaim.id);
    if (fresh && isNewer(fresh, selectedClaim)) {
      setSelectedClaim(fresh);
    }
  }, [claims]);

  // Persist scroll position: save when opening a claim, restore when returning to the list
  useEffect(() => {
    if (selectedClaim && scrollRef.current) {
      savedScrollTop.current = scrollRef.current.scrollTop;
    }
    if (!selectedClaim && scrollRef.current) {
      scrollRef.current.scrollTop = savedScrollTop.current;
    }
  }, [selectedClaim]);

  const toggleGroup = (status) => setCollapsedGroups(p => ({ ...p, [status]: !p[status] }));
  const toggleSubGroup = (groupKey, subKey) => setCollapsedSubGroups(p => {
    const key = `${groupKey}::${subKey}`;
    const current = p[key] !== false; // undefined or true = collapsed
    return { ...p, [key]: !current };
  });
  const isSubGroupCollapsed = (groupKey, subKey) => collapsedSubGroups[`${groupKey}::${subKey}`] !== false;

  const getStatusDot = (statusName) => {
    if (statusName === 'Awaiting BID') return STATUS_COLORS.indigo;
    if (statusName === 'On Site') return STATUS_COLORS.cyan;
    if (statusName === 'Cancelled') return STATUS_COLORS.red;
    const cfg = statusConfigs?.find(s => s.status_name === statusName);
    return STATUS_COLORS[cfg?.color] || STATUS_COLORS[getJourneyColor(statusName)] || '#6b7280';
  };

  const formatDate = (val) => {
    if (!val) return '—';
    try { return format(new Date(val), 'dd/MM/yyyy'); } catch { return val; }
  };

  const CARD_FIELD_CONFIG = {
    client_name: { label: 'Client', render: (c) => c.client_name || '—' },
    make_model: { label: 'Vehicle', render: (c) => c.make_model || '—' },
    loss_date: { label: 'Loss Date', render: (c) => formatDate(c.loss_date) },
    referrer: { label: 'Referrer', render: (c) => c.referrer || '—' },
    insurer: { label: 'Insurer', render: (c) => c.insurer || '—' },
    bodyshop: { label: 'Bodyshop', render: (c) => c.bodyshop || '—' },
    driver_contact_name: { label: 'Driver', render: (c) => c.driver_contact_name || '—' },
    claim_type: { label: 'Type', render: (c) => c.claim_type || '—' },
    booking_in_date: { label: 'Booking In', render: (c) => formatDate(c.booking_in_date) },
    ecd: { label: 'ECD', render: (c) => formatDate(c.ecd) },
    authority_cost_gross: { label: 'Auth Cost', render: (c) => c.authority_cost_gross ? `£${c.authority_cost_gross.toLocaleString()}` : '—' },
    final_repair_cost: { label: 'Final Cost', render: (c) => c.final_repair_cost ? `£${c.final_repair_cost.toLocaleString()}` : '—' },
    claim_ref: { label: 'Claim Ref', render: (c) => c.claim_ref || '—' },
    policy_number: { label: 'Policy No', render: (c) => c.policy_number || '—' },
    client_phone: { label: 'Phone', render: (c) => c.client_phone || '—' },
    business_division: { label: 'Division', render: (c) => c.business_division || '—' },
    vehicle_location: { label: 'Location', render: (c) => c.vehicle_location || '—' },
    documents: { label: 'Docs', render: (c) => { const n = c.file_urls?.length || 0; return n > 0 ? `${n} file${n === 1 ? '' : 's'}` : '—'; } },
    vehicle_damage: { label: 'Damage', render: (c) => c.vehicle_damage || '—' },
    referrer_ref: { label: 'Referrer Ref', render: (c) => c.referrer_ref || '—' },
    client_ref: { label: 'Client Ref', render: (c) => c.client_ref || '—' },
    authorising_party: { label: 'Authorising Party', render: (c) => formatAuthorisingParty(c) || '—' },
  };



  if (showForm) {
    return (
      <div className="h-full overflow-y-auto bg-background p-4" data-wizard>
        {createError && (
          <div className="mb-4 p-3 bg-danger-bg border border-danger/30 rounded-lg text-sm text-danger-fg flex items-start gap-2">
            <span className="font-semibold">Error:</span> {createError}
          </div>
        )}
        <ClaimFormWrapper
          onSubmit={(d) => { setCreateError(null); createMutation.mutate(sanitizeClaimData(d)); }}
          onCancel={() => { setShowForm(false); setCreateError(null); }}
          isSubmitting={createMutation.isPending}
          defaultClaimType={privateOnly ? 'Paying Privately' : ''}
        />
      </div>
    );
  }

  // The claims table row (desktop)
  const renderRow = (claim) => {
    const updateStatus = calculateUpdateStatus(claim);
    const clientCommStatus = computeClientCommStatusFlag(claim) || 'Gray';
    const isSelected = selectedClaim?.id === claim.id;
    const hasBackorder = claimIdsWithBackorders.has(claim.id);
    const isClosedStatus = isUpdateTrackingClosed(claim);
    const isDraft = claim.draft === true;
    const journeyStatus = claim.journey_status || claim.job_status;
    const isException = isExceptionOutcome(getClaimOutcome(claim));

    return (
      <tr
        key={claim.id}
        onClick={() => setSelectedClaim(claim)}
        className={`group border-b border-border cursor-pointer transition-colors text-sm ${
          isSelected
            ? 'bg-info-bg'
            : 'hover:bg-accent'
        }`}
      >
        {/* Sticky left: Reg */}
        <td style={{ width: `${REG_W}px`, minWidth: `${REG_W}px`, maxWidth: `${REG_W}px` }} className={`sticky left-0 z-10 px-2 py-2.5 whitespace-nowrap ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <span
            className="inline-flex items-center justify-center rounded-md bg-[#1e2d4a] text-white font-semibold uppercase"
            style={{ fontSize: '13px', width: '96px', height: '28px', letterSpacing: '0.05em' }}
          >
            {claim.reg ? formatUKRegistration(claim.reg) : ''}
          </span>
        </td>
        {/* Scrollable columns — dynamic based on user's customised fields */}
        {userCardFields.map(fieldId => {
          const cfg = CARD_FIELD_CONFIG[fieldId];
          const val = cfg ? cfg.render(claim) : '—';
          const w = colWidth(fieldId);
          return (
            <td key={fieldId} title={typeof val === 'string' ? val : undefined} style={{ minWidth: `${w}px` }} className="px-2 py-2.5 text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">
              {val}
            </td>
          );
        })}
        {/* Sticky right: Case Update 48hrs badge */}
        <td style={{ width: `${CASE_W}px`, minWidth: `${CASE_W}px`, maxWidth: `${CASE_W}px` }} className={`sticky right-[397px] z-10 px-2 py-2.5 whitespace-nowrap text-center ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <UpdateStatusBadge status={updateStatus} small />
        </td>
        {/* Sticky right: Client Update 48hrs badge */}
        <td style={{ width: `${CLIENT_W}px`, minWidth: `${CLIENT_W}px`, maxWidth: `${CLIENT_W}px` }} className={`sticky right-[292px] z-10 px-2 py-2.5 whitespace-nowrap text-center ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <UpdateStatusBadge status={clientCommStatus} small />
        </td>
        {/* Sticky right: Status + alerts */}
        <td style={{ width: `${STATUS_W}px`, minWidth: `${STATUS_W}px`, maxWidth: `${STATUS_W}px` }} className={`sticky right-[132px] z-10 px-2 py-2.5 whitespace-nowrap ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <div className="flex items-center justify-center gap-1 flex-wrap min-h-[42px]">
            {isDraft && (
              <span className="px-1.5 py-0.5 rounded-md bg-warning-bg text-warning-fg text-xs font-medium leading-none">
                Draft
              </span>
            )}
            {isException && <StatusBadge status={getClaimOutcome(claim)} compact />}
            {!isCancelledClaim(claim) && claim.secondary_status && <StatusBadge status={claim.secondary_status} compact />}
            {!isCancelledClaim(claim) && claim.tertiary_status && <StatusBadge status={claim.tertiary_status} variant="secondary" compact />}
            {hasBackorder && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-danger text-on-solid text-xs font-semibold leading-none shadow-card">
                <Package className="w-2.5 h-2.5" />BO
              </span>
            )}
            {hireFlagged(claim) && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-info-bg text-info-fg text-xs font-semibold leading-none"
                title="Hire to invoice"
              >
                Hire
              </span>
            )}
            {(() => {
              const rc = claim.doc_checklist_received ?? 0;
              const tot = claim.doc_checklist_total ?? 4;
              const outstanding = tot - rc;
              if (outstanding <= 0) return null;
              return (
                <span
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-warning-bg text-warning-fg text-xs font-semibold leading-none"
                  title={`${outstanding} required document${outstanding === 1 ? '' : 's'} outstanding`}
                >
                  <FileText className="w-2.5 h-2.5" />{outstanding}
                </span>
              );
            })()}
            {(() => {
              // Worked out from the invoices themselves, so it can never say
              // invoiced while invoices are still to be raised.
              const inv = deriveInvoiceStatus(claim);
              if (!INVOICE_STATUS_ATTENTION[inv]) return null;
              return (
                <span
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-xs font-semibold leading-none ${INVOICE_STATUS_ATTENTION[inv].chip}`}
                  title={`Invoicing: ${INVOICE_STATUS_ATTENTION[inv].title}`}
                >
                  <FileText className="w-2.5 h-2.5" />{INVOICE_STATUS_ATTENTION[inv].short}
                </span>
              );
            })()}
          </div>
        </td>
        {/* Sticky right: Updates quick view */}
        <td style={{ width: `${UPDATES_W}px`, minWidth: `${UPDATES_W}px`, maxWidth: `${UPDATES_W}px` }} className={`sticky right-[52px] z-10 px-2 py-2.5 whitespace-nowrap text-center ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <button
            onClick={(e) => { e.stopPropagation(); setQuickViewClaim(claim); }}
            className="relative p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
            title="Quick view updates"
          >
            <MessageSquare className="w-4 h-4" />
            {claim.unread_bodyshop_update && (
              <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-success ring-2 ring-card flex-shrink-0" />
            )}
          </button>
        </td>
        {/* Sticky right-end: Quick info view */}
        <td style={{ width: `${INFO_W}px`, minWidth: `${INFO_W}px`, maxWidth: `${INFO_W}px` }} className={`sticky right-0 z-10 px-2 py-2.5 whitespace-nowrap text-center ${isSelected ? 'bg-info-bg' : 'bg-card group-hover:bg-muted'}`}>
          <button
            onClick={(e) => { e.stopPropagation(); setQuickInfoClaim(claim); }}
            className="p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
            title="Quick view call info"
          >
            <Eye className="w-4 h-4" />
          </button>
        </td>
      </tr>
    );
  };

  // Mobile card view for a single claim
  const renderMobileCard = (claim) => {
    const updateStatus = calculateUpdateStatus(claim);
    const clientCommStatus = computeClientCommStatusFlag(claim) || 'Gray';
    const hasBackorder = claimIdsWithBackorders.has(claim.id);
    const isClosedStatus = isUpdateTrackingClosed(claim);
    const isDraft = claim.draft === true;
    const journeyStatus = claim.journey_status || claim.job_status;
    const isException = isExceptionOutcome(getClaimOutcome(claim));
    return (
      <div role="button" tabIndex={0} onKeyDown={activateOnKey}
        key={claim.id}
        onClick={() => setSelectedClaim(claim)}
        className="px-4 py-3 border-b border-border cursor-pointer active:bg-muted transition-colors"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="inline-flex items-center justify-center rounded-md bg-[#1e2d4a] text-white font-semibold uppercase flex-shrink-0"
            style={{ fontSize: '13px', width: '96px', height: '28px', letterSpacing: '0.05em' }}
          >
            {claim.reg ? formatUKRegistration(claim.reg) : '—'}
          </span>
          <div className="flex items-center gap-1 flex-shrink-0">
            {isDraft && (
              <span className="px-1.5 py-0.5 rounded-full bg-warning-bg text-warning-fg text-xs font-medium">
                Draft
              </span>
            )}
            {!isClosedStatus && <UpdateStatusBadge status={updateStatus} small />}
            {!isClosedStatus && <UpdateStatusBadge status={clientCommStatus} small />}
            {hasBackorder && (
              <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-danger-bg text-danger-fg text-xs font-medium">
                <Package className="w-2.5 h-2.5" />BO
              </span>
            )}
            {hireFlagged(claim) && (
              <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-info-bg text-info-fg text-xs font-medium">
                Hire
              </span>
            )}

            <button
              onClick={(e) => { e.stopPropagation(); setQuickViewClaim(claim); }}
              className="relative p-1 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
              title="Quick view updates"
            >
              <MessageSquare className="w-4 h-4" />
              {claim.unread_bodyshop_update && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-success ring-2 ring-card flex-shrink-0" />
              )}
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); setQuickInfoClaim(claim); }}
              className="p-1 rounded-md text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
              title="Quick view call info"
            >
              <Eye className="w-4 h-4" />
            </button>
            <ChevronRight className="w-4 h-4 text-muted-foreground ml-1" />
          </div>
        </div>
        <div className="mt-1.5 flex flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground truncate">{claim.client_name || 'No client name'}</span>
          {(claim.make_model || claim.loss_date) && (
            <span className="text-xs text-muted-foreground truncate">{[claim.make_model, claim.loss_date && `Loss ${formatDate(claim.loss_date)}`].filter(Boolean).join(' · ')}</span>
          )}
          {claim.referrer && <span className="text-xs text-muted-foreground truncate">{claim.referrer}</span>}
          {(isException || (!isCancelledClaim(claim) && (claim.secondary_status || claim.tertiary_status)) || INVOICE_STATUS_ATTENTION[deriveInvoiceStatus(claim)]) && (
            <div className="mt-1 flex flex-wrap gap-1 items-center">
              {isException && <StatusBadge status={getClaimOutcome(claim)} />}
              {!isCancelledClaim(claim) && claim.secondary_status && <StatusBadge status={claim.secondary_status} />}
              {!isCancelledClaim(claim) && claim.tertiary_status && <StatusBadge status={claim.tertiary_status} variant="secondary" />}
              {(() => {
                const inv = INVOICE_STATUS_ATTENTION[deriveInvoiceStatus(claim)];
                if (!inv) return null;
                return (
                  <span className={`px-1.5 py-0.5 rounded-full text-xs font-medium leading-none ${inv.chip}`} title={`Invoicing: ${inv.title}`}>
                    {inv.title}
                  </span>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Phone row: two plain lines (reg and client; internal status and repairer) and a
  // third only when an update is overdue or due soon. Everything else is on the claim.
  const renderPhoneRow = (claim) => {
    const caseFlag = calculateUpdateStatus(claim);
    const clientFlag = computeClientCommStatusFlag(claim);
    const closed = isUpdateTrackingClosed(claim);
    let flag = null;
    if (!closed) {
      if (caseFlag === 'Red') flag = ['danger', 'Case update overdue'];
      else if (clientFlag === 'Red') flag = ['danger', 'Client update overdue'];
      else if (caseFlag === 'Amber') flag = ['warning', 'Case update due soon'];
      else if (clientFlag === 'Amber') flag = ['warning', 'Client update due soon'];
    }
    const outcome = getClaimOutcome(claim);
    const line2 = [isExceptionOutcome(outcome) ? outcome : null, isCancelledClaim(claim) ? null : claim.secondary_status, claim.bodyshop].filter(Boolean).join(' · ');
    return (
      <div
        key={claim.id}
        className="relative flex items-center [&+&]:before:absolute [&+&]:before:top-0 [&+&]:before:left-3.5 [&+&]:before:right-0 [&+&]:before:h-px [&+&]:before:bg-border"
      >
      <button
        type="button"
        onClick={() => setSelectedClaim(claim)}
        className="flex-1 min-w-0 flex items-center gap-3 pl-3.5 pr-1 py-3 text-left active:bg-muted"
      >
        <span className="flex-1 min-w-0">
          <span className="flex flex-nowrap items-center gap-2 min-w-0">
            <span className="flex-shrink-0 rounded-[5px] bg-primary text-primary-foreground px-1.5 py-0.5 text-xs font-bold tracking-wider tabular-nums whitespace-nowrap">
              {claim.reg ? formatUKRegistration(claim.reg) : 'No reg'}
            </span>
            <span className="min-w-0 text-[15px] font-semibold truncate m-ellipsis">{claim.client_name || 'No client name'}</span>
            {claim.draft === true && <span className="flex-shrink-0 text-xs font-medium text-warning-fg">Draft</span>}
            {claim.unread_bodyshop_update && <span className="flex-shrink-0 w-2 h-2 rounded-full bg-info" title="New update from the repairer" aria-label="New update from the repairer" />}
          </span>
          {line2 && <span className="block text-[13px] text-muted-foreground truncate m-ellipsis mt-0.5">{line2}</span>}
          {flag && (
            <span className={`flex items-center gap-1.5 mt-1 text-xs font-semibold ${flag[0] === 'danger' ? 'text-danger-fg' : 'text-warning-fg'}`}>
              <span className={`w-[7px] h-[7px] rounded-full ${flag[0] === 'danger' ? 'bg-danger' : 'bg-warning'}`} aria-hidden="true" />{flag[1]}
            </span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={() => setQuickInfoClaim(claim)}
        aria-label={`Quick view ${claim.reg || 'claim'}`}
        title="Quick view"
        className="flex-shrink-0 self-stretch w-12 flex items-center justify-center text-muted-foreground active:bg-muted active:text-foreground"
      >
        <Eye className="w-5 h-5" />
      </button>
      </div>
    );
  };
  const phoneGroup = (label, claims, key, collapsible) => {
    if (!claims.length) return null;
    const collapsed = collapsible && collapsedGroups[key];
    return (
      <div key={key}>
        {collapsible ? (
          // The whole bar opens/closes the group, not just the word.
          <button
            type="button"
            onClick={() => toggleGroup(key)}
            aria-expanded={!collapsed}
            className="w-full flex items-center justify-between gap-2 px-5 pt-3.5 pb-1.5 text-[12.5px] font-medium text-muted-foreground text-left active:bg-muted/60 rounded-lg"
          >
            <span className="flex items-center gap-1 min-w-0">
              {collapsed ? <ChevronRight className="w-3.5 h-3.5 flex-shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 flex-shrink-0" />}{label}
            </span>
            <span className="tabular-nums">{claims.length}</span>
          </button>
        ) : (
          <div className="flex items-center justify-between px-5 pt-3.5 pb-1.5 text-[12.5px] font-medium text-muted-foreground">
            <span>{label}</span>
            <span className="tabular-nums">{claims.length}</span>
          </div>
        )}
        {!collapsed && (
          <div className="mx-3 rounded-2xl bg-card shadow-card overflow-hidden">{claims.map(renderPhoneRow)}</div>
        )}
      </div>
    );
  };

  const claimsListView = (
    <div className="flex flex-col h-full min-h-0 bg-card max-md:bg-transparent lg:rounded-xl lg:border lg:border-border overflow-hidden lg:shadow-card" data-list-shell>
      <ImportClaimsModal isOpen={showImportModal} onClose={() => setShowImportModal(false)}
        onImportComplete={() => { queryClient.invalidateQueries({ queryKey: ['claims'] }); setShowImportModal(false); }} />
      <ClaimCardFieldsModal isOpen={showFieldsModal} onClose={() => setShowFieldsModal(false)}
        selectedFields={userCardFields} onSave={(fields) => updateUserFieldsMutation.mutate(fields)} />

      {/* Top bar */}
      <div className="flex items-center justify-between gap-3 px-4 lg:px-5 py-3 md:border-b border-border flex-shrink-0">
        <div className="min-w-0">
          <h1 className="text-page-title hidden md:block">Repairs</h1>
          {/* Phones: Paying privately filter / archived live behind the title */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="md:hidden flex items-center gap-1">
                <span className="text-[26px] font-bold tracking-tight leading-tight">{privateOnly ? 'Paying privately' : 'Repairs'}</span>
                <ChevronDown className="w-5 h-5 mt-1 text-muted-foreground" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuItem onSelect={() => setPrivateOnly(!privateOnly)}>
                <span className="flex-1">Paying privately only</span><span className="text-xs text-muted-foreground mr-2">{privateCount}</span>{privateOnly && <Check className="w-4 h-4" />}
              </DropdownMenuItem>
              {isInternalUser && (
                <DropdownMenuItem onSelect={() => setShowArchived(!showArchived)}>
                  <span className="flex-1">Include archived</span>{showArchived && <Check className="w-4 h-4" />}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {!isLoading && (
            <p className="text-xs text-muted-foreground mt-0.5">
              {filteredClaims.length} {filteredClaims.length === 1 ? 'claim' : 'claims'}{showArchived ? ', archived included' : ''}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {/* Desktop-only buttons */}
          <button onClick={() => setShowFieldsModal(true)}
            className="hidden lg:flex items-center gap-1.5 h-8 px-3 rounded-xl text-[13px] font-medium border border-input bg-card text-foreground shadow-card hover:bg-accent transition-colors"
            title="Choose the columns shown">
            <Settings2 className="w-4 h-4" />Columns
          </button>
          {isInternalUser && (
            <>
              <button onClick={() => setShowArchived(!showArchived)}
                aria-pressed={showArchived}
                className={`hidden lg:flex items-center gap-1.5 h-8 px-3 rounded-lg text-[13px] font-medium border transition-colors ${showArchived ? 'bg-surface-selected border-input text-foreground' : 'border-input bg-card text-foreground shadow-card hover:bg-accent'}`}>
                <Archive className="w-4 h-4" />{showArchived ? 'Hide archived' : 'Archived'}
              </button>
              <button onClick={() => setShowImportModal(true)}
                className="hidden lg:flex items-center gap-1.5 h-8 px-3 rounded-xl text-[13px] font-medium border border-input bg-card text-foreground shadow-card hover:bg-accent transition-colors">
                <Upload className="w-4 h-4" />Import
              </button>
            </>
          )}
          {/* Phones: list or grouped by stage; search sits behind the magnifier; New claim floats */}
          <button
            type="button"
            onClick={() => setPhoneView(v => (v === 'list' ? 'groups' : 'list'))}
            aria-label={phoneView === 'list' ? 'Show grouped by stage' : 'Show as one list'}
            title={phoneView === 'list' ? 'Grouped by stage' : 'One list'}
            className="md:hidden flex items-center justify-center w-10 h-10 rounded-xl active:bg-muted">
            {phoneView === 'list' ? <Layers className="w-5 h-5" /> : <List className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => setPhoneSearchOpen(o => !o)}
            aria-label="Search claims"
            aria-expanded={phoneSearchOpen || !!searchTerm}
            className={`md:hidden flex items-center justify-center w-10 h-10 rounded-xl transition-colors ${phoneSearchOpen || searchTerm ? 'bg-surface-selected' : 'active:bg-muted'}`}>
            <Search className="w-5 h-5" />
          </button>
          <button onClick={() => setShowForm(true)}
            className="hidden md:flex items-center gap-1.5 h-8 px-3 rounded-lg text-[13px] font-semibold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shadow-card">
            <Plus className="w-4 h-4" /><span>New claim</span>
          </button>
        </div>
      </div>
      {!selectedClaim && <button
        type="button"
        onClick={() => setShowForm(true)}
        className="md:hidden fixed right-4 z-30 flex items-center gap-1.5 h-12 pl-3.5 pr-4 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold shadow-raised active:scale-95 transition-transform"
        style={{ bottom: 'calc(72px + env(safe-area-inset-bottom, 0px))' }}>
        <Plus className="w-[18px] h-[18px]" />New claim
      </button>}

      {/* Search + filters bar (on phones only while search is open) */}
      <div className={`${phoneSearchOpen || searchTerm ? 'flex' : 'hidden'} md:flex flex-col lg:flex-row lg:items-center gap-3 px-5 py-2.5 border-b border-border flex-shrink-0 bg-muted`}>
        <div className="relative flex-1 w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-subtle" aria-hidden="true" />
          <input
            autoFocus={isPhone && phoneSearchOpen && !searchTerm}
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Search reg, claim no., any reference, client, driver, third party, invoice no…"
            aria-label="Search claims"
            className="w-full pl-8 pr-3 py-2 text-sm bg-card border border-border rounded-lg focus:outline-none focus:border-ring focus:ring-2 focus:ring-ring/20 text-foreground placeholder:text-ink-subtle transition-all"
          />
        </div>

        <div className="flex items-center gap-2 lg:gap-3 w-full lg:w-auto flex-nowrap">
          {/* Overdue-only toggle */}
          <button
            onClick={() => setOverdueOnly(!overdueOnly)}
            className={`flex items-center gap-1 lg:gap-1.5 px-2 lg:px-3 py-1.5 rounded-lg text-xs lg:text-xs font-medium border transition-all flex-shrink-0 ${
              overdueOnly
                ? 'bg-danger-bg border-danger/30 text-danger-fg'
                : 'border-border text-muted-foreground hover:bg-card hover:border-input'
            }`}
            title="Show only claims with an overdue Case or Client 48hr update"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Overdue Only</span>
            <span className="sm:hidden">Overdue</span>
          </button>
          {/* Privately paying jobs only (client or third party paying) */}
          <button
            onClick={() => setPrivateOnly(!privateOnly)}
            aria-pressed={privateOnly}
            className={`flex items-center gap-1 lg:gap-1.5 px-2 lg:px-3 py-1.5 rounded-lg text-xs font-medium border transition-all flex-shrink-0 ${
              privateOnly
                ? 'bg-info-bg border-info/30 text-info-fg'
                : 'border-border text-muted-foreground hover:bg-card hover:border-input'
            }`}
            title="Show only privately paying jobs (client or third party paying)"
          >
            <PoundSterling className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Paying Privately</span>
            <span className="sm:hidden">Private</span>
            <span className="opacity-70">{privateCount}</span>
          </button>
          {/* Sort — select on desktop, compact icon menu on phones */}
          <select value={sortBy} onChange={e => setSortBy(e.target.value)}
            className="hidden lg:block px-2 py-1.5 text-xs bg-card border border-border rounded-lg text-foreground focus:outline-none focus:border-ring cursor-pointer">
            {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                title="Sort claims"
                className="lg:hidden flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium border border-border text-muted-foreground bg-card flex-shrink-0">
                <ArrowUpDown className="w-3.5 h-3.5" />
                <span>{(SORT_OPTIONS.find(o => o.value === sortBy) || SORT_OPTIONS[0]).short}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {SORT_OPTIONS.map(o =>
                <DropdownMenuItem
                  key={o.value}
                  onSelect={() => setSortBy(o.value)}
                  className={sortBy === o.value ? 'bg-info-bg text-info-fg' : ''}>
                  {o.label.replace('Sort: ', '')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Quick filter dropdowns */}
          <button onClick={() => setShowFilters(!showFilters)}
            className={`hidden md:flex items-center gap-1 lg:gap-1.5 px-2 lg:px-3 py-1.5 rounded-lg text-xs lg:text-xs font-medium border transition-all flex-shrink-0 ${activeFiltersCount > 0 ? 'bg-info-bg border-info/30 text-info-fg' : 'border-border text-muted-foreground hover:bg-card hover:border-input'}`}>
            <Filter className="w-3.5 h-3.5" />
            Filters{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}
          </button>
          {activeFiltersCount > 0 && (
            <button onClick={clearAllFilters} title="Clear filters" className="p-1.5 text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"><X className="w-3.5 h-3.5" /></button>
          )}
        </div>
      </div>

      {/* Phones: Filters, stage chips you swipe through, and the List / Grouped switch */}
      {isPhone && (
        <div className="md:hidden flex-shrink-0">
          <div className="flex gap-1.5 overflow-x-auto px-4 pt-1 pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Show">
            {[
              { key: 'all', label: 'All' },
              { key: 'action', label: 'Needs action' },
              ...availableStatuses.map(s => ({ key: s, label: s })),
            ].map(({ key, label }) => {
              const n = filteredClaims.filter(c => chipMatches(c, key)).length;
              if (key !== 'all' && key !== 'action' && n === 0) return null;
              const on = phoneChip === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPhoneChip(key)}
                  aria-pressed={on}
                  className={`flex-shrink-0 inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full border text-[13px] font-medium whitespace-nowrap transition-colors ${on ? 'bg-primary border-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground'}`}>
                  {key === 'action' && <span className="w-1.5 h-1.5 rounded-full bg-danger" aria-hidden="true" />}
                  {label}
                  <span className={`text-[12px] font-semibold tabular-nums ${on ? '' : 'text-foreground'}`}>{n}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowFilters(s => !s)}
              className={`flex-shrink-0 inline-flex items-center gap-1.5 h-[34px] px-3 rounded-full border text-[13px] font-medium ${activeFiltersCount > 0 || showFilters ? 'bg-info-bg border-info/30 text-info-fg' : 'border-border bg-card text-muted-foreground'}`}>
              <Filter className="w-3.5 h-3.5" />Filters{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}
            </button>
          </div>
        </div>
      )}

      {/* Filter panel */}
      {showFilters && (
        <div className="px-5 py-3 border-b border-border bg-muted flex-shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {[
              { label: 'Claim Type', value: claimTypeFilter, onChange: setClaimTypeFilter, options: uniqueClaimTypes },
              { label: 'Insurer', value: insurerFilter, onChange: setInsurerFilter, options: uniqueInsurers },
              { label: 'Authorising Party', value: authorisingPartyFilter, onChange: setAuthorisingPartyFilter, options: uniqueAuthorisingParties },
              { label: 'Referrer', value: referrerFilter, onChange: setReferrerFilter, options: uniqueReferrers },
              { label: 'Repairer', value: repairerFilter, onChange: setRepairerFilter, options: uniqueRepairers },
              { label: 'Business Division', value: businessDivisionFilter, onChange: setBusinessDivisionFilter, options: uniqueBusinessDivisions },
            ].map(f => (
              <div key={f.label}>
                <label className="block text-xs font-medium text-muted-foreground mb-0.5">{f.label}</label>
                <select value={f.value} onChange={e => f.onChange(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                  <option value="">All {f.label}s</option>
                  {f.options.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
            ))}
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Outcome</label>
              <select value={outcomeFilter} onChange={e => setOutcomeFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All outcomes</option>
                {OUTCOMES.map(o => <option key={o.value} value={o.value}>{o.value}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Customer journey status</label>
              <select value={journeyFilter} onChange={e => setJourneyFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All customer journey stages</option>
                {[...new Set(JOURNEY_STATUSES.map(s => s.name))].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Internal status</label>
              <select value={internalFilter} onChange={e => setInternalFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All internal statuses</option>
                <option value="__none__">None set</option>
                {INTERNAL_PHASES.map(p => (
                  <optgroup key={p.id} label={p.label}>
                    {p.statuses.map(n => <option key={n} value={n}>{n}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Extra status</label>
              <select value={extraFilter} onChange={e => setExtraFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All</option>
                <option value="__any__">Any extra status</option>
                {EXTRA_STATUSES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Update Status</label>
              <select value={updateStatusFilter} onChange={e => setUpdateStatusFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All</option>
                <option value="Red">Overdue</option>
                <option value="Amber">Due Soon</option>
                <option value="Green">On Track</option>
                <option value="Blue">Override</option>
                <option value="Gray">Closed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Repairer</label>
              <select value={repairerAcceptanceFilter} onChange={e => setRepairerAcceptanceFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All</option>
                <option value="unallocated">Awaiting allocation</option>
                <option value="awaiting">Allocated, awaiting acceptance</option>
                <option value="accepted">Accepted</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Backordered Parts</label>
              <select value={hasBackorderedPartsFilter ? 'true' : ''} onChange={e => setHasBackorderedPartsFilter(e.target.value === 'true')}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All</option>
                <option value="true">Has Backorders</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-0.5">Invoicing</label>
              <select value={invoiceFilter} onChange={e => setInvoiceFilter(e.target.value)}
                className="w-full px-2 py-1 text-xs bg-card border border-border rounded text-foreground focus:outline-none">
                <option value="">All</option>
                <option value="outstanding">Outstanding invoices</option>
                <option value="owed_to_us">Owed to us</option>
                <option value="we_owe">We owe</option>
              </select>
            </div>
            <ClaimDateFilter
              field={dateField}
              onFieldChange={setDateField}
              from={dateFrom}
              onFromChange={setDateFrom}
              to={dateTo}
              onToChange={setDateTo}
            />
          </div>
        </div>
      )}

      {/* Claims the old accounts email marked invoiced while invoices are outstanding — admins only */}
      {isAdminUser &&
        <InvoiceStatusReviewBanner claims={allClaims} onOpenClaim={(claim) => setSelectedClaim(claim)} />
      }

      {/* List / Table */}
      <div ref={scrollRef} className="flex-1 overflow-auto min-h-0" data-list-body style={{WebkitOverflowScrolling: 'touch'}}>
        {isLoading ? (
          <div className="p-4 space-y-2" aria-busy="true" aria-label="Loading claims">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-4 rounded-lg px-2 py-2.5">
                <div className="h-4 w-20 rounded bg-muted animate-pulse" />
                <div className="h-4 flex-1 rounded bg-muted animate-pulse" />
                <div className="h-4 w-32 rounded bg-muted animate-pulse" />
                <div className="h-5 w-24 rounded-full bg-muted animate-pulse" />
              </div>
            ))}
          </div>
        ) : filteredClaims.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-32 gap-2">
            <p className="text-sm text-muted-foreground">{activeFiltersCount > 0 ? 'No claims match your filters' : 'No claims found'}</p>
            {activeFiltersCount > 0
              ? <button onClick={clearAllFilters} className="text-[13px] text-link hover:underline">Clear filters</button>
              : <button onClick={() => setShowForm(true)} className="text-[13px] text-link hover:underline">Create the first claim</button>
            }
          </div>
        ) : (
          <>
            {/* ── PHONE: "Needs action today" then everything else, or grouped by stage ── */}
            {isPhone && (
              <div className="md:hidden pb-28">
                {cardClaims.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-10">No claims in this view.</p>
                ) : phoneView === 'list' ? (
                  <>
                    {phoneGroup('Needs action today', cardClaims.filter(needsAction), 'phone-action', false)}
                    {phoneGroup(cardClaims.some(needsAction) ? 'Everything else' : 'Claims', cardClaims.filter(c => !needsAction(c)), 'phone-rest', false)}
                  </>
                ) : (
                  <>
                    {availableStatuses.map(g => phoneGroup(g, cardClaims.filter(c => getGroupKey(c) === g), g, true))}
                    {phoneGroup('Closed', cardClaims.filter(c => !availableStatuses.includes(getGroupKey(c))), '__other__', true)}
                  </>
                )}
              </div>
            )}

            {/* ── TABLET card list (md to xl) ── */}
            <div className="xl:hidden" hidden={isPhone}>
              {availableStatuses.map(statusGroup => {
                const claimsInGroup = cardClaims.filter(c => getGroupKey(c) === statusGroup);
                 if (claimsInGroup.length === 0) return null;
                 const isCollapsed = collapsedGroups[statusGroup];
                 const dotColor = getStatusDot(statusGroup);
                 return (
                   <React.Fragment key={statusGroup}>
                     <div role="button" tabIndex={0} onKeyDown={activateOnKey}
                       className="flex items-center gap-2 px-4 py-2 bg-muted cursor-pointer select-none border-b border-border"
                      onClick={() => toggleGroup(statusGroup)}
                    >
                      {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: dotColor }} />
                      <span className="text-sm font-semibold text-foreground">{statusGroup}</span>
                      <span className="text-xs text-muted-foreground ml-1">{claimsInGroup.length}</span>
                    </div>
                    {!isCollapsed && groupBySub(claimsInGroup, subGroupOrder).map(([subKey, subClaims]) => {
                      const hasSubHeader = claimsInGroup.length > subClaims.length;
                      const subCollapsed = hasSubHeader && isSubGroupCollapsed(statusGroup, subKey);
                      return (
                      <React.Fragment key={subKey}>
                        {hasSubHeader && (
                          <div role="button" tabIndex={0} onKeyDown={activateOnKey}
                            className="flex items-center gap-1.5 px-10 py-1.5 bg-muted/50 border-b border-border cursor-pointer select-none hover:bg-accent"
                            onClick={(e) => { e.stopPropagation(); toggleSubGroup(statusGroup, subKey); }}
                          >
                            {subCollapsed ? <ChevronRight className="w-3 h-3 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 text-muted-foreground" />}
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getStatusDot(subKey) }} />
                            <span className="text-sm font-semibold text-muted-foreground">{subKey}</span>
                            <span className="text-xs text-muted-foreground font-normal">{subClaims.length}</span>
                          </div>
                        )}
                        {!subCollapsed && subClaims.map(renderMobileCard)}
                      </React.Fragment>
                      );
                    })}
                        </React.Fragment>
                        );
                        })}
                    {(() => {
                    const known = new Set(availableStatuses);
                    const ungrouped = cardClaims.filter(c => {
                    const st = getGroupKey(c);
                    return !known.has(st);
                    });
                    if (ungrouped.length === 0) return null;
                    const isCollapsed = collapsedGroups['__other__'];
                    return (
                    <React.Fragment>
                    <div role="button" tabIndex={0} onKeyDown={activateOnKey} className="flex items-center gap-2 px-4 py-2 bg-muted cursor-pointer select-none border-b border-border" onClick={() => toggleGroup('__other__')}>
                      {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                      <span className="w-2 h-2 rounded-full bg-muted-foreground/50 flex-shrink-0" />
                      <span className="text-sm font-semibold text-foreground">Closed</span>
                      <span className="text-xs text-muted-foreground ml-1">{ungrouped.length}</span>
                    </div>
                    {!isCollapsed && groupBySub(ungrouped, subGroupOrder).map(([subKey, subClaims]) => {
                      const hasSubHeader = ungrouped.length > subClaims.length;
                      const subCollapsed = hasSubHeader && isSubGroupCollapsed('__other__', subKey);
                      return (
                      <React.Fragment key={subKey}>
                        {hasSubHeader && (
                          <div role="button" tabIndex={0} onKeyDown={activateOnKey}
                            className="flex items-center gap-1.5 px-10 py-1.5 bg-muted/50 border-b border-border cursor-pointer select-none hover:bg-accent"
                            onClick={(e) => { e.stopPropagation(); toggleSubGroup('__other__', subKey); }}
                          >
                            {subCollapsed ? <ChevronRight className="w-3 h-3 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 text-muted-foreground" />}
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getStatusDot(subKey) }} />
                            <span className="text-sm font-semibold text-muted-foreground">{subKey}</span>
                            <span className="text-xs text-muted-foreground font-normal">{subClaims.length}</span>
                          </div>
                        )}
                        {!subCollapsed && subClaims.map(renderMobileCard)}
                      </React.Fragment>
                      );
                    })}
                    </React.Fragment>
                    );
                    })()}
            </div>

            {/* ── DESKTOP table (≥ xl) ── */}
            <table className="hidden xl:table w-full" style={{ minWidth: `${TABLE_WIDTH}px` }}>
              <thead className="sticky top-0 bg-card z-10">
                <tr className="border-b border-border">
                  <th title="Reg" style={{ width: `${REG_W}px`, minWidth: `${REG_W}px`, maxWidth: `${REG_W}px`, verticalAlign: 'bottom' }} className="sticky left-0 z-20 bg-card px-2 py-2 text-left text-xs font-semibold text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">Reg</th>
                  {userCardFields.map(fieldId => {
                    const w = colWidth(fieldId);
                    const label = CARD_FIELD_CONFIG[fieldId]?.label || fieldId;
                    return (
                      <th key={fieldId} title={label} style={{ minWidth: `${w}px`, verticalAlign: 'bottom' }} className="px-2 py-2 text-left text-xs font-semibold text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">{label}</th>
                    );
                  })}
                  <th title="Case Update 48hrs" style={{ width: `${CASE_W}px`, minWidth: `${CASE_W}px`, maxWidth: `${CASE_W}px`, verticalAlign: 'bottom' }} className="sticky right-[397px] z-20 bg-card px-2 py-2 text-center text-xs font-semibold text-muted-foreground whitespace-normal leading-[1.15]">
                    <div className="flex flex-col items-center">
                      <span>CASE</span>
                      <span>48HRS</span>
                    </div>
                  </th>
                  <th title="Client Update 48hrs" style={{ width: `${CLIENT_W}px`, minWidth: `${CLIENT_W}px`, maxWidth: `${CLIENT_W}px`, verticalAlign: 'bottom' }} className="sticky right-[292px] z-20 bg-card px-2 py-2 text-center text-xs font-semibold text-muted-foreground whitespace-normal leading-[1.15]">
                    <div className="flex flex-col items-center">
                      <span>CLIENT</span>
                      <span>48HRS</span>
                    </div>
                  </th>
                  <th title="Status" style={{ width: `${STATUS_W}px`, minWidth: `${STATUS_W}px`, maxWidth: `${STATUS_W}px`, verticalAlign: 'bottom' }} className="sticky right-[132px] z-20 bg-card px-2 py-2 text-center text-xs font-semibold text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">Status</th>
                  <th title="Updates" style={{ width: `${UPDATES_W}px`, minWidth: `${UPDATES_W}px`, maxWidth: `${UPDATES_W}px`, verticalAlign: 'bottom' }} className="sticky right-[52px] z-20 bg-card px-2 py-2 text-center text-xs font-semibold text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">Updates</th>
                  <th title="Info" style={{ width: `${INFO_W}px`, minWidth: `${INFO_W}px`, maxWidth: `${INFO_W}px`, verticalAlign: 'bottom' }} className="sticky right-0 z-20 bg-card px-2 py-2 text-center text-xs font-semibold text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis">Info</th>
                </tr>
              </thead>
              <tbody>
                {availableStatuses.map(statusGroup => {
                  const claimsInGroup = filteredClaims.filter(c => getGroupKey(c) === statusGroup);
                  if (claimsInGroup.length === 0) return null;
                   const isCollapsed = collapsedGroups[statusGroup];
                  const dotColor = getStatusDot(statusGroup);
                  return (
                    <React.Fragment key={statusGroup}>
                      <tr
                        className="bg-muted cursor-pointer select-none hover:bg-accent"
                        onClick={() => toggleGroup(statusGroup)}
                      >
                        <td colSpan={userCardFields.length + 6} className="p-0">
                          <div className="sticky left-0 z-10 flex w-fit items-center gap-2 px-4 py-2">
                            {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: dotColor }} />
                            <span className="text-sm font-semibold text-foreground">{statusGroup}</span>
                            <span className="text-xs text-muted-foreground font-normal ml-1">{claimsInGroup.length}</span>
                          </div>
                        </td>
                      </tr>
                      {!isCollapsed && groupBySub(claimsInGroup, subGroupOrder).map(([subKey, subClaims]) => {
                        const hasSubHeader = claimsInGroup.length > subClaims.length;
                        const subCollapsed = hasSubHeader && isSubGroupCollapsed(statusGroup, subKey);
                        return (
                        <React.Fragment key={subKey}>
                          {hasSubHeader && (
                            <tr
                              className="bg-muted/50 cursor-pointer select-none hover:bg-accent"
                              onClick={(e) => { e.stopPropagation(); toggleSubGroup(statusGroup, subKey); }}
                            >
                              <td colSpan={userCardFields.length + 6} className="p-0">
                                <div className="sticky left-0 z-10 flex w-fit items-center gap-2 pl-12 px-4 py-1">
                                  {subCollapsed ? <ChevronRight className="w-3 h-3 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 text-muted-foreground" />}
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getStatusDot(subKey) }} />
                                  <span className="text-sm font-semibold text-muted-foreground">{subKey}</span>
                                  <span className="text-xs text-muted-foreground font-normal">{subClaims.length}</span>
                                </div>
                              </td>
                            </tr>
                          )}
                          {!subCollapsed && subClaims.map(renderRow)}
                        </React.Fragment>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
                {(() => {
                  const known = new Set(availableStatuses);
                  const ungrouped = filteredClaims.filter(c => !known.has(getGroupKey(c)));
                  if (ungrouped.length === 0) return null;
                  const isCollapsed = collapsedGroups['__other__'];
                  return (
                    <React.Fragment>
                      <tr className="bg-muted cursor-pointer select-none" onClick={() => toggleGroup('__other__')}>
                        <td colSpan={userCardFields.length + 6} className="p-0">
                          <div className="sticky left-0 z-10 flex w-fit items-center gap-2 px-4 py-2">
                            {isCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                            <span className="w-2 h-2 rounded-full bg-muted-foreground/50 flex-shrink-0" />
                            <span className="text-sm font-semibold text-foreground">Closed</span>
                            <span className="text-xs text-muted-foreground ml-1">{ungrouped.length}</span>
                          </div>
                        </td>
                      </tr>
                      {!isCollapsed && groupBySub(ungrouped, subGroupOrder).map(([subKey, subClaims]) => {
                        const hasSubHeader = ungrouped.length > subClaims.length;
                        const subCollapsed = hasSubHeader && isSubGroupCollapsed('__other__', subKey);
                        return (
                        <React.Fragment key={subKey}>
                          {hasSubHeader && (
                            <tr
                              className="bg-muted/50 cursor-pointer select-none hover:bg-accent"
                              onClick={(e) => { e.stopPropagation(); toggleSubGroup('__other__', subKey); }}
                            >
                              <td colSpan={userCardFields.length + 6} className="p-0">
                                <div className="sticky left-0 z-10 flex w-fit items-center gap-2 pl-12 px-4 py-1">
                                  {subCollapsed ? <ChevronRight className="w-3 h-3 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 text-muted-foreground" />}
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getStatusDot(subKey) }} />
                                  <span className="text-sm font-semibold text-muted-foreground">{subKey}</span>
                                  <span className="text-xs text-muted-foreground font-normal">{subClaims.length}</span>
                                </div>
                              </td>
                            </tr>
                          )}
                          {!subCollapsed && subClaims.map(renderRow)}
                        </React.Fragment>
                        );
                      })}
                    </React.Fragment>
                  );
                })()}
              </tbody>
            </table>
          </>
        )}
      </div>

      {/* Footer count — sits at the end of the list, not in a fixed bar */}
      <div className="px-5 py-2 border-t border-border text-xs text-muted-foreground flex-shrink-0 m-list-foot">
        {filteredClaims.length} of {allClaims.length} claims{privateOnly ? ' · paying privately only' : ''}
      </div>
    </div>
  );

  return (
    <div ref={containerRef} className="h-full flex gap-0 min-h-0 overflow-hidden">
      <ClaimUpdatesQuickView
        claim={quickViewClaim}
        isOpen={!!quickViewClaim}
        onClose={() => setQuickViewClaim(null)}
      />
      <ClaimQuickViewModal
        claim={quickInfoClaim}
        isOpen={!!quickInfoClaim}
        onClose={() => setQuickInfoClaim(null)}
      />

      {/* Claims list — hidden when a claim is selected */}
      {!selectedClaim && (
        <PullToRefresh
          onRefresh={() => queryClient.invalidateQueries({ queryKey: ['claims'] })}
          className="flex flex-col min-h-0 w-full"
          data-list-scroll>
          {claimsListView}
        </PullToRefresh>
      )}

      {/* Detail panel — full width, replacing the list */}
      {selectedClaim && (
        <div className="flex-1 min-w-0 min-h-0 flex flex-col w-full" data-claim-scroll>
          {/* No backing panel (phone or desktop), so the page's background glows show between the claim's cards. */}
          <div className="h-full bg-transparent overflow-hidden lg:overflow-visible" data-claim-shell>
            <ClaimDetail
              key={selectedClaim.id}
              claim={selectedClaim}
              initialSection={openSection}
              onClose={() => {
                setSelectedClaim(null);
                setOpenSection('status');
              }}
              onUpdate={handleUpdate}
              isInternalUser={isInternalUser}
            />
          </div>
        </div>
      )}
    </div>
  );
}