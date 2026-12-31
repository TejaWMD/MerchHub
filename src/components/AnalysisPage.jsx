import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Download,
  ExternalLink,
  Flame,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  Snail,
  Store,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { runSohAnalytics } from '../lib/analyticsEngine';

function formatDateLabel(iso) {
  if (!iso) return '';
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });
}

function downloadCsv(filename, rows) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const escapeCell = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AnalysisPage({
  sohEntries,
  loadingSoh,
  customers,
  outletMap,
  productMap,
  canManageAssignments,
  onRefreshSoh,
  onInspectOutletDate,
  onOpenSmModal,
}) {
  const [customerFilter, setCustomerFilter] = useState('ALL');
  const [regionFilter, setRegionFilter] = useState('ALL');
  const [brandFilter, setBrandFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [anomalyTypeFilter, setAnomalyTypeFilter] = useState('ALL');
  const [bottomTab, setBottomTab] = useState('OOS');
  const [hoveredBar, setHoveredBar] = useState(null);

  const anomalySectionRef = useRef(null);

  // Filter option lists derived from entries
  const { availableRegions, availableBrands, customersWithData } = useMemo(() => {
    const regionSet = new Set();
    const brandSet = new Set();
    const custIdSet = new Set();

    for (const e of sohEntries) {
      const o = outletMap.get(e.outlet_id);
      const p = productMap.get(e.product_id);
      if (o) {
        if (o.region) regionSet.add(o.region);
        custIdSet.add(o.customer_id);
      }
      if (p?.brand_group) brandSet.add(p.brand_group);
    }

    return {
      availableRegions: [...regionSet].sort(),
      availableBrands: [...brandSet].sort(),
      customersWithData: customers.filter((c) => custIdSet.has(c.id)),
    };
  }, [sohEntries, outletMap, productMap, customers]);

  // Apply interactive filters
  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sohEntries.filter((e) => {
      if (dateFrom && e.recorded_date < dateFrom) return false;
      if (dateTo && e.recorded_date > dateTo) return false;

      const o = outletMap.get(e.outlet_id);
      const p = productMap.get(e.product_id);
      if (!o || !p) return false;

      if (customerFilter !== 'ALL' && String(o.customer_id) !== String(customerFilter)) {
        return false;
      }
      if (regionFilter !== 'ALL' && (o.region || '') !== regionFilter) {
        return false;
      }
      if (brandFilter !== 'ALL' && (p.brand_group || '') !== brandFilter) {
        return false;
      }
      if (q) {
        const hit =
          o.name.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q) ||
          p.product_name.toLowerCase().includes(q) ||
          p.product_code.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [sohEntries, outletMap, productMap, customerFilter, regionFilter, brandFilter, dateFrom, dateTo, searchQuery]);

  // Run analytics engine
  const analytics = useMemo(
    () => runSohAnalytics({ entries: filteredEntries, outletMap, productMap }),
    [filteredEntries, outletMap, productMap]
  );

  const visibleAnomalies = useMemo(() => {
    if (anomalyTypeFilter === 'ALL') return analytics.anomalies;
    return analytics.anomalies.filter((a) => a.type === anomalyTypeFilter);
  }, [analytics.anomalies, anomalyTypeFilter]);

  const hasActiveFilters =
    customerFilter !== 'ALL' ||
    regionFilter !== 'ALL' ||
    brandFilter !== 'ALL' ||
    dateFrom !== '' ||
    dateTo !== '' ||
    searchQuery.trim() !== '';

  function resetFilters() {
    setCustomerFilter('ALL');
    setRegionFilter('ALL');
    setBrandFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setSearchQuery('');
  }

  function handleExportCsv() {
    const rows = filteredEntries.map((e) => {
      const o = outletMap.get(e.outlet_id);
      const p = productMap.get(e.product_id);
      return {
        Date: e.recorded_date,
        Customer: o?.customer_name || '',
        Outlet: o?.name || '',
        Region: o?.region || '',
        SKU_Code: p?.product_code || '',
        Product_Name: p?.product_name || '',
        Brand: p?.brand_group || '',
        Display_Units: e.display_units,
        Store_Input: e.store_input_qty,
        Store_Unit_Type: e.store_unit_type,
        Units_Per_Carton: e.units_per_carton_snapshot,
        Store_Units_Calc: e.store_units_calc,
        Total_Units: e.total_units,
        Submitted_By: e.submitted_by_name || e.submitted_by_email,
      };
    });
    downloadCsv(`merchhub-soh-analysis-${new Date().toISOString().slice(0, 10)}.csv`, rows);
  }

  const { kpis, trendByDate, stockHealth, fastOutlets, slowOutlets, oosWatchlist, topSkus, customerBreakdown } =
    analytics;

  const displaySharePct =
    kpis.latestTotalUnits > 0
      ? Math.round((kpis.latestDisplayUnits / kpis.latestTotalUnits) * 100)
      : 0;
  const totalHealthCount =
    stockHealth.healthy + stockHealth.low + stockHealth.oos + stockHealth.high;
  const maxTrendTotal = Math.max(1, ...trendByDate.map((t) => t.totalUnits));
  const maxFastVel = Math.max(1, ...(fastOutlets.slice(0, 10).map((o) => o.weeklyVelocity)));
  const maxSlowStock = Math.max(1, ...(slowOutlets.slice(0, 10).map((o) => o.latestTotalUnits)));

  return (
    <div className="mh-container mh-analysis-page">
      {/* Header & Controls */}
      <section className="mh-card mh-analysis-header-card">
        <div className="mh-analysis-top">
          <div>
            <span className="mh-eyebrow">
              <BarChart3 size={13} />
              SOH Performance &amp; Anomaly Intelligence
            </span>
            <h2 className="mh-section-title">Outlet Velocity &amp; Stock Health</h2>
            <p className="mh-section-sub">
              Spot fast-moving outlets, stagnant inventory, stockout risks, and suspicious counts
              across all submitted SOH dates.
            </p>
          </div>

          <div className="mh-analysis-actions">
            {canManageAssignments && (
              <button type="button" className="mh-btn mh-btn-apricot" onClick={onOpenSmModal}>
                <Users size={15} />
                <span>SM &amp; Access</span>
              </button>
            )}
            <button
              type="button"
              className="mh-btn mh-btn-outline"
              onClick={handleExportCsv}
              disabled={filteredEntries.length === 0}
            >
              <Download size={15} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              className="mh-btn mh-btn-outline"
              onClick={onRefreshSoh}
              disabled={loadingSoh}
              title="Refresh live data from Supabase"
            >
              <RefreshCw size={15} className={loadingSoh ? 'mh-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="mh-filter-grid">
          <div className="mh-search-inline">
            <Search size={15} />
            <input
              type="text"
              placeholder="Search outlet or SKU..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button type="button" className="mh-icon-clear" onClick={() => setSearchQuery('')}>
                <X size={13} />
              </button>
            )}
          </div>

          <select
            className="mh-select-sm"
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
          >
            <option value="ALL">All Customers ({customersWithData.length})</option>
            {customersWithData.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            className="mh-select-sm"
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
          >
            <option value="ALL">All Regions</option>
            {availableRegions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          <select
            className="mh-select-sm"
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
          >
            <option value="ALL">All Brands</option>
            {availableBrands.map((b) => (
              <option key={b} value={b}>
                {b.replace('-FG', '')}
              </option>
            ))}
          </select>

          <div className="mh-date-range-pair">
            <input
              type="date"
              className="mh-select-sm"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="From date"
            />
            <span className="mh-range-sep">to</span>
            <input
              type="date"
              className="mh-select-sm"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="To date"
            />
          </div>

          {hasActiveFilters && (
            <button type="button" className="mh-text-btn" onClick={resetFilters}>
              Reset filters
            </button>
          )}
        </div>
      </section>

      {loadingSoh ? (
        <div className="mh-loading-card">
          <div className="mh-spinner" />
          <p>Analyzing live stock-on-hand records...</p>
        </div>
      ) : (
        <>
          {/* 5 KPI Cards */}
          <section className="mh-kpi-grid">
            <div className="mh-kpi-card">
              <div className="mh-kpi-icon is-green">
                <Store size={19} />
              </div>
              <div className="mh-kpi-label">Outlets Monitored</div>
              <div className="mh-kpi-val">{kpis.outletsTracked.toLocaleString()}</div>
              <div className="mh-kpi-sub">
                {kpis.skusTracked} SKUs · {kpis.entriesCount.toLocaleString()} records
              </div>
            </div>

            <div className="mh-kpi-card">
              <div className="mh-kpi-icon is-sage">
                <Package size={19} />
              </div>
              <div className="mh-kpi-label">Latest Total SOH</div>
              <div className="mh-kpi-val">{kpis.latestTotalUnits.toLocaleString()}</div>
              <div className="mh-split-mini">
                <div className="mh-split-bar">
                  <div style={{ width: `${displaySharePct}%` }} className="mh-split-disp" />
                </div>
                <span className="mh-kpi-sub">
                  {displaySharePct}% display · {100 - displaySharePct}% store
                </span>
              </div>
            </div>

            <div className="mh-kpi-card">
              <div className="mh-kpi-icon is-green">
                <TrendingUp size={19} />
              </div>
              <div className="mh-kpi-label">Avg Weekly Movement</div>
              <div className="mh-kpi-val">{kpis.avgWeeklyDepletion.toLocaleString()}</div>
              <div className="mh-kpi-sub">units / week across active outlets</div>
            </div>

            <div className="mh-kpi-card">
              <div className="mh-kpi-icon is-gold">
                <AlertTriangle size={19} />
              </div>
              <div className="mh-kpi-label">OOS &amp; Low Stock</div>
              <div className="mh-kpi-val">
                {kpis.oosCount}
                <span className="mh-kpi-val-muted"> / {kpis.lowStockCount} low</span>
              </div>
              <div className="mh-kpi-sub">SKU-outlet pairs needing replenishment</div>
            </div>

            <button
              type="button"
              className="mh-kpi-card mh-kpi-clickable"
              onClick={() =>
                anomalySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
            >
              <div className="mh-kpi-icon is-rose">
                <ShieldAlert size={19} />
              </div>
              <div className="mh-kpi-label">Suspicious Values</div>
              <div className="mh-kpi-val">{kpis.anomalyCount}</div>
              <div className="mh-kpi-sub is-link">
                Review flagged counts <ArrowUpRight size={13} />
              </div>
            </button>
          </section>

          {/* Visual Charts Row: Trend + Stock Health & Chains */}
          <section className="mh-two-col">
            {/* SOH Trend SVG Chart */}
            <div className="mh-card mh-chart-card">
              <div className="mh-card-head">
                <div>
                  <h3>SOH Stock Trend by Date</h3>
                  <p>Display units vs backroom store units (cartons auto-converted)</p>
                </div>
                <div className="mh-chart-legend">
                  <span>
                    <i className="mh-dot is-disp" /> Display
                  </span>
                  <span>
                    <i className="mh-dot is-store" /> Store
                  </span>
                </div>
              </div>

              {trendByDate.length === 0 ? (
                <div className="mh-empty-inline">No SOH data for selected filters.</div>
              ) : (
                <div className="mh-svg-chart-wrap">
                  <svg
                    viewBox={`0 0 ${Math.max(420, trendByDate.length * 88)} 230`}
                    className="mh-svg-chart"
                    role="img"
                    aria-label="Stock on hand trend chart"
                  >
                    {/* Subtle horizontal guide lines */}
                    {[0.25, 0.5, 0.75, 1].map((frac) => {
                      const y = 185 - frac * 145;
                      return (
                        <g key={frac}>
                          <line
                            x1="12"
                            y1={y}
                            x2={Math.max(408, trendByDate.length * 88 - 12)}
                            y2={y}
                            stroke="rgba(148,139,122,0.18)"
                            strokeDasharray="3 3"
                          />
                        </g>
                      );
                    })}

                    {trendByDate.map((pt, idx) => {
                      const colWidth = Math.max(420, trendByDate.length * 88) / trendByDate.length;
                      const barW = Math.min(46, colWidth * 0.52);
                      const cx = idx * colWidth + colWidth / 2;
                      const totalH = (pt.totalUnits / maxTrendTotal) * 145;
                      const dispH = (pt.displayUnits / maxTrendTotal) * 145;
                      const storeH = Math.max(0, totalH - dispH);
                      const yStore = 185 - totalH;
                      const yDisp = 185 - dispH;
                      const isHover = hoveredBar === pt.date;

                      return (
                        <g
                          key={pt.date}
                          className="mh-chart-bar-group"
                          onMouseEnter={() => setHoveredBar(pt.date)}
                          onMouseLeave={() => setHoveredBar(null)}
                        >
                          {/* Store bar (top segment, apricot) */}
                          {storeH > 0 && (
                            <rect
                              x={cx - barW / 2}
                              y={yStore}
                              width={barW}
                              height={storeH}
                              rx="6"
                              fill="#f6ca95"
                              opacity={isHover ? 1 : 0.92}
                            />
                          )}
                          {/* Display bar (bottom segment, fresh green) */}
                          <rect
                            x={cx - barW / 2}
                            y={yDisp}
                            width={barW}
                            height={Math.max(2, dispH)}
                            rx="6"
                            fill={isHover ? '#39b54b' : '#69b56f'}
                          />
                          {/* Total value label above bar */}
                          <text
                            x={cx}
                            y={Math.max(16, yStore - 8)}
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill="#0f0f11"
                          >
                            {pt.totalUnits.toLocaleString()}
                          </text>
                          {/* Date label */}
                          <text
                            x={cx}
                            y="206"
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="600"
                            fill="#948b7a"
                          >
                            {formatDateLabel(pt.date)}
                          </text>
                          <text
                            x={cx}
                            y="221"
                            textAnchor="middle"
                            fontSize="10"
                            fill="#948b7a"
                          >
                            {pt.outletsCount} out.
                          </text>
                        </g>
                      );
                    })}
                  </svg>

                  {hoveredBar && (() => {
                    const pt = trendByDate.find((t) => t.date === hoveredBar);
                    if (!pt) return null;
                    return (
                      <div className="mh-chart-tooltip">
                        <strong>{formatDateLabel(pt.date)}</strong>: {pt.displayUnits.toLocaleString()} display +{' '}
                        {pt.storeUnits.toLocaleString()} store ={' '}
                        <strong>{pt.totalUnits.toLocaleString()} u</strong> ({pt.outletsCount} outlets,{' '}
                        {pt.oosCount} OOS)
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Stock Health & Chain Breakdown */}
            <div className="mh-card mh-chart-card">
              <div className="mh-card-head">
                <div>
                  <h3>Stock Health &amp; Top Chains</h3>
                  <p>Latest SKU-outlet inventory condition across your network</p>
                </div>
              </div>

              {totalHealthCount > 0 && (
                <div className="mh-health-block">
                  <div className="mh-health-bar">
                    {[
                      { k: 'healthy', v: stockHealth.healthy, cls: 'is-healthy' },
                      { k: 'high', v: stockHealth.high, cls: 'is-high' },
                      { k: 'low', v: stockHealth.low, cls: 'is-low' },
                      { k: 'oos', v: stockHealth.oos, cls: 'is-oos' },
                    ].map((seg) =>
                      seg.v > 0 ? (
                        <div
                          key={seg.k}
                          className={`mh-health-seg ${seg.cls}`}
                          style={{ width: `${(seg.v / totalHealthCount) * 100}%` }}
                          title={`${seg.k}: ${seg.v}`}
                        />
                      ) : null
                    )}
                  </div>
                  <div className="mh-health-legend">
                    <span>
                      <i className="mh-dot is-healthy" /> Healthy ({stockHealth.healthy})
                    </span>
                    <span>
                      <i className="mh-dot is-high" /> High / Bulk ({stockHealth.high})
                    </span>
                    <span>
                      <i className="mh-dot is-low" /> Low 1–6 u ({stockHealth.low})
                    </span>
                    <span>
                      <i className="mh-dot is-oos" /> OOS 0 u ({stockHealth.oos})
                    </span>
                  </div>
                </div>
              )}

              <div className="mh-chain-list">
                {customerBreakdown.slice(0, 6).map((c) => {
                  const pct =
                    customerBreakdown[0]?.latestUnits > 0
                      ? Math.round((c.latestUnits / customerBreakdown[0].latestUnits) * 100)
                      : 0;
                  return (
                    <div key={c.customerName} className="mh-chain-row">
                      <div className="mh-chain-top">
                        <span className="mh-chain-name">
                          {c.customerName}
                          <small>{c.outlets} outlets</small>
                        </span>
                        <span className="mh-chain-nums">
                          <strong>{c.latestUnits.toLocaleString()} u</strong>
                          {c.weeklyVelocity > 0 && (
                            <span className="mh-vel-pill">-{c.weeklyVelocity}/wk</span>
                          )}
                        </span>
                      </div>
                      <div className="mh-mini-track">
                        <div className="mh-mini-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Fast-Selling vs Slow-Selling Outlets */}
          <section className="mh-two-col">
            {/* Fast Movers */}
            <div className="mh-card mh-velocity-card">
              <div className="mh-card-head">
                <div className="mh-head-with-icon">
                  <div className="mh-title-badge is-fast">
                    <Flame size={17} />
                  </div>
                  <div>
                    <h3>Fast-Selling Outlets</h3>
                    <p>Highest weekly unit sell-through across consecutive SOH visits</p>
                  </div>
                </div>
                <span className="mh-count-pill is-green">{fastOutlets.length} moving</span>
              </div>

              {fastOutlets.length === 0 ? (
                <div className="mh-empty-inline">
                  Needs at least 2 recorded dates per outlet to calculate depletion velocity.
                </div>
              ) : (
                <div className="mh-rank-list">
                  {fastOutlets.slice(0, 8).map((o, i) => (
                    <div key={o.outletId} className="mh-rank-row">
                      <div className="mh-rank-num is-fast">{i + 1}</div>
                      <div className="mh-rank-body">
                        <div className="mh-rank-top">
                          <div>
                            <span className="mh-rank-title">{o.outletName}</span>
                            <span className="mh-rank-sub">
                              {o.customerName} · {o.region}
                            </span>
                          </div>
                          <div className="mh-rank-metric is-fast">
                            <strong>{o.weeklyVelocity.toLocaleString()}</strong>
                            <span>u / wk</span>
                          </div>
                        </div>
                        <div className="mh-mini-track">
                          <div
                            className="mh-mini-fill is-fast"
                            style={{ width: `${Math.round((o.weeklyVelocity / maxFastVel) * 100)}%` }}
                          />
                        </div>
                        <div className="mh-rank-foot">
                          <span>Sell-through: {o.sellThroughPct}%</span>
                          <span>On hand: {o.latestTotalUnits.toLocaleString()} u</span>
                          {o.daysOfCover !== null && <span>~{o.daysOfCover}d cover</span>}
                          <button
                            type="button"
                            className="mh-inline-link"
                            onClick={() => onInspectOutletDate(o.outletId, o.latestDate)}
                          >
                            Open <ExternalLink size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Slow Movers / Stagnant */}
            <div className="mh-card mh-velocity-card">
              <div className="mh-card-head">
                <div className="mh-head-with-icon">
                  <div className="mh-title-badge is-slow">
                    <Snail size={17} />
                  </div>
                  <div>
                    <h3>Slow-Moving &amp; Stagnant Outlets</h3>
                    <p>High stock sitting idle with minimal movement between visits</p>
                  </div>
                </div>
                <span className="mh-count-pill is-gold">{slowOutlets.length} watched</span>
              </div>

              {slowOutlets.length === 0 ? (
                <div className="mh-empty-inline">
                  No stagnant multi-visit outlets detected for the current filters.
                </div>
              ) : (
                <div className="mh-rank-list">
                  {slowOutlets.slice(0, 8).map((o, i) => (
                    <div key={o.outletId} className="mh-rank-row">
                      <div className="mh-rank-num is-slow">{i + 1}</div>
                      <div className="mh-rank-body">
                        <div className="mh-rank-top">
                          <div>
                            <span className="mh-rank-title">{o.outletName}</span>
                            <span className="mh-rank-sub">
                              {o.customerName} · {o.region}
                            </span>
                          </div>
                          <div className="mh-rank-metric is-slow">
                            <strong>{o.sellThroughPct}%</strong>
                            <span>moved</span>
                          </div>
                        </div>
                        <div className="mh-mini-track">
                          <div
                            className="mh-mini-fill is-slow"
                            style={{
                              width: `${Math.round((o.latestTotalUnits / maxSlowStock) * 100)}%`,
                            }}
                          />
                        </div>
                        <div className="mh-rank-foot">
                          <span>Idle SOH: {o.latestTotalUnits.toLocaleString()} u</span>
                          <span>Velocity: {o.weeklyVelocity} u/wk</span>
                          {o.stagnantPairs > 0 && <span>{o.stagnantPairs} flat SKUs</span>}
                          <button
                            type="button"
                            className="mh-inline-link"
                            onClick={() => onInspectOutletDate(o.outletId, o.latestDate)}
                          >
                            Open <ExternalLink size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Suspicious Values & Anomaly Detector */}
          <section className="mh-card mh-anomaly-card" ref={anomalySectionRef}>
            <div className="mh-card-head mh-wrap-head">
              <div className="mh-head-with-icon">
                <div className="mh-title-badge is-rose">
                  <AlertOctagon size={18} />
                </div>
                <div>
                  <h3>Suspicious Values &amp; Data Anomalies</h3>
                  <p>
                    Auto-detects possible carton/unit mix-ups, extreme outliers, sudden stock
                    drops to zero, unexplained jumps, and repeated copy-paste counts.
                  </p>
                </div>
              </div>

              <div className="mh-filter-pills">
                {[
                  { id: 'ALL', label: `All (${analytics.anomalies.length})` },
                  { id: 'CARTON_UNIT_SWAP', label: 'Carton/Unit Mix-up' },
                  { id: 'EXTREME_OUTLIER', label: 'Extreme Outlier' },
                  { id: 'SUDDEN_DROP_TO_ZERO', label: 'Drop to 0' },
                  { id: 'SUDDEN_SPIKE', label: 'Sudden Jump' },
                  { id: 'STALE_DUPLICATE', label: 'Repeated Count' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`mh-chip-btn ${anomalyTypeFilter === f.id ? 'is-active' : ''}`}
                    onClick={() => setAnomalyTypeFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {visibleAnomalies.length === 0 ? (
              <div className="mh-clean-state">
                <Activity size={22} />
                <span>No suspicious entries flagged under this filter. Data looks clean!</span>
              </div>
            ) : (
              <div className="mh-anomaly-list">
                {visibleAnomalies.slice(0, 25).map((a) => (
                  <div
                    key={a.id}
                    className={`mh-anomaly-item ${a.severity === 'high' ? 'is-high' : 'is-med'}`}
                  >
                    <div className="mh-anomaly-main">
                      <div className="mh-anomaly-badges">
                        <span
                          className={`mh-sev-pill ${a.severity === 'high' ? 'is-high' : 'is-med'}`}
                        >
                          {a.severity === 'high' ? 'High Priority' : 'Review'}
                        </span>
                        <span className="mh-type-pill">{a.label}</span>
                        <span className="mh-date-tag">{formatDateLabel(a.recordedDate)}</span>
                      </div>
                      <div className="mh-anomaly-title">
                        <strong>{a.outletName}</strong>
                        <span>
                          ({a.customerName} · {a.region})
                        </span>
                        <span className="mh-sep">·</span>
                        <span>{a.productName}</span>
                      </div>
                      <p className="mh-anomaly-detail">{a.detail}</p>
                    </div>
                    <div className="mh-anomaly-right">
                      <div className="mh-anomaly-val">
                        {a.totalUnits.toLocaleString()} <small>u</small>
                      </div>
                      <button
                        type="button"
                        className="mh-btn mh-btn-sm"
                        onClick={() => onInspectOutletDate(a.outletId, a.recordedDate)}
                      >
                        Inspect <ExternalLink size={12} />
                      </button>
                    </div>
                  </div>
                ))}
                {visibleAnomalies.length > 25 && (
                  <div className="mh-more-note">
                    Showing top 25 of {visibleAnomalies.length} flagged records — narrow filters to
                    inspect specific chains or regions.
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Bottom Action Tables: Stockout Watchlist & Top SKUs */}
          <section className="mh-card mh-table-card">
            <div className="mh-card-head mh-wrap-head">
              <div className="mh-seg-tabs">
                <button
                  type="button"
                  className={bottomTab === 'OOS' ? 'is-active' : ''}
                  onClick={() => setBottomTab('OOS')}
                >
                  <TrendingDown size={14} /> Stockout &amp; Low Stock ({oosWatchlist.length})
                </button>
                <button
                  type="button"
                  className={bottomTab === 'SKUS' ? 'is-active' : ''}
                  onClick={() => setBottomTab('SKUS')}
                >
                  <Package size={14} /> Top Moving SKUs ({topSkus.length})
                </button>
              </div>
            </div>

            {bottomTab === 'OOS' ? (
              <div className="mh-table-scroll">
                <table className="mh-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Outlet</th>
                      <th>Product</th>
                      <th>Latest Date</th>
                      <th className="mh-num">Current SOH</th>
                      <th className="mh-num">Prev Visit</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {oosWatchlist.slice(0, 25).map((item, idx) => (
                      <tr key={`${item.outletId}-${item.productId}-${idx}`}>
                        <td>
                          <span
                            className={`mh-status-pill ${
                              item.severity === 'oos' ? 'is-oos' : 'is-low'
                            }`}
                          >
                            {item.severity === 'oos' ? 'OOS' : 'Low'}
                          </span>
                        </td>
                        <td>
                          <div className="mh-td-bold">{item.outletName}</div>
                          <div className="mh-td-sub">
                            {item.customerName} · {item.region}
                          </div>
                        </td>
                        <td>
                          <div className="mh-td-bold">{item.productName}</div>
                          <div className="mh-td-sub">{item.productCode}</div>
                        </td>
                        <td>{formatDateLabel(item.recordedDate)}</td>
                        <td className="mh-num mh-td-bold">{item.totalUnits} u</td>
                        <td className="mh-num">
                          {item.prevUnits !== null ? `${item.prevUnits} u` : '—'}
                        </td>
                        <td className="mh-num">
                          <button
                            type="button"
                            className="mh-inline-link"
                            onClick={() => onInspectOutletDate(item.outletId, item.recordedDate)}
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                    {oosWatchlist.length === 0 && (
                      <tr>
                        <td colSpan={7} className="mh-empty-td">
                          No stockouts or critical low-stock SKUs under the current filters!
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mh-table-scroll">
                <table className="mh-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Brand</th>
                      <th className="mh-num">Carton Size</th>
                      <th className="mh-num">Outlets</th>
                      <th className="mh-num">Weekly Depletion</th>
                      <th className="mh-num">Current SOH</th>
                      <th className="mh-num">OOS Outlets</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSkus.slice(0, 25).map((s) => (
                      <tr key={s.productId}>
                        <td>
                          <div className="mh-td-bold">{s.productName}</div>
                          <div className="mh-td-sub">{s.productCode}</div>
                        </td>
                        <td>
                          <span className="mh-code-badge">{s.brandGroup.replace('-FG', '')}</span>
                        </td>
                        <td className="mh-num">{s.unitsPerCarton} u/ctn</td>
                        <td className="mh-num">{s.outletsReporting}</td>
                        <td className="mh-num mh-td-green">
                          <strong>{s.weeklyVelocity.toLocaleString()}</strong> u/wk
                        </td>
                        <td className="mh-num">{s.latestTotalUnits.toLocaleString()} u</td>
                        <td className="mh-num">
                          {s.oosOutlets > 0 ? (
                            <span className="mh-status-pill is-oos">{s.oosOutlets}</span>
                          ) : (
                            '0'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
