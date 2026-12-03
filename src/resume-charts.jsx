import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';

function formatDeltaPct(curr, prev) {
  const c = Number(curr || 0);
  const p = Number(prev || 0);
  if (p === 0) {
    if (c === 0) return { text: '0.0%', tone: '#64748b' };
    return { text: 'Baru', tone: '#15803d' };
  }
  const pct = ((c - p) / p) * 100;
  const sign = pct > 0 ? '+' : '';
  const tone = pct > 0 ? '#15803d' : pct < 0 ? '#dc2626' : '#64748b';
  return { text: `${sign}${pct.toFixed(1)}%`, tone };
}

function CustomTooltip({ active, payload, label, showWos, hasCompare }) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload || {};

  const outDelta = hasCompare && row.hasPrev ? formatDeltaPct(row.output, row.prevOutput) : null;
  const attRateDiff = hasCompare && row.hasPrev ? Number(row.attRate || 0) - Number(row.prevAttRate || 0) : null;

  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: 10,
        padding: '10px 12px',
        boxShadow: '0 10px 24px -8px rgba(15, 23, 42, 0.18)',
        fontSize: 12,
        color: '#0f172a',
        minWidth: hasCompare ? 245 : 195
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 6, paddingBottom: 5, borderBottom: '1px solid #f1f5f9', color: '#0f172a' }}>
        <div>{row.label || label}</div>
        {hasCompare && row.prevLabel && (
          <div style={{ fontSize: 10.5, fontWeight: 500, color: '#64748b', marginTop: 1 }}>
            Pembanding: {row.prevLabel}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontVariantNumeric: 'tabular-nums' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
          <span style={{ color: '#475569' }}>Total Hadir</span>
          <strong style={{ color: '#059669' }}>
            {Number(row.hadir || 0).toLocaleString('id-ID')} MP
            {hasCompare && row.hasPrev && (
              <span style={{ color: '#64748b', fontWeight: 500 }}> (vs {Number(row.prevHadir || 0).toLocaleString('id-ID')})</span>
            )}
          </strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
          <span style={{ color: '#475569' }}>Tidak Hadir</span>
          <strong style={{ color: Number(row.absent || 0) > 0 ? '#dc2626' : '#64748b' }}>
            {Number(row.absent || 0).toLocaleString('id-ID')} MP
          </strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
          <span style={{ color: '#475569' }}>Kehadiran %</span>
          <strong style={{ color: '#0f172a' }}>
            {Number(row.attRate || 0).toFixed(1)}%
            {attRateDiff !== null && (
              <span style={{ color: attRateDiff > 0 ? '#15803d' : attRateDiff < 0 ? '#dc2626' : '#64748b', marginLeft: 5 }}>
                ({attRateDiff > 0 ? '+' : ''}{attRateDiff.toFixed(1)} pp)
              </span>
            )}
          </strong>
        </div>
        <div style={{ borderTop: '1px solid #f1f5f9', margin: '3px 0' }} />
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
          <span style={{ color: '#475569' }}>Output Periode Ini</span>
          <strong style={{ color: '#2563eb' }}>{Number(row.output || 0).toLocaleString('id-ID')} pcs</strong>
        </div>
        {hasCompare && row.hasPrev && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
            <span style={{ color: '#64748b' }}>Output Pembanding</span>
            <strong style={{ color: '#475569' }}>
              {Number(row.prevOutput || 0).toLocaleString('id-ID')} pcs
              {outDelta && <span style={{ color: outDelta.tone, marginLeft: 5 }}>({outDelta.text})</span>}
            </strong>
          </div>
        )}
        {showWos && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
            <span style={{ color: '#475569' }}>Total WOS</span>
            <strong style={{ color: '#4f46e5' }}>{Number(row.wos || 0).toLocaleString('id-ID')}</strong>
          </div>
        )}
        {Number(row.downtime || 0) > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 14 }}>
            <span style={{ color: '#475569' }}>Downtime</span>
            <strong style={{ color: '#b45309' }}>{Number(row.downtime || 0).toLocaleString('id-ID')} mnt</strong>
          </div>
        )}
      </div>
    </div>
  );
}

