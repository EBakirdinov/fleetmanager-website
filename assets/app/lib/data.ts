import { useState, useEffect } from "react";
import { apiProxy } from "./api";

export interface StateOption { value: string; label: string; }

export interface IntegrationField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'checkbox';
  required: boolean;
  /**
   * Starting value for a field the company hasn't saved yet. Only meaningful
   * for checkbox — credentials always start empty.
   */
  default?: boolean;
  /** Shown under the field. Says what turning it off actually costs. */
  hint?: string;
}

// IntegrationProbeResult lives in ./api — this module imports from there, so
// the type has to sit on that side of the dependency to stay acyclic.

export interface IntegrationDef {
  slug: string;
  name: string;
  type: string;
  iconUrl?: string | null;
  fields: IntegrationField[];
  /**
   * Resources this integration can import (e.g. ["trucks", "drivers"]).
   * The catalog is the source of truth — ImportDropdown hides the button
   * on pages whose resource isn't in this list.
   */
  imports?: string[];
  /**
   * True when a company may hold only one connected provider of this `type`
   * (today: ELDs). Set by the API from its own list, so switching a type on
   * or off never needs a change here.
   */
  exclusive?: boolean;
}

export interface RefData {
  states: StateOption[];
  colors: string[];
  truckFuelTypes: string[];
  truckTransmissions: string[];
  truckCabTypes: string[];
  truckSleeperSizes: string[];
  truckEngineTypes: string[];
  loadTypes: string[];
  /**
   * Where a load is in its lifecycle, from App\Entity\Load::STATUSES. The
   * labels and colours live in lib/loads.ts; the set is the API's, which
   * matters more here than for the other enums — Load::TRANSITIONS decides
   * which moves are legal and the PATCH route refuses the rest.
   */
  loadStatuses: string[];
  /**
   * What kind of paperwork a load attachment is, from
   * App\Entity\LoadDocument::TYPES. The labels are DocumentsSection's —
   * the API has no opinion about them — but the set is the API's.
   */
  loadDocumentTypes: string[];
  /** Rate & cost blocks in ledger order — App\Entity\LoadAccessorial::CATEGORIES. */
  accessorialCategories: string[];
  /**
   * Preset line type → the block it sits in, in display order —
   * LoadAccessorial::PRESET_CATEGORIES. components/loads/accessorials.ts
   * only adds the labels and tooltips.
   */
  accessorialPresets: Record<string, string>;
  /** Equipment pickers. Free text on the load; these are the suggestions. */
  loadTemperatures: string[];
  loadCommodities: string[];
  loadStrapsOptions: string[];
  /**
   * broker / shipper / 3pl, from App\Entity\Broker::TYPES. Served rather
   * than restated here for the same reason as the ledger's sets below —
   * BrokerType coerces anything outside the list back to "broker", so a
   * local copy would silently offer a value the API throws away.
   */
  brokerTypes: string[];
  trailerTypes: string[];
  trailerDoorTypes: string[];
  trailerRoofTypes: string[];
  trailerFloorTypes: string[];
  trailerSideMaterials: string[];
  trailerFrontMaterials: string[];
  driverTypes: string[];
  driverPayTypes: string[];
  driverLicenseTypes: string[];
  /** Driver::STATUSES — labels and colours are lib/drivers.ts's. */
  driverStatuses: string[];
  /** Driver::DRIVING_STATUSES: behind the wheel of the truck they hold. */
  driverDrivingStatuses: string[];
  /** Upload slots on the driver record. Rows carry `missing_documents`. */
  driverDocumentTypes: string[];
  /** Roles the Workers page may hand out, most privileged first — User::ASSIGNABLE_ROLES. */
  assignableRoles: string[];
  /** What a new worker gets when none is picked — User::DEFAULT_ROLE. */
  defaultRole: string;
  /** Roles only someone already holding them may grant — User::HOLDER_GRANTED_ROLES. */
  holderGrantedRoles: string[];
  /**
   * The ledger's closed sets, served by the API rather than restated here.
   * App\Entity\Expense is the authority on what a valid category is; a copy
   * in this file would drift the first time one is added and the API would
   * start rejecting values this UI had offered.
   */
  expenseCategories: string[];
  expensePaymentMethods: string[];
  expenseReviewStatuses: string[];
  /**
   * What kind of driver payment a driver_pay row is, stored in the ledger's
   * `subcategory`. Distinct from `driverPayTypes` above, which is how a
   * driver is *paid* and lives on the driver record — one character apart,
   * two different things.
   */
  driverPaymentTypes: string[];
  /**
   * How often a recurring commitment comes round —
   * App\Entity\RecurringExpense::FREQUENCIES. The Recurring bills tab's
   * Frequency select is built from this; lib/expenses.ts only labels it.
   */
  expenseFrequencies: string[];
  /**
   * What kind of paperwork an attachment is, on either side of the
   * shop/ledger split — App\Entity\ExpenseDocument::TYPES and
   * App\Entity\MaintenanceDocument::TYPES. Same arrangement as
   * loadDocumentTypes above: the labels are the UI's, the sets are the API's.
   */
  expenseDocumentTypes: string[];
  maintenanceKinds: string[];
  maintenanceStates: string[];
  maintenanceServiceTypes: string[];
  maintenanceDocumentTypes: string[];
  /** Why a driver left, for the retention page's Past Drivers tab. */
  driverSeparationReasons: string[];
  communicationChannels: string[];
  communicationAudiences: string[];
  integrations: IntegrationDef[];
  /** CDN base for uploaded assets. Used to build thumbnail URLs from hashes. */
  imagesHost: string;
}

// Module-level cache — fetched once, shared across all hook instances
let cache: RefData | null = null;
let pending: Promise<RefData> | null = null;

export async function apiGetRefData(): Promise<RefData> {
  if (cache) return cache;
  if (!pending) {
    // API wraps everything in {outcome, data} — unwrap here.
    pending = apiProxy<{ outcome: string; data: RefData }>("data")
      .then(res => { cache = res.data; return res.data; })
      .catch(e => { pending = null; throw e; });
  }
  return pending;
}

export function useRefData(): { data: RefData | null; loading: boolean } {
  const [data, setData] = useState<RefData | null>(cache);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    if (cache) { setData(cache); setLoading(false); return; }
    let cancelled = false;
    apiGetRefData()
      .then(d => { if (!cancelled) { setData(d); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  return { data, loading };
}
