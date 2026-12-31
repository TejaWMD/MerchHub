// src/lib/analyticsEngine.js
// Computes SOH KPIs, outlet velocity (fast vs slow movers), stockout/low-stock alerts,
// weekly trends, SKU performance, and suspicious value / anomaly detection.

function daysBetween(dateStrA, dateStrB) {
  const a = new Date(`${dateStrA}T00:00:00Z`).getTime();
  const b = new Date(`${dateStrB}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)));
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function runSohAnalytics({ entries, outletMap, productMap }) {
  if (!entries || entries.length === 0) {
    return {
      kpis: {
        outletsTracked: 0,
        skusTracked: 0,
        entriesCount: 0,
        latestTotalUnits: 0,
        latestDisplayUnits: 0,
        latestStoreUnits: 0,
        oosCount: 0,
        lowStockCount: 0,
        anomalyCount: 0,
        avgWeeklyDepletion: 0,
      },
      trendByDate: [],
      stockHealth: { healthy: 0, low: 0, oos: 0, high: 0 },
      fastOutlets: [],
      slowOutlets: [],
      anomalies: [],
      oosWatchlist: [],
      topSkus: [],
      customerBreakdown: [],
    };
  }

  // Group entries by (outlet_id, product_id) sorted chronologically
  const seriesByPair = new Map();
  const valuesByProduct = new Map();
  const dateAgg = new Map();
  const uniqueOutlets = new Set();
  const uniqueProducts = new Set();

  for (const e of entries) {
    const outlet = outletMap.get(e.outlet_id);
    const product = productMap.get(e.product_id);
    if (!outlet || !product) continue;

    uniqueOutlets.add(e.outlet_id);
    uniqueProducts.add(e.product_id);

    const pairKey = `${e.outlet_id}::${e.product_id}`;
    if (!seriesByPair.has(pairKey)) seriesByPair.set(pairKey, []);
    seriesByPair.get(pairKey).push(e);

    if (!valuesByProduct.has(e.product_id)) valuesByProduct.set(e.product_id, []);
    valuesByProduct.get(e.product_id).push(Number(e.total_units || 0));

    const d = e.recorded_date;
    if (!dateAgg.has(d)) {
      dateAgg.set(d, {
        date: d,
        displayUnits: 0,
        storeUnits: 0,
        totalUnits: 0,
        entries: 0,
        oosCount: 0,
        outletSet: new Set(),
      });
    }
    const da = dateAgg.get(d);
    const disp = Number(e.display_units || 0);
    const st = Number(e.store_units_calc || 0);
    const tot = Number(e.total_units || disp + st);
    da.displayUnits += disp;
    da.storeUnits += st;
    da.totalUnits += tot;
    da.entries += 1;
    if (tot === 0) da.oosCount += 1;
    da.outletSet.add(e.outlet_id);
  }

  // Product median SOH across network for outlier detection
  const productMedianMap = new Map();
  for (const [pid, vals] of valuesByProduct.entries()) {
    productMedianMap.set(pid, median(vals.filter((v) => v > 0)));
  }

  // Per-outlet & per-SKU aggregation
  const outletStats = new Map();
  const skuStats = new Map();
  const customerStats = new Map();
  const anomalies = [];
  const oosWatchlist = [];

  let latestTotalUnits = 0;
  let latestDisplayUnits = 0;
  let latestStoreUnits = 0;
  let oosCount = 0;
  let lowStockCount = 0;
  const stockHealth = { healthy: 0, low: 0, oos: 0, high: 0 };

  function getOutletStat(oid) {
    if (!outletStats.has(oid)) {
      const o = outletMap.get(oid);
      outletStats.set(oid, {
        outletId: oid,
        outletName: o.name,
        customerId: o.customer_id,
        customerName: o.customer_name,
        region: o.region || 'Unassigned',
        latestDate: '',
        datesVisited: new Set(),
        skuCount: 0,
        latestTotalUnits: 0,
        latestDisplayUnits: 0,
        latestStoreUnits: 0,
        oosSkus: 0,
        lowSkus: 0,
        totalDepletionUnits: 0,
        weeklyDepletionSum: 0,
        comparisonsCount: 0,
        stagnantPairs: 0,
        restockEvents: 0,
        topMovingSku: null,
        topMovingRate: 0,
      });
    }
    return outletStats.get(oid);
  }

  function getSkuStat(pid) {
    if (!skuStats.has(pid)) {
      const p = productMap.get(pid);
      skuStats.set(pid, {
        productId: pid,
        productCode: p.product_code,
        productName: p.product_name,
        brandGroup: p.brand_group,
        unitsPerCarton: p.units_per_carton,
        outletsReporting: 0,
        latestTotalUnits: 0,
        oosOutlets: 0,
        lowOutlets: 0,
        totalDepletionUnits: 0,
        weeklyVelocitySum: 0,
        comparisons: 0,
      });
    }
    return skuStats.get(pid);
  }

  for (const [, rawSeries] of seriesByPair.entries()) {
    const series = [...rawSeries].sort((a, b) => a.recorded_date.localeCompare(b.recorded_date));
    const latest = series[series.length - 1];
    const outlet = outletMap.get(latest.outlet_id);
    const product = productMap.get(latest.product_id);
    const oStat = getOutletStat(latest.outlet_id);
    const sStat = getSkuStat(latest.product_id);

    const latestTot = Number(latest.total_units || 0);
    const latestDisp = Number(latest.display_units || 0);
    const latestStore = Number(latest.store_units_calc || 0);

    latestTotalUnits += latestTot;
    latestDisplayUnits += latestDisp;
    latestStoreUnits += latestStore;

    oStat.skuCount += 1;
    oStat.latestTotalUnits += latestTot;
    oStat.latestDisplayUnits += latestDisp;
    oStat.latestStoreUnits += latestStore;
    if (!oStat.latestDate || latest.recorded_date > oStat.latestDate) {
      oStat.latestDate = latest.recorded_date;
    }

    sStat.outletsReporting += 1;
    sStat.latestTotalUnits += latestTot;

    for (const row of series) {
      oStat.datesVisited.add(row.recorded_date);
    }

    // Stock health classification (latest snapshot)
    if (latestTot === 0) {
      oosCount += 1;
      oStat.oosSkus += 1;
      sStat.oosOutlets += 1;
      stockHealth.oos += 1;
      oosWatchlist.push({
        severity: 'oos',
        outletId: outlet.id,
        outletName: outlet.name,
        customerName: outlet.customer_name,
        region: outlet.region || '—',
        productId: product.id,
        productCode: product.product_code,
        productName: product.product_name,
        recordedDate: latest.recorded_date,
        totalUnits: 0,
        prevUnits: series.length >= 2 ? Number(series[series.length - 2].total_units || 0) : null,
      });
    } else if (latestTot <= 6) {
      lowStockCount += 1;
      oStat.lowSkus += 1;
      sStat.lowOutlets += 1;
      stockHealth.low += 1;
      oosWatchlist.push({
        severity: 'low',
        outletId: outlet.id,
        outletName: outlet.name,
        customerName: outlet.customer_name,
        region: outlet.region || '—',
        productId: product.id,
        productCode: product.product_code,
        productName: product.product_name,
        recordedDate: latest.recorded_date,
        totalUnits: latestTot,
        prevUnits: series.length >= 2 ? Number(series[series.length - 2].total_units || 0) : null,
      });
    } else if (latestTot >= Math.max(96, product.units_per_carton * 4)) {
      stockHealth.high += 1;
    } else {
      stockHealth.healthy += 1;
    }

    // Period-over-period movement & anomaly checks
    let pairDepletionSum = 0;
    let pairWeeksSum = 0;
    let consecutiveIdentical = 1;

    for (let i = 0; i < series.length; i++) {
      const cur = series[i];
      const curTot = Number(cur.total_units || 0);
      const curDisp = Number(cur.display_units || 0);
      const curStoreQty = Number(cur.store_input_qty || 0);
      const upc = Number(cur.units_per_carton_snapshot || product.units_per_carton || 1);
      const skuMed = productMedianMap.get(product.id) || 24;

      // Anomaly 1: Possible Carton vs Unit entry swap
      if (cur.store_unit_type === 'cartons' && curStoreQty >= 10) {
        anomalies.push({
          id: `ctn-${cur.id}`,
          type: 'CARTON_UNIT_SWAP',
          label: 'Possible Carton/Unit Mix-up',
          severity: curStoreQty >= 15 ? 'high' : 'medium',
          outletId: outlet.id,
          outletName: outlet.name,
          customerName: outlet.customer_name,
          region: outlet.region || '—',
          productId: product.id,
          productCode: product.product_code,
          productName: product.product_name,
          recordedDate: cur.recorded_date,
          totalUnits: curTot,
          detail: `Entered ${curStoreQty} cartons in store (${cur.store_units_calc} u @ ${upc}/ctn) + ${curDisp} on display = ${curTot} u. Verify if loose units were entered while toggled to Cartons.`,
        });
      } else if (curTot >= Math.max(240, skuMed * 4.5)) {
        // Anomaly 2: Extreme outlier vs SKU median
        anomalies.push({
          id: `out-${cur.id}`,
          type: 'EXTREME_OUTLIER',
          label: 'Extreme Stock Outlier',
          severity: curTot >= Math.max(400, skuMed * 7) ? 'high' : 'medium',
          outletId: outlet.id,
          outletName: outlet.name,
          customerName: outlet.customer_name,
          region: outlet.region || '—',
          productId: product.id,
          productCode: product.product_code,
          productName: product.product_name,
          recordedDate: cur.recorded_date,
          totalUnits: curTot,
          detail: `Recorded ${curTot} units vs network median of ${Math.round(skuMed)} u for this SKU (${(curTot / Math.max(1, skuMed)).toFixed(1)}× higher). Check for extra digit or bulk promo.`,
        });
      }

      if (i > 0) {
        const prev = series[i - 1];
        const prevTot = Number(prev.total_units || 0);
        const days = daysBetween(prev.recorded_date, cur.recorded_date);
        const weeks = Math.max(0.5, days / 7);
        const delta = curTot - prevTot;

        oStat.comparisonsCount += 1;
        sStat.comparisons += 1;

        if (delta < 0) {
          const sold = Math.abs(delta);
          const weeklyRate = sold / weeks;
          oStat.totalDepletionUnits += sold;
          oStat.weeklyDepletionSum += weeklyRate;
          sStat.totalDepletionUnits += sold;
          sStat.weeklyVelocitySum += weeklyRate;
          pairDepletionSum += sold;
          pairWeeksSum += weeks;

          // Anomaly 3: Sudden drop to zero from substantial stock
          if (curTot === 0 && prevTot >= 36) {
            anomalies.push({
              id: `drop-${cur.id}`,
              type: 'SUDDEN_DROP_TO_ZERO',
              label: 'Sudden Drop to Zero',
              severity: prevTot >= 72 ? 'high' : 'medium',
              outletId: outlet.id,
              outletName: outlet.name,
              customerName: outlet.customer_name,
              region: outlet.region || '—',
              productId: product.id,
              productCode: product.product_code,
              productName: product.product_name,
              recordedDate: cur.recorded_date,
              totalUnits: 0,
              detail: `Dropped from ${prevTot} u (${prev.recorded_date}) straight to 0 u in ${days}d. Verify true stockout vs missed backroom count.`,
            });
          }
        } else if (delta > 0) {
          oStat.restockEvents += 1;
          // Anomaly 4: Sudden massive spike
          if (delta >= 120 && (prevTot === 0 ? delta >= 200 : curTot / Math.max(1, prevTot) >= 3)) {
            anomalies.push({
              id: `spike-${cur.id}`,
              type: 'SUDDEN_SPIKE',
              label: 'Unusual Stock Jump',
              severity: delta >= 250 ? 'high' : 'medium',
              outletId: outlet.id,
              outletName: outlet.name,
              customerName: outlet.customer_name,
              region: outlet.region || '—',
              productId: product.id,
              productCode: product.product_code,
              productName: product.product_name,
              recordedDate: cur.recorded_date,
              totalUnits: curTot,
              detail: `Jumped +${delta} u (${prevTot} → ${curTot} u) in ${days}d. Confirm whether major replenishment arrived or data entry error.`,
            });
          }
        }

        // Track stagnant / identical non-zero counts
        if (curTot === prevTot && curTot > 0) {
          consecutiveIdentical += 1;
          if (curTot >= 12) oStat.stagnantPairs += 1;
        } else {
          consecutiveIdentical = 1;
        }

        if (consecutiveIdentical === 3 && curTot >= 5) {
          anomalies.push({
            id: `stale-${cur.id}`,
            type: 'STALE_DUPLICATE',
            label: 'Repeated Identical Count',
            severity: 'medium',
            outletId: outlet.id,
            outletName: outlet.name,
            customerName: outlet.customer_name,
            region: outlet.region || '—',
            productId: product.id,
            productCode: product.product_code,
            productName: product.product_name,
            recordedDate: cur.recorded_date,
            totalUnits: curTot,
            detail: `Exact same count (${curTot} u) recorded across 3 consecutive visits. Verify stock is genuinely not moving rather than copied forward.`,
          });
        }
      }
    }

    if (pairWeeksSum > 0) {
      const rate = pairDepletionSum / pairWeeksSum;
      if (rate > oStat.topMovingRate) {
        oStat.topMovingRate = rate;
        oStat.topMovingSku = product.product_name;
      }
    }
  }

  // Finalize Outlet Velocity Lists
  const allOutletsAnalyzed = [...outletStats.values()].map((o) => {
    const visits = o.datesVisited.size;
    const weeklyVelocity = o.comparisonsCount > 0 ? o.weeklyDepletionSum : 0;
    const avgPerSkuMoved = o.comparisonsCount > 0 ? o.totalDepletionUnits / o.comparisonsCount : 0;
    const sellThroughPct =
      o.latestTotalUnits + o.totalDepletionUnits > 0
        ? Math.round((o.totalDepletionUnits / (o.latestTotalUnits + o.totalDepletionUnits)) * 100)
        : 0;
    const daysOfCover =
      weeklyVelocity > 0.5 ? Math.round((o.latestTotalUnits / weeklyVelocity) * 7) : null;

    // Customer chain rollup
    if (!customerStats.has(o.customerName)) {
      customerStats.set(o.customerName, {
        customerName: o.customerName,
        outlets: 0,
        latestUnits: 0,
        weeklyVelocity: 0,
        oosSkus: 0,
      });
    }
    const cs = customerStats.get(o.customerName);
    cs.outlets += 1;
    cs.latestUnits += o.latestTotalUnits;
    cs.weeklyVelocity += weeklyVelocity;
    cs.oosSkus += o.oosSkus;

    return {
      ...o,
      visits,
      weeklyVelocity: Math.round(weeklyVelocity * 10) / 10,
      avgPerSkuMoved: Math.round(avgPerSkuMoved * 10) / 10,
      sellThroughPct,
      daysOfCover,
    };
  });

  // Fast-selling outlets: outlets with real multi-visit depletion velocity
  const fastOutlets = allOutletsAnalyzed
    .filter((o) => o.totalDepletionUnits > 0)
    .sort((a, b) => b.weeklyVelocity - a.weeklyVelocity || b.sellThroughPct - a.sellThroughPct);

  // Slow-selling / stagnant outlets: multi-visit outlets with stock sitting high and low sell-through
  const slowOutlets = allOutletsAnalyzed
    .filter((o) => o.latestTotalUnits >= 15 && (o.visits >= 2 || o.stagnantPairs > 0))
    .sort((a, b) => {
      // Lowest sell-through % first, tie-break by highest idle stock
      if (a.sellThroughPct !== b.sellThroughPct) return a.sellThroughPct - b.sellThroughPct;
      return b.latestTotalUnits - a.latestTotalUnits;
    });

  // Sort anomalies: high severity first, then most recent date
  anomalies.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return b.recordedDate.localeCompare(a.recordedDate) || b.totalUnits - a.totalUnits;
  });

  // Sort OOS watchlist: true OOS first, then highest previous stock (biggest missed sales!)
  oosWatchlist.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'oos' ? -1 : 1;
    return (b.prevUnits || 0) - (a.prevUnits || 0);
  });

  // Top moving SKUs
  const topSkus = [...skuStats.values()]
    .map((s) => ({
      ...s,
      weeklyVelocity: Math.round(s.weeklyVelocitySum * 10) / 10,
      avgUnitsPerOutlet:
        s.outletsReporting > 0 ? Math.round(s.latestTotalUnits / s.outletsReporting) : 0,
    }))
    .sort((a, b) => b.totalDepletionUnits - a.totalDepletionUnits || b.latestTotalUnits - a.latestTotalUnits);

  // Weekly / Date trend series
  const trendByDate = [...dateAgg.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      displayUnits: d.displayUnits,
      storeUnits: d.storeUnits,
      totalUnits: d.totalUnits,
      entries: d.entries,
      oosCount: d.oosCount,
      outletsCount: d.outletSet.size,
    }));

  const totalWeeklyDepletion = fastOutlets.reduce((acc, o) => acc + o.weeklyVelocity, 0);
  const avgWeeklyDepletion =
    fastOutlets.length > 0 ? Math.round((totalWeeklyDepletion / fastOutlets.length) * 10) / 10 : 0;

  const customerBreakdown = [...customerStats.values()]
    .map((c) => ({ ...c, weeklyVelocity: Math.round(c.weeklyVelocity * 10) / 10 }))
    .sort((a, b) => b.latestUnits - a.latestUnits);

  return {
    kpis: {
      outletsTracked: uniqueOutlets.size,
      skusTracked: uniqueProducts.size,
      entriesCount: entries.length,
      latestTotalUnits,
      latestDisplayUnits,
      latestStoreUnits,
      oosCount,
      lowStockCount,
      anomalyCount: anomalies.length,
      avgWeeklyDepletion,
    },
    trendByDate,
    stockHealth,
    fastOutlets,
    slowOutlets,
    anomalies,
    oosWatchlist,
    topSkus,
    customerBreakdown,
  };
}