function ResumeTrendChart({ report }) {
  const [chartMode, setChartMode] = useState('count'); // 'count' (Hadir vs Output) | 'rate' (Kehadiran % vs Output)

  const comp = report?.comparison || null;
  const hasCompare = Boolean(comp);
  const isStreaming = Boolean(report?._streaming);
  const animateSeries = !isStreaming;

  const rawTrend = Array.isArray(report?.dailyTrend) ? report.dailyTrend : [];
  const compTrend = hasCompare && Array.isArray(comp.dailyTrend) ? comp.dailyTrend : [];

  const data = rawTrend.map((d, idx) => {
    const h = Number(d.hadir || 0);
    const a = Number(d.absent || 0);
    const denom = h + a;

    const prev = compTrend[idx] || null;
    const prevH = prev ? Number(prev.hadir || 0) : 0;
    const prevA = prev ? Number(prev.absent || 0) : 0;
    const prevDenom = prevH + prevA;

    return {
      ...d,
      hadir: h,
      absent: a,
      output: Number(d.output || 0),
      wos: Number(d.wos || 0),
      downtime: Number(d.downtime || 0),
      attRate: denom > 0 ? Math.round((h / denom) * 1000) / 10 : 0,
      hasPrev: Boolean(prev),
      prevLabel: prev ? prev.label : '',
      prevOutput: prev ? Number(prev.output || 0) : null,
      prevHadir: prev ? prevH : null,
      prevAbsent: prev ? prevA : null,
      prevAttRate: prev ? (prevDenom > 0 ? Math.round((prevH / prevDenom) * 1000) / 10 : 0) : null
    };
  });

  const hasAnyData = data.some(
    (d) =>
      d.hadir > 0 ||
      d.absent > 0 ||
      d.output > 0 ||
      d.wos > 0 ||
      (d.hasPrev && (Number(d.prevOutput || 0) > 0 || Number(d.prevHadir || 0) > 0))
  );
  const showWos = data.some((d) => d.wos > 0);
  const isSingleDay = data.length <= 1;

  // For single-day view, comparing per-line/section breakdown on X-axis gives much richer visual analytics
  const compByLine = (hasCompare && comp.byLine) ? comp.byLine : {};
  const groupData = isSingleDay && Array.isArray(report?.lineSummary) && report.lineSummary.length > 0
    ? report.lineSummary.map((g) => {
        const prevG = hasCompare ? compByLine[g.name] || null : null;
        return {
          shortLabel: g.name,
          label: g.name,
          hadir: Number(g.hadir || 0),
          absent: Number(g.absent || 0),
          attRate: Number(g.attRate || 0),
          output: Number(g.output || 0),
          wos: g.outputOnly ? 0 : Number(g.wos || 0),
          downtime: g.outputOnly ? 0 : Number(g.downtime || 0),
          hasPrev: Boolean(prevG),
          prevLabel: comp ? comp.periodLabel : '',
          prevOutput: prevG ? Number(prevG.output || 0) : null,
          prevHadir: prevG ? Number(prevG.hadir || 0) : null,
          prevAbsent: prevG ? Number(prevG.absent || 0) : null,
          prevAttRate: prevG ? Number(prevG.attRate || 0) : null
        };
      })
    : data;

  const chartData = groupData;
  const xSubtitle = hasCompare
    ? `${isSingleDay ? 'Perbandingan Line/Unit' : `Tren ${data.length} hari`}: ${report?.meta?.periodLabel || ''} vs ${comp.periodLabel}`
    : (isSingleDay
        ? (report?.meta?.isSingleLine ? 'Perbandingan per Section / Unit pada tanggal terpilih' : 'Perbandingan antar Line pada tanggal terpilih')
        : `Tren harian (${data.length} hari) — ${report?.meta?.periodLabel || ''}`);

  return (
    <div style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 16px',
          borderBottom: '1px solid #e2e8f0'
        }}
      >
        <div>
          <h3 className="dist-card-title" style={{ margin: 0 }}>
            Grafik Tren Kehadiran vs Performa Achievements
          </h3>
          <p className="dist-card-sub" style={{ margin: '2px 0 0' }}>
            {xSubtitle}
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Mode Grafik Tren">
          <button
            type="button"
            className={`seg-btn ${chartMode === 'count' ? 'active' : ''}`}
            onClick={() => setChartMode('count')}
          >
            Total Hadir vs Output
          </button>
          <button
            type="button"
            className={`seg-btn ${chartMode === 'rate' ? 'active' : ''}`}
            onClick={() => setChartMode('rate')}
          >
            Kehadiran % vs Output
          </button>
        </div>
      </div>

      <div style={{ padding: '14px 16px 12px', height: 290, width: '100%' }}>
        {!hasAnyData ? (
          <div
            style={{
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#64748b',
              fontSize: 13,
              textAlign: 'center',
              gap: 4
            }}
          >
            <strong style={{ color: '#334155' }}>Belum ada data tren pada periode ini</strong>
            <span>Pilih tanggal, rentang minggu, atau bulan yang sudah memiliki catatan absensi atau achievement.</span>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="resumeAttArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="shortLabel"
                tick={{ fontSize: 11, fill: '#475569' }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis
                yAxisId="left"
                orientation="left"
                tick={{ fontSize: 11, fill: '#2563eb' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : String(v))}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={chartMode === 'rate' ? [0, 100] : ['auto', 'auto']}
                tick={{ fontSize: 11, fill: '#059669' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => (chartMode === 'rate' ? `${v}%` : String(v))}
              />
              <Tooltip content={<CustomTooltip showWos={showWos} hasCompare={hasCompare} />} />
              <Legend
                wrapperStyle={{ fontSize: 11.5, paddingTop: 6 }}
                iconType="circle"
                iconSize={8}
              />
              <Bar
                yAxisId="left"
                dataKey="output"
                name={hasCompare ? 'Output Periode Ini (Pcs)' : 'Output Produksi (Pcs)'}
                fill="#2563eb"
                fillOpacity={0.88}
                radius={[4, 4, 0, 0]}
                maxBarSize={hasCompare ? 26 : 36}
                isAnimationActive={animateSeries}
              />
              {hasCompare && (
                <Bar
                  yAxisId="left"
                  dataKey="prevOutput"
                  name="Output Pembanding (Pcs)"
                  fill="#94a3b8"
                  fillOpacity={0.6}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                  isAnimationActive={animateSeries}
                />
              )}
              {showWos && !hasCompare && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="wos"
                  name="WOS"
                  stroke="#6366f1"
                  strokeWidth={1.8}
                  strokeDasharray="4 3"
                  dot={{ r: 2.5, fill: '#6366f1' }}
                  isAnimationActive={animateSeries}
                />
              )}
              {chartMode === 'count' ? (
                <>
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="hadir"
                    name={hasCompare ? 'Hadir Periode Ini (MP)' : 'Total Hadir (MP)'}
                    stroke="#059669"
                    strokeWidth={2.4}
                    fill="url(#resumeAttArea)"
                    dot={{ r: 3, fill: '#059669', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={animateSeries}
                  />
                  {hasCompare ? (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="prevHadir"
                      name="Hadir Pembanding (MP)"
                      stroke="#64748b"
                      strokeWidth={1.8}
                      strokeDasharray="5 4"
                      dot={{ r: 2.5, fill: '#64748b' }}
                      isAnimationActive={animateSeries}
                    />
                  ) : (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="absent"
                      name="Tidak Hadir (MP)"
                      stroke="#dc2626"
                      strokeWidth={1.8}
                      dot={{ r: 2.5, fill: '#dc2626' }}
                      isAnimationActive={animateSeries}
                    />
                  )}
                </>
              ) : (
                <>
                  <Area
                    yAxisId="right"
                    type="monotone"
                    dataKey="attRate"
                    name={hasCompare ? 'Kehadiran Periode Ini (%)' : 'Tingkat Kehadiran (%)'}
                    stroke="#059669"
                    strokeWidth={2.4}
                    fill="url(#resumeAttArea)"
                    dot={{ r: 3, fill: '#059669', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={animateSeries}
                  />
                  {hasCompare && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="prevAttRate"
                      name="Kehadiran Pembanding (%)"
                      stroke="#64748b"
                      strokeWidth={1.8}
                      strokeDasharray="5 4"
                      dot={{ r: 2.5, fill: '#64748b' }}
                      isAnimationActive={animateSeries}
                    />
                  )}
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

const rootsMap = new WeakMap();

function renderTrendChart(containerEl, report) {
  if (!containerEl) return;
  let root = rootsMap.get(containerEl);
  if (!root) {
    root = createRoot(containerEl);
    rootsMap.set(containerEl, root);
  }
  root.render(<ResumeTrendChart report={report} />);
}

function unmountTrendChart(containerEl) {
  if (!containerEl) return;
  const root = rootsMap.get(containerEl);
  if (root) {
    root.unmount();
    rootsMap.delete(containerEl);
  }
}

window.ResumeRecharts = {
  renderTrendChart,
  unmountTrendChart
};
