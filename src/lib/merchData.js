import { supabase } from './supabaseClient';

/**
 * Fetches every row from a Supabase table cleanly past the 1,000-row default page cap.
 */
async function fetchAllRows(table, columns = '*', modifyQuery = null) {
  const rows = [];
  const step = 1000;
  let from = 0;

  while (true) {
    let query = supabase.from(table).select(columns).range(from, from + step - 1);
    if (modifyQuery) query = modifyQuery(query);
    const { data, error } = await query;
    if (error) throw new Error(`Failed loading ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < step) break;
    from += step;
  }

  return rows;
}

/**
 * Loads all master reference data for MerchHub in parallel.
 */
export async function fetchReferenceData() {
  const [customers, outlets, products, merchUsers, smAssignments] = await Promise.all([
    fetchAllRows('customers', 'id,name,sheet_tab_name,listing_mode,is_active', (q) =>
      q.eq('is_active', true).order('name', { ascending: true })
    ),
    fetchAllRows(
      'outlets',
      'id,customer_id,name,normalized_key,region,am_name,se_name,listing_column_name,is_active',
      (q) => q.eq('is_active', true).order('name', { ascending: true })
    ),
    fetchAllRows(
      'products',
      'id,product_code,product_name,brand_group,units_per_carton,pack_spec,ref_price,barcode,is_active',
      (q) => q.order('product_name', { ascending: true })
    ),
    fetchAllRows('merchhub_users', 'id,email,name,merch_role,can_view_analysis,is_active', (q) =>
      q.order('name', { ascending: true })
    ),
    fetchAllRows('sm_outlet_assignments', 'id,sm_email,sm_name,outlet_id'),
  ]);

  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const outletMap = new Map();

  const enrichedOutlets = outlets.map((o) => {
    const cust = customerMap.get(o.customer_id);
    const enriched = {
      ...o,
      customer_name: cust?.name || 'Unknown',
      listing_mode: cust?.listing_mode || 'uniform',
    };
    outletMap.set(o.id, enriched);
    return enriched;
  });

  return {
    customers,
    outlets: enrichedOutlets,
    products,
    merchUsers,
    smAssignments,
    customerMap,
    outletMap,
    productMap,
  };
}

/**
 * Returns the exact listed products for a chosen outlet:
 * - If the customer has only Column C (`listing_mode === 'uniform'`), returns that customer's LISTED products.
 * - If the customer has per-outlet columns (`listing_mode === 'per_outlet'`), returns that outlet's LISTED products
 *   (falling back to the customer's union of listed products only if a branch has no per-outlet listing rows yet).
 */
export async function fetchListedProductsForOutlet(outlet, productMap) {
  if (!outlet) return { products: [], sourceMode: 'none' };

  if (outlet.listing_mode === 'uniform') {
    const { data, error } = await supabase
      .from('customer_listings')
      .select('product_id,status')
      .eq('customer_id', outlet.customer_id)
      .eq('status', 'LISTED');
    if (error) throw new Error(`Failed loading customer listing: ${error.message}`);

    const list = (data || [])
      .map((row) => productMap.get(row.product_id))
      .filter(Boolean)
      .sort((a, b) => a.product_name.localeCompare(b.product_name));

    return { products: list, sourceMode: 'uniform' };
  }

  // Per-outlet listing mode
  const { data: outletRows, error: outletErr } = await supabase
    .from('outlet_listings')
    .select('product_id,status')
    .eq('outlet_id', outlet.id)
    .eq('status', 'LISTED');
  if (outletErr) throw new Error(`Failed loading outlet listing: ${outletErr.message}`);

  if (outletRows && outletRows.length > 0) {
    const list = outletRows
      .map((row) => productMap.get(row.product_id))
      .filter(Boolean)
      .sort((a, b) => a.product_name.localeCompare(b.product_name));
    return { products: list, sourceMode: 'per_outlet' };
  }

  // Fallback for branches under a multi-column customer that haven't had their own column tagged yet
  const { data: siblingOutlets } = await supabase
    .from('outlets')
    .select('id')
    .eq('customer_id', outlet.customer_id);
  const siblingIds = (siblingOutlets || []).map((s) => s.id);
  if (siblingIds.length === 0) return { products: [], sourceMode: 'per_outlet' };

  const { data: unionRows } = await supabase
    .from('outlet_listings')
    .select('product_id')
    .in('outlet_id', siblingIds)
    .eq('status', 'LISTED');

  const uniqueIds = [...new Set((unionRows || []).map((r) => r.product_id))];
  const list = uniqueIds
    .map((pid) => productMap.get(pid))
    .filter(Boolean)
    .sort((a, b) => a.product_name.localeCompare(b.product_name));

  return { products: list, sourceMode: 'per_outlet_fallback' };
}

/**
 * Fetches SOH entries for a single outlet on a specific date.
 */
export async function fetchOutletSohByDate(outletId, recordedDate) {
  const { data, error } = await supabase
    .from('soh_entries')
    .select(
      'id,recorded_date,outlet_id,product_id,display_units,store_input_qty,store_unit_type,units_per_carton_snapshot,store_units_calc,total_units,submitted_by_email,submitted_by_name,notes,updated_at'
    )
    .eq('outlet_id', outletId)
    .eq('recorded_date', recordedDate);

  if (error) throw new Error(`Failed loading SOH entries: ${error.message}`);
  return data || [];
}

/**
 * Fetches recent visit dates and latest previous reading per SKU for an outlet.
 */
export async function fetchOutletHistorySummary(outletId, currentDate) {
  const { data, error } = await supabase
    .from('soh_entries')
    .select('recorded_date,product_id,display_units,store_units_calc,total_units,submitted_by_name')
    .eq('outlet_id', outletId)
    .order('recorded_date', { ascending: false })
    .limit(500);

  if (error) throw new Error(`Failed loading outlet history: ${error.message}`);

  const dateStatsMap = new Map();
  const prevByProduct = new Map();

  for (const row of data || []) {
    const d = row.recorded_date;
    if (!dateStatsMap.has(d)) {
      dateStatsMap.set(d, {
        date: d,
        skuCount: 0,
        totalUnits: 0,
        submittedBy: row.submitted_by_name || '',
      });
    }
    const stat = dateStatsMap.get(d);
    stat.skuCount += 1;
    stat.totalUnits += Number(row.total_units || 0);

    // Most recent reading strictly before currentDate (or any other date if currentDate has no older ones)
    if (d < currentDate && !prevByProduct.has(row.product_id)) {
      prevByProduct.set(row.product_id, {
        date: d,
        totalUnits: Number(row.total_units || 0),
        displayUnits: Number(row.display_units || 0),
        storeUnits: Number(row.store_units_calc || 0),
      });
    }
  }

  return {
    recentDates: [...dateStatsMap.values()].slice(0, 8),
    prevByProduct,
  };
}

/**
 * Saves (upserts) all entered SOH rows for an outlet + date into Supabase.
 */
export async function saveOutletSohEntries({
  outletId,
  recordedDate,
  entries,
  submittedByEmail,
  submittedByName,
}) {
  if (!entries.length) return { savedCount: 0 };

  const rows = entries.map((item) => {
    const displayUnits = Math.max(0, Math.round(Number(item.displayUnits) || 0));
    const storeQty = Math.max(0, Number(item.storeInputQty) || 0);
    const unitType = item.storeUnitType === 'cartons' ? 'cartons' : 'units';
    const upc = Math.max(1, Number(item.unitsPerCarton) || 1);
    const storeUnitsCalc =
      unitType === 'cartons' ? Math.round(storeQty * upc) : Math.round(storeQty);

    return {
      recorded_date: recordedDate,
      outlet_id: outletId,
      product_id: item.productId,
      display_units: displayUnits,
      store_input_qty: storeQty,
      store_unit_type: unitType,
      units_per_carton_snapshot: upc,
      store_units_calc: storeUnitsCalc,
      submitted_by_email: submittedByEmail || '',
      submitted_by_name: submittedByName || '',
      notes: item.notes || '',
      source: 'app',
    };
  });

  const { error } = await supabase
    .from('soh_entries')
    .upsert(rows, { onConflict: 'recorded_date,outlet_id,product_id' });

  if (error) throw new Error(`Failed saving SOH entries: ${error.message}`);
  return { savedCount: rows.length };
}

/**
 * Loads all SOH entries for Analysis page (optionally bounded by date range).
 */
export async function fetchAllSohEntries(dateFrom = '', dateTo = '') {
  return fetchAllRows(
    'soh_entries',
    'id,recorded_date,outlet_id,product_id,display_units,store_input_qty,store_unit_type,units_per_carton_snapshot,store_units_calc,total_units,submitted_by_email,submitted_by_name,notes,source',
    (q) => {
      let next = q.order('recorded_date', { ascending: true });
      if (dateFrom) next = next.gte('recorded_date', dateFrom);
      if (dateTo) next = next.lte('recorded_date', dateTo);
      return next;
    }
  );
}

/**
 * Creates or updates a MerchHub user role record.
 */
export async function upsertMerchUser({ email, name, merchRole, canViewAnalysis }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Email is required.');
  const { data, error } = await supabase
    .from('merchhub_users')
    .upsert(
      {
        email: cleanEmail,
        name: String(name || '').trim() || cleanEmail.split('@')[0],
        merch_role: merchRole,
        can_view_analysis: merchRole !== 'sm' ? true : Boolean(canViewAnalysis),
        is_active: true,
      },
      { onConflict: 'email' }
    )
    .select()
    .single();

  if (error) throw new Error(`Failed saving user: ${error.message}`);
  return data;
}

/**
 * Replaces an SM's assigned outlets in sm_outlet_assignments.
 */
export async function replaceSmOutletAssignments(smEmail, smName, outletIds) {
  const cleanEmail = String(smEmail || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('SM email is required.');

  const { error: delErr } = await supabase
    .from('sm_outlet_assignments')
    .delete()
    .eq('sm_email', cleanEmail);
  if (delErr) throw new Error(`Failed clearing previous assignments: ${delErr.message}`);

  if (outletIds.length === 0) return { assignedCount: 0 };

  const uniqueIds = [...new Set(outletIds)];
  const rows = uniqueIds.map((oid) => ({
    sm_email: cleanEmail,
    sm_name: smName || cleanEmail,
    outlet_id: oid,
  }));

  const { error: insErr } = await supabase.from('sm_outlet_assignments').insert(rows);
  if (insErr) throw new Error(`Failed saving assignments: ${insErr.message}`);
  return { assignedCount: rows.length };
}
