import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Layers,
  MapPin,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import {
  fetchListedProductsForOutlet,
  fetchOutletHistorySummary,
  fetchOutletSohByDate,
  saveOutletSohEntries,
} from '../lib/merchData';

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDate(iso) {
  if (!iso) return '';
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
}

export function SohEntryPage({
  outlets,
  customers,
  productMap,
  currentUser,
  isSmRestricted,
  initialSelection,
  onClearInitialSelection,
  onEntriesSaved,
}) {
  const [selectedCustomerId, setSelectedCustomerId] = useState('ALL');
  const [selectedOutletId, setSelectedOutletId] = useState(null);
  const [recordedDate, setRecordedDate] = useState(getTodayIso);

  // Outlet searchable dropdown state
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [outletSearch, setOutletSearch] = useState('');
  const dropdownRef = useRef(null);

  // Listed products & SOH values state
  const [listedProducts, setListedProducts] = useState([]);
  const [listingSourceMode, setListingSourceMode] = useState('');
  const [formValues, setFormValues] = useState({});
  const [recentDates, setRecentDates] = useState([]);
  const [prevByProduct, setPrevByProduct] = useState(() => new Map());

  // Filters within product list
  const [skuSearch, setSkuSearch] = useState('');
  const [brandFilter, setBrandFilter] = useState('ALL');
  const [fillFilter, setFillFilter] = useState('ALL');

  // UI status
  const [loadingOutlet, setLoadingOutlet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Close outlet dropdown on outside click
  useEffect(() => {
    function handleOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // Apply deep-link selection from Analysis page ("Inspect in SOH Entry")
  useEffect(() => {
    if (!initialSelection) return;
    if (initialSelection.outletId) {
      setSelectedCustomerId('ALL');
      setSelectedOutletId(initialSelection.outletId);
    }
    if (initialSelection.recordedDate) {
      setRecordedDate(initialSelection.recordedDate);
    }
    onClearInitialSelection?.();
  }, [initialSelection, onClearInitialSelection]);

  // Available customers derived strictly from the user's allowed outlets
  const availableCustomers = useMemo(() => {
    const custIds = new Set(outlets.map((o) => o.customer_id));
    return customers.filter((c) => custIds.has(c.id));
  }, [outlets, customers]);

  // Filtered outlets for dropdown
  const filteredOutlets = useMemo(() => {
    const q = outletSearch.trim().toLowerCase();
    return outlets.filter((o) => {
      if (selectedCustomerId !== 'ALL' && String(o.customer_id) !== String(selectedCustomerId)) {
        return false;
      }
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        (o.region || '').toLowerCase().includes(q)
      );
    });
  }, [outlets, selectedCustomerId, outletSearch]);

  const selectedOutlet = useMemo(
    () => outlets.find((o) => o.id === selectedOutletId) || null,
    [outlets, selectedOutletId]
  );

  // If SM has exactly 1 outlet, auto-select it for speed!
  useEffect(() => {
    if (outlets.length === 1 && !selectedOutletId) {
      setSelectedOutletId(outlets[0].id);
    } else if (selectedOutletId && !outlets.some((o) => o.id === selectedOutletId)) {
      setSelectedOutletId(null);
    }
  }, [outlets, selectedOutletId]);

  // Load outlet's listed products + existing SOH for recordedDate + history
  useEffect(() => {
    if (!selectedOutlet) {
      setListedProducts([]);
      setFormValues({});
      setRecentDates([]);
      setPrevByProduct(new Map());
      setDirty(false);
      return;
    }

    let cancelled = false;
    setLoadingOutlet(true);
    setErrorMsg('');

    Promise.all([
      fetchListedProductsForOutlet(selectedOutlet, productMap),
      fetchOutletSohByDate(selectedOutlet.id, recordedDate),
      fetchOutletHistorySummary(selectedOutlet.id, recordedDate),
    ])
      .then(([listingResult, savedRows, history]) => {
        if (cancelled) return;
        setListedProducts(listingResult.products);
        setListingSourceMode(listingResult.sourceMode);
        setRecentDates(history.recentDates);
        setPrevByProduct(history.prevByProduct);

        const nextValues = {};
        for (const p of listingResult.products) {
          nextValues[p.id] = {
            displayUnits: '',
            storeInputQty: '',
            storeUnitType: 'units',
            notes: '',
            touched: false,
            savedBefore: false,
          };
        }

        // Also include any saved SOH row even if product was later delisted
        const listedIds = new Set(listingResult.products.map((p) => p.id));
        const extraProducts = [];
        for (const row of savedRows) {
          if (!listedIds.has(row.product_id) && productMap.has(row.product_id)) {
            extraProducts.push(productMap.get(row.product_id));
            listedIds.add(row.product_id);
          }
          nextValues[row.product_id] = {
            displayUnits: String(row.display_units ?? 0),
            storeInputQty:
              Number(row.store_input_qty || 0) > 0 ? String(row.store_input_qty) : '',
            storeUnitType: row.store_unit_type === 'cartons' ? 'cartons' : 'units',
            notes: row.notes || '',
            touched: true,
            savedBefore: true,
          };
        }

        if (extraProducts.length > 0) {
          setListedProducts([...listingResult.products, ...extraProducts]);
        }
        setFormValues(nextValues);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err.message || 'Could not load outlet products.');
      })
      .finally(() => {
        if (!cancelled) setLoadingOutlet(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedOutlet, recordedDate, productMap]);

  // Unique brand groups in the outlet's listed products
  const brandGroups = useMemo(() => {
    const set = new Set(listedProducts.map((p) => p.brand_group).filter(Boolean));
    return ['ALL', ...[...set].sort()];
  }, [listedProducts]);

  // Helper to compute calculated values for a row
  function computeRow(product) {
    const v = formValues[product.id] || {
      displayUnits: '',
      storeInputQty: '',
      storeUnitType: 'units',
      touched: false,
    };
    const hasInput = v.displayUnits !== '' || v.storeInputQty !== '' || v.touched;
    const displayUnits = v.displayUnits === '' ? 0 : Math.max(0, Math.round(Number(v.displayUnits) || 0));
    const storeQty = v.storeInputQty === '' ? 0 : Math.max(0, Number(v.storeInputQty) || 0);
    const upc = Math.max(1, Number(product.units_per_carton) || 1);
    const storeUnitsCalc =
      v.storeUnitType === 'cartons' ? Math.round(storeQty * upc) : Math.round(storeQty);
    const totalUnits = displayUnits + storeUnitsCalc;
    const possibleCartonTypo = v.storeUnitType === 'cartons' && storeQty >= 10;

    return {
      ...v,
      hasInput,
      displayNum: displayUnits,
      storeQtyNum: storeQty,
      storeUnitsCalc,
      totalUnits,
      upc,
      possibleCartonTypo,
    };
  }

  // Visible products after search & filters
  const visibleProducts = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    return listedProducts.filter((p) => {
      if (brandFilter !== 'ALL' && p.brand_group !== brandFilter) return false;
      if (
        q &&
        !p.product_name.toLowerCase().includes(q) &&
        !p.product_code.toLowerCase().includes(q) &&
        !(p.barcode || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      const calc = computeRow(p);
      if (fillFilter === 'FILLED' && !calc.hasInput) return false;
      if (fillFilter === 'UNFILLED' && calc.hasInput) return false;
      if (fillFilter === 'OOS' && (!calc.hasInput || calc.totalUnits !== 0)) return false;
      return true;
    });
  }, [listedProducts, skuSearch, brandFilter, fillFilter, formValues]);

  // Live totals summary
  const summary = useMemo(() => {
    let filledCount = 0;
    let displayTotal = 0;
    let storeUnitsTotal = 0;
    let oosCount = 0;
    let cartonRows = 0;

    for (const p of listedProducts) {
      const c = computeRow(p);
      if (c.hasInput) {
        filledCount += 1;
        displayTotal += c.displayNum;
        storeUnitsTotal += c.storeUnitsCalc;
        if (c.totalUnits === 0) oosCount += 1;
        if (c.storeUnitType === 'cartons' && c.storeQtyNum > 0) cartonRows += 1;
      }
    }

    return {
      totalSkus: listedProducts.length,
      filledCount,
      displayTotal,
      storeUnitsTotal,
      grandTotal: displayTotal + storeUnitsTotal,
      oosCount,
      cartonRows,
    };
  }, [listedProducts, formValues]);

  function updateField(productId, patch) {
    setFormValues((prev) => ({
      ...prev,
      [productId]: {
        ...(prev[productId] || {
          displayUnits: '',
          storeInputQty: '',
          storeUnitType: 'units',
          notes: '',
        }),
        ...patch,
        touched: true,
      },
    }));
    setDirty(true);
  }

  function stepDisplay(productId, delta) {
    const cur = formValues[productId]?.displayUnits;
    const num = cur === '' || cur === undefined ? 0 : Math.max(0, Math.round(Number(cur) || 0));
    const next = Math.max(0, num + delta);
    updateField(productId, { displayUnits: String(next) });
  }

  function markUnfilledZero() {
    setFormValues((prev) => {
      const copy = { ...prev };
      for (const p of listedProducts) {
        const cur = copy[p.id];
        if (!cur || (cur.displayUnits === '' && cur.storeInputQty === '' && !cur.touched)) {
          copy[p.id] = {
            ...(cur || { storeUnitType: 'units', notes: '' }),
            displayUnits: '0',
            storeInputQty: '',
            touched: true,
          };
        }
      }
      return copy;
    });
    setDirty(true);
  }

  function clearUnsavedInputs() {
    if (!selectedOutlet) return;
    const reset = {};
    for (const p of listedProducts) {
      reset[p.id] = {
        displayUnits: '',
        storeInputQty: '',
        storeUnitType: 'units',
        notes: '',
        touched: false,
        savedBefore: false,
      };
    }
    setFormValues(reset);
    setDirty(true);
  }

  async function handleSave() {
    if (!selectedOutlet) return;
    const entriesToSave = [];
    for (const p of listedProducts) {
      const c = computeRow(p);
      if (!c.hasInput) continue;
      entriesToSave.push({
        productId: p.id,
        displayUnits: c.displayNum,
        storeInputQty: c.storeQtyNum,
        storeUnitType: c.storeUnitType,
        unitsPerCarton: c.upc,
        notes: c.notes || '',
      });
    }

    if (entriesToSave.length === 0) {
      setToast({
        type: 'warn',
        message: 'Fill in at least one product count before saving.',
      });
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const { savedCount } = await saveOutletSohEntries({
        outletId: selectedOutlet.id,
        recordedDate,
        entries: entriesToSave,
        submittedByEmail: currentUser?.email || '',
        submittedByName: currentUser?.name || currentUser?.email || '',
      });

      setDirty(false);
      setToast({
        type: 'success',
        message: `Saved ${savedCount} SKU ${savedCount === 1 ? 'entry' : 'entries'} for ${selectedOutlet.name} (${formatShortDate(recordedDate)})`,
      });

      // Refresh history chips quietly
      const history = await fetchOutletHistorySummary(selectedOutlet.id, recordedDate);
      setRecentDates(history.recentDates);
      setPrevByProduct(history.prevByProduct);
      onEntriesSaved?.();
    } catch (err) {
      setErrorMsg(err.message || 'Could not save SOH entries.');
    } finally {
      setSaving(false);
    }
  }

  // Empty state if SM has no outlets assigned yet
  if (isSmRestricted && outlets.length === 0) {
    return (
      <div className="mh-container">
        <div className="mh-empty-hero">
          <div className="mh-empty-icon">
            <Store size={30} />
          </div>
          <h2>No Outlets Assigned Yet</h2>
          <p>
            Welcome, <strong>{currentUser?.name || currentUser?.email}</strong>! Your MerchHub
            account is ready, and your assigned outlets will appear here as soon as your admin
            links them to your email (<code>{currentUser?.email}</code>).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mh-container mh-entry-page">
      {/* Toast banner */}
      {toast && (
        <div className={`mh-toast mh-toast-${toast.type}`} role="status">
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{toast.message}</span>
          <button
            type="button"
            className="mh-toast-close"
            onClick={() => setToast(null)}
            aria-label="Close notification"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Top Hero & Outlet Selector Card */}
      <section className="mh-card mh-selector-card">
        <div className="mh-selector-head">
          <div>
            <span className="mh-eyebrow">
              <Sparkles size={13} />
              Stock On Hand (SOH) Check-In
            </span>
            <h2 className="mh-section-title">Record Display &amp; Store Inventory</h2>
            <p className="mh-section-sub">
              Pick your outlet and visit date to load its exact listed SKUs. Carton quantities
              auto-convert into units.
            </p>
          </div>
          <div className="mh-date-box">
            <label htmlFor="soh-date-input" className="mh-field-label">
              <Calendar size={13} /> Visit Date
            </label>
            <input
              id="soh-date-input"
              type="date"
              className="mh-date-input"
              value={recordedDate}
              onChange={(e) => setRecordedDate(e.target.value)}
            />
          </div>
        </div>

        <div className="mh-selector-grid">
          {/* Customer Chain filter (helpful when user handles multiple chains) */}
          {availableCustomers.length > 1 && (
            <div className="mh-field-group">
              <label htmlFor="customer-filter" className="mh-field-label">
                Customer Chain
              </label>
              <select
                id="customer-filter"
                className="mh-select"
                value={selectedCustomerId}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  setOutletSearch('');
                }}
              >
                <option value="ALL">All Customers ({outlets.length} outlets)</option>
                {availableCustomers.map((c) => {
                  const cnt = outlets.filter((o) => o.customer_id === c.id).length;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.name} ({cnt})
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {/* Searchable Outlet Dropdown */}
          <div
            className={`mh-field-group mh-outlet-dropdown-wrap ${
              availableCustomers.length <= 1 ? 'mh-span-full' : ''
            }`}
            ref={dropdownRef}
          >
            <label className="mh-field-label">
              <Store size={13} /> Select Outlet
            </label>
            <button
              type="button"
              className={`mh-outlet-trigger ${dropdownOpen ? 'is-open' : ''}`}
              onClick={() => setDropdownOpen((o) => !o)}
            >
              {selectedOutlet ? (
                <div className="mh-outlet-selected-text">
                  <span className="mh-outlet-cust-tag">{selectedOutlet.customer_name}</span>
                  <span className="mh-outlet-name-val">{selectedOutlet.name}</span>
                  {selectedOutlet.region && (
                    <span className="mh-region-chip">
                      <MapPin size={11} />
                      {selectedOutlet.region}
                    </span>
                  )}
                </div>
              ) : (
                <span className="mh-placeholder-text">
                  Choose an outlet from {filteredOutlets.length} available...
                </span>
              )}
              <ChevronDown size={17} className={`mh-chevron ${dropdownOpen ? 'is-open' : ''}`} />
            </button>

            {dropdownOpen && (
              <div className="mh-dropdown-menu">
                <div className="mh-dropdown-search-wrap">
                  <Search size={15} />
                  <input
                    type="text"
                    className="mh-dropdown-search"
                    placeholder="Type outlet name, chain, or state..."
                    value={outletSearch}
                    onChange={(e) => setOutletSearch(e.target.value)}
                    autoFocus
                  />
                  {outletSearch && (
                    <button
                      type="button"
                      className="mh-icon-clear"
                      onClick={() => setOutletSearch('')}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="mh-dropdown-list">
                  {filteredOutlets.length === 0 ? (
                    <div className="mh-dropdown-empty">No matching outlets found.</div>
                  ) : (
                    filteredOutlets.slice(0, 120).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        className={`mh-dropdown-item ${
                          o.id === selectedOutletId ? 'is-selected' : ''
                        }`}
                        onClick={() => {
                          setSelectedOutletId(o.id);
                          setDropdownOpen(false);
                          setSkuSearch('');
                          setBrandFilter('ALL');
                          setFillFilter('ALL');
                        }}
                      >
                        <div className="mh-dropdown-item-main">
                          <span className="mh-dropdown-cust">{o.customer_name}</span>
                          <span className="mh-dropdown-name">{o.name}</span>
                        </div>
                        <div className="mh-dropdown-item-meta">
                          {o.region && <span className="mh-region-chip">{o.region}</span>}
                          <span
                            className={`mh-mode-dot ${
                              o.listing_mode === 'uniform' ? 'is-uniform' : 'is-custom'
                            }`}
                            title={
                              o.listing_mode === 'uniform'
                                ? 'Same product list across customer outlets'
                                : 'Outlet-specific product list'
                            }
                          />
                        </div>
                      </button>
                    ))
                  )}
                  {filteredOutlets.length > 120 && (
                    <div className="mh-dropdown-more">
                      Showing first 120 of {filteredOutlets.length} outlets — type to narrow down.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Selected outlet metadata & recent visits */}
        {selectedOutlet && !loadingOutlet && (
          <div className="mh-outlet-meta-bar">
            <div className="mh-outlet-badges">
              <span
                className={`mh-pill ${
                  listingSourceMode === 'uniform' ? 'mh-pill-green' : 'mh-pill-apricot'
                }`}
              >
                <Layers size={13} />
                {listingSourceMode === 'uniform'
                  ? `Shared ${selectedOutlet.customer_name} Listing`
                  : listingSourceMode === 'per_outlet_fallback'
                  ? `${selectedOutlet.customer_name} Chain SKUs`
                  : 'Outlet-Specific Listing'}
              </span>
              <span className="mh-pill mh-pill-neutral">
                <Package size={13} />
                {listedProducts.length} Listed SKUs
              </span>
              {selectedOutlet.am_name && (
                <span className="mh-pill mh-pill-neutral">AM: {selectedOutlet.am_name}</span>
              )}
            </div>

            {recentDates.length > 0 && (
              <div className="mh-recent-dates">
                <span className="mh-recent-label">
                  <Clock size={12} /> Saved dates:
                </span>
                {recentDates.map((rd) => (
                  <button
                    key={rd.date}
                    type="button"
                    className={`mh-date-chip ${rd.date === recordedDate ? 'is-active' : ''}`}
                    onClick={() => setRecordedDate(rd.date)}
                    title={`${rd.skuCount} SKUs · ${rd.totalUnits} total units`}
                  >
                    {formatShortDate(rd.date)}
                    <span className="mh-date-chip-count">{rd.skuCount}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {errorMsg && (
        <div className="mh-error-banner">
          <AlertCircle size={17} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Product Entry Table / Cards */}
      {!selectedOutlet ? (
        <div className="mh-prompt-card">
          <div className="mh-prompt-badge">
            <Store size={26} />
          </div>
          <h3>Pick an outlet above to begin</h3>
          <p>
            Once selected, MerchHub automatically loads the exact active SKUs listed for that
            outlet so you can key in display units and backroom store stock in seconds.
          </p>
        </div>
      ) : loadingOutlet ? (
        <div className="mh-loading-card">
          <div className="mh-spinner" />
          <p>Loading product listing for {selectedOutlet.name}...</p>
        </div>
      ) : listedProducts.length === 0 ? (
        <div className="mh-prompt-card">
          <div className="mh-prompt-badge is-warm">
            <Package size={26} />
          </div>
          <h3>No active listed SKUs for {selectedOutlet.name}</h3>
          <p>
            This customer/outlet currently has no products marked as <strong>LISTED</strong> in the
            Listing Outlets master sheet.
          </p>
        </div>
      ) : (
        <section className="mh-card mh-sku-list-card">
          {/* Toolbar: SKU Search, Brand Chips, Progress */}
          <div className="mh-sku-toolbar">
            <div className="mh-sku-search-box">
              <Search size={15} />
              <input
                type="text"
                placeholder="Search SKU or code..."
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
              />
              {skuSearch && (
                <button type="button" className="mh-icon-clear" onClick={() => setSkuSearch('')}>
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="mh-filter-pills">
              {[
                { id: 'ALL', label: `All (${listedProducts.length})` },
                { id: 'FILLED', label: `Filled (${summary.filledCount})` },
                {
                  id: 'UNFILLED',
                  label: `Remaining (${listedProducts.length - summary.filledCount})`,
                },
                { id: 'OOS', label: `OOS (${summary.oosCount})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`mh-chip-btn ${fillFilter === f.id ? 'is-active' : ''}`}
                  onClick={() => setFillFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {brandGroups.length > 2 && (
            <div className="mh-brand-bar">
              {brandGroups.map((bg) => (
                <button
                  key={bg}
                  type="button"
                  className={`mh-brand-pill ${brandFilter === bg ? 'is-active' : ''}`}
                  onClick={() => setBrandFilter(bg)}
                >
                  {bg === 'ALL' ? 'All Brands' : bg.replace('-FG', '')}
                </button>
              ))}
              <div className="mh-quick-actions">
                <button
                  type="button"
                  className="mh-text-btn"
                  onClick={markUnfilledZero}
                  title="Mark all untouched SKUs as 0 (Out of Stock)"
                >
                  Mark remaining as 0
                </button>
                <button
                  type="button"
                  className="mh-text-btn is-muted"
                  onClick={clearUnsavedInputs}
                >
                  <RotateCcw size={13} /> Clear
                </button>
              </div>
            </div>
          )}

          {/* Progress Bar */}
          <div className="mh-progress-wrap">
            <div className="mh-progress-track">
              <div
                className="mh-progress-fill"
                style={{
                  width: `${
                    summary.totalSkus > 0
                      ? Math.round((summary.filledCount / summary.totalSkus) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <span className="mh-progress-label">
              <strong>{summary.filledCount}</strong> of {summary.totalSkus} SKUs recorded
            </span>
          </div>

          {/* Column Headers (desktop) */}
          <div className="mh-sku-grid-head">
            <span>Product &amp; Carton Spec</span>
            <span>On Display (Units)</span>
            <span>In Store (Units / Cartons)</span>
            <span className="mh-align-right">Total SOH</span>
          </div>

          {/* Product Rows */}
          <div className="mh-sku-rows">
            {visibleProducts.length === 0 ? (
              <div className="mh-empty-filter">No products match your current filter.</div>
            ) : (
              visibleProducts.map((product) => {
                const row = computeRow(product);
                const prev = prevByProduct.get(product.id);
                const statusClass = !row.hasInput
                  ? 'is-empty'
                  : row.totalUnits === 0
                  ? 'is-oos'
                  : row.totalUnits <= 6
                  ? 'is-low'
                  : 'is-healthy';

                return (
                  <div
                    key={product.id}
                    className={`mh-sku-row ${row.hasInput ? 'is-filled' : ''} ${
                      row.possibleCartonTypo ? 'is-warn' : ''
                    }`}
                  >
                    {/* Product Info */}
                    <div className="mh-sku-info">
                      <div className="mh-sku-name">{product.product_name}</div>
                      <div className="mh-sku-meta">
                        <span className="mh-code-badge">{product.product_code}</span>
                        <span className="mh-carton-badge">
                          <Box size={11} /> 1 ctn = {product.units_per_carton} u
                        </span>
                        {prev && (
                          <span className="mh-prev-hint">
                            Last ({formatShortDate(prev.date)}): <strong>{prev.totalUnits} u</strong>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* On Display (Units) */}
                    <div className="mh-input-cell">
                      <span className="mh-mobile-label">On Display (Units)</span>
                      <div className="mh-stepper">
                        <button
                          type="button"
                          className="mh-step-btn"
                          onClick={() => stepDisplay(product.id, -1)}
                          aria-label="Decrease display units"
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          placeholder="0"
                          className="mh-num-input"
                          value={row.displayUnits}
                          onChange={(e) =>
                            updateField(product.id, { displayUnits: e.target.value })
                          }
                        />
                        <button
                          type="button"
                          className="mh-step-btn"
                          onClick={() => stepDisplay(product.id, 1)}
                          aria-label="Increase display units"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    {/* In Store (Units or Cartons) */}
                    <div className="mh-input-cell">
                      <span className="mh-mobile-label">In Store</span>
                      <div className="mh-store-control">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step={row.storeUnitType === 'cartons' ? '0.5' : '1'}
                          placeholder="0"
                          className="mh-num-input mh-store-input"
                          value={row.storeInputQty}
                          onChange={(e) =>
                            updateField(product.id, { storeInputQty: e.target.value })
                          }
                        />
                        <div className="mh-unit-toggle" role="group" aria-label="Store unit type">
                          <button
                            type="button"
                            className={row.storeUnitType === 'units' ? 'is-active' : ''}
                            onClick={() => updateField(product.id, { storeUnitType: 'units' })}
                          >
                            Units
                          </button>
                          <button
                            type="button"
                            className={row.storeUnitType === 'cartons' ? 'is-active is-ctn' : ''}
                            onClick={() => updateField(product.id, { storeUnitType: 'cartons' })}
                          >
                            Cartons
                          </button>
                        </div>
                      </div>

                      {row.storeUnitType === 'cartons' && row.storeQtyNum > 0 && (
                        <div
                          className={`mh-conversion-pill ${
                            row.possibleCartonTypo ? 'is-caution' : ''
                          }`}
                        >
                          {row.storeQtyNum} ctn × {row.upc} ={' '}
                          <strong>{row.storeUnitsCalc.toLocaleString()} units</strong>
                          {row.possibleCartonTypo && ' · Verify unit toggle!'}
                        </div>
                      )}
                    </div>

                    {/* Live Total SOH */}
                    <div className="mh-total-cell">
                      <span className="mh-mobile-label">Total SOH</span>
                      <div className={`mh-total-badge ${statusClass}`}>
                        {!row.hasInput ? (
                          <span>—</span>
                        ) : row.totalUnits === 0 ? (
                          <span>0 · OOS</span>
                        ) : (
                          <>
                            <strong>{row.totalUnits.toLocaleString()}</strong>
                            <small>u</small>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Sticky Bottom Save Bar */}
      {selectedOutlet && listedProducts.length > 0 && (
        <div className="mh-sticky-bar">
          <div className="mh-sticky-metrics">
            <div className="mh-sticky-stat">
              <span>Display</span>
              <strong>{summary.displayTotal.toLocaleString()} u</strong>
            </div>
            <div className="mh-sticky-divider" />
            <div className="mh-sticky-stat">
              <span>Store (calc)</span>
              <strong>{summary.storeUnitsTotal.toLocaleString()} u</strong>
            </div>
            <div className="mh-sticky-divider" />
            <div className="mh-sticky-stat is-grand">
              <span>Grand Total SOH</span>
              <strong>{summary.grandTotal.toLocaleString()} u</strong>
            </div>
          </div>

          <button
            type="button"
            className="mh-save-btn"
            onClick={handleSave}
            disabled={saving || summary.filledCount === 0}
          >
            <Save size={16} />
            <span>
              {saving
                ? 'Saving...'
                : dirty
                ? `Save SOH (${summary.filledCount} ${summary.filledCount === 1 ? 'SKU' : 'SKUs'})`
                : `Update SOH (${summary.filledCount} ${summary.filledCount === 1 ? 'SKU' : 'SKUs'})`}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
