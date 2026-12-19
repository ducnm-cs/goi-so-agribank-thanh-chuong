// ============================================================================
// PHÂN TÍCH HIỆU SUẤT KPI & XUẤT BÁO CÁO EXCEL (.xls) / CSV (.csv)
// - Tải dữ liệu history/YYYY-MM-DD đúng theo ngày đang xem (tối ưu gói Spark)
// - Đã sửa triệt để lỗi SyntaxError xuống dòng trong xuất CSV (dùng '\uFEFF' & '\n')
// ============================================================================

import {
  getConfig,
  getLive,
  getTodayKey,
  formatDurationVN,
  formatTimeShort,
  getCounterDisplayLabel,
  getGroupByPrefix,
  showToast
} from './store.js';

import {
  fetchHistoryByDate,
  fetchRecentHistoryAllDays,
  fetchRatingsByDate,
  fetchRecentRatingsAllDays
} from './firebase-sync.js';

let loadedHistoryRows = [];
let loadedRatingRows = [];
let activeDateLabel = '';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Tổng hợp báo cáo KPI động theo danh sách Quầy, Nhóm dịch vụ và Đánh giá khách hàng
 */
export function computeStatsReport(rows, ratingRows = []) {
  const cfg = getConfig();
  const live = getLive();
  const byTeller = {};

  // Khởi tạo danh sách theo toàn bộ quầy cấu hình hiện tại
  cfg.counters.forEach((counter) => {
    byTeller[counter.id] = {
      counter: counter.id,
      counterName: counter.name,
      isVip: Boolean(counter.isVip),
      tellerName: live.tellerNames?.[counter.id] || `GDV Quầy ${counter.id}`,
      group: counter.group,
      groupLabel: getCounterDisplayLabel(counter, cfg),
      total: 0,
      normal: 0,
      priority: 0,
      waitSum: 0,
      serviceSum: 0,
      recalls: 0,
      ratingCount: 0,
      starSum: 0,
      avgStars: 0
    };
  });

  // Danh sách mã nhóm dịch vụ động (bao gồm cả nhóm phát sinh trong lịch sử cũ nếu đã xóa)
  const groupOrder = cfg.serviceGroups.map((g) => g.prefix);
  rows.forEach((r) => {
    if (r.group && !groupOrder.includes(r.group)) {
      groupOrder.push(r.group);
    }
  });

  const byDate = {};

  rows.forEach((r) => {
    const cId = Number(r.counter) || 1;
    if (!byTeller[cId]) {
      byTeller[cId] = {
        counter: cId,
        counterName: `Quầy ${cId}`,
        isVip: false,
        tellerName: r.tellerName || `GDV Quầy ${cId}`,
        group: r.group || '',
        groupLabel: r.groupName || `Nhóm ${r.group || ''}`,
        total: 0,
        normal: 0,
        priority: 0,
        waitSum: 0,
        serviceSum: 0,
        recalls: 0,
        ratingCount: 0,
        starSum: 0,
        avgStars: 0
      };
    }

    byTeller[cId].total += 1;
    if (r.isPriority) byTeller[cId].priority += 1;
    else byTeller[cId].normal += 1;
    byTeller[cId].waitSum += Number(r.waitSec) || 0;
    byTeller[cId].serviceSum += Number(r.serviceSec) || 0;
    byTeller[cId].recalls += Number(r.recallCount) || 0;
    if (r.tellerName) byTeller[cId].tellerName = r.tellerName;

    const dateKey = r.date || getTodayKey();
    if (!byDate[dateKey]) {
      const groupCounts = {};
      groupOrder.forEach((gCode) => { groupCounts[gCode] = 0; });
      byDate[dateKey] = {
        date: dateKey,
        total: 0,
        groupCounts,
        priority: 0,
        waitSum: 0,
        serviceSum: 0
      };
    }

    byDate[dateKey].total += 1;
    if (r.group) {
      byDate[dateKey].groupCounts[r.group] = (byDate[dateKey].groupCounts[r.group] || 0) + 1;
    }
    if (r.isPriority) byDate[dateKey].priority += 1;
    byDate[dateKey].waitSum += Number(r.waitSec) || 0;
    byDate[dateKey].serviceSum += Number(r.serviceSec) || 0;
  });

  // Tổng hợp đánh giá sao từ khách hàng theo từng quầy
  let totalStarSum = 0;
  ratingRows.forEach((rt) => {
    const cId = Number(rt.counter) || 1;
    const stars = Math.min(5, Math.max(1, Number(rt.stars) || 0));
    if (!stars) return;

    if (!byTeller[cId]) {
      byTeller[cId] = {
        counter: cId,
        counterName: `Quầy ${cId}`,
        isVip: false,
        tellerName: rt.tellerName || `GDV Quầy ${cId}`,
        group: rt.group || '',
        groupLabel: `Nhóm ${rt.group || ''}`,
        total: 0,
        normal: 0,
        priority: 0,
        waitSum: 0,
        serviceSum: 0,
        recalls: 0,
        ratingCount: 0,
        starSum: 0,
        avgStars: 0
      };
    }

    byTeller[cId].ratingCount += 1;
    byTeller[cId].starSum += stars;
    totalStarSum += stars;
  });

  const tellerList = Object.values(byTeller).sort((a, b) => a.counter - b.counter);
  const activeTellers = tellerList.filter((t) => t.total > 0);
  const ratedTellers = tellerList.filter((t) => t.ratingCount > 0);
  const grandTotal = rows.length;
  const totalRatings = ratingRows.length;
  const avgStarsAll = totalRatings > 0 ? totalStarSum / totalRatings : 0;
  const avgPerActive = activeTellers.length > 0 ? grandTotal / activeTellers.length : 0;

  tellerList.forEach((t) => {
    t.sharePct = grandTotal > 0 ? (t.total / grandTotal) * 100 : 0;
    t.avgWait = t.total > 0 ? t.waitSum / t.total : 0;
    t.avgService = t.total > 0 ? t.serviceSum / t.total : 0;
    t.avgStars = t.ratingCount > 0 ? t.starSum / t.ratingCount : 0;

    // Xếp loại chất lượng phục vụ dựa trực tiếp trên điểm đánh giá của khách hàng
    if (t.ratingCount > 0) {
      if (t.avgStars >= 4.5) {
        t.rating = 'Xuất sắc';
        t.badgeClass = 'badge-xs';
      } else if (t.avgStars >= 4.0) {
        t.rating = 'Tốt';
        t.badgeClass = 'badge-tot';
      } else if (t.avgStars >= 3.0) {
        t.rating = 'Đạt yêu cầu';
        t.badgeClass = 'badge-dat';
      } else {
        t.rating = 'Cần cải thiện';
        t.badgeClass = 'badge-cai';
      }
    } else if (t.total > 0) {
      t.rating = 'Chưa có đánh giá';
      t.badgeClass = '';
    } else {
      t.rating = 'Chưa phát sinh';
      t.badgeClass = '';
    }
  });

  // Nhận xét tự động
  const insights = [];
  if (grandTotal === 0 && totalRatings === 0) {
    insights.push(
      'Chưa có lượt giao dịch hoàn thành hoặc đánh giá khách hàng nào trong kỳ báo cáo đã chọn. Khi giao dịch viên bấm "Hoàn tất / Trống quầy" hoặc khách hàng quét mã QR trên phiếu để đánh giá, dữ liệu sẽ tự động ghi nhận.'
    );
  } else {
    if (totalRatings > 0) {
      insights.push(
        `Mức độ hài lòng khách hàng đạt trung bình <strong>${avgStarsAll.toFixed(1)} / 5 sao</strong> trên tổng số <strong>${totalRatings} lượt đánh giá</strong>.`
      );
      const topRated = [...ratedTellers].sort(
        (a, b) => b.avgStars - a.avgStars || b.ratingCount - a.ratingCount
      )[0];
      if (topRated) {
        insights.push(
          `Quầy được khách hàng đánh giá cao nhất: <strong>Quầy ${topRated.counter} (${escapeHtml(topRated.tellerName)})</strong> đạt <strong>${topRated.avgStars.toFixed(1)} / 5 sao</strong> (${topRated.ratingCount} lượt đánh giá).`
        );
      }
      const lowRated = ratedTellers.filter((t) => t.avgStars < 3.5);
      if (lowRated.length > 0) {
        const names = lowRated.map((t) => `Quầy ${t.counter}`).join(', ');
        insights.push(
          `Cần xem lại góp ý của khách hàng tại: <strong>${escapeHtml(names)}</strong> (điểm trung bình dưới 3.5 sao).`
        );
      }
    } else {
      insights.push(
        'Chưa có lượt đánh giá sao từ khách hàng trong kỳ báo cáo này. Khách hàng có thể quét mã QR trên phiếu số để gửi đánh giá.'
      );
    }

    if (grandTotal > 0) {
      const topTeller = [...activeTellers].sort((a, b) => b.total - a.total)[0];
      const totalPrio = rows.filter((r) => r.isPriority).length;

      const gCounts = {};
      groupOrder.forEach((gCode) => { gCounts[gCode] = 0; });
      rows.forEach((r) => {
        if (r.group) gCounts[r.group] = (gCounts[r.group] || 0) + 1;
      });
      const topGroupEntry = Object.entries(gCounts).sort((a, b) => b[1] - a[1])[0];

      insights.push(
        `Tổng cộng có <strong>${grandTotal} lượt giao dịch</strong> hoàn thành (trong đó <strong>${totalPrio} lượt ưu tiên</strong>, chiếm ${((totalPrio / grandTotal) * 100).toFixed(1)}%).`
      );
      if (topTeller) {
        insights.push(
          `Quầy phục vụ nhiều lượt nhất: <strong>Quầy ${topTeller.counter} (${escapeHtml(topTeller.tellerName)})</strong> với <strong>${topTeller.total} lượt</strong> (${topTeller.sharePct.toFixed(1)}% toàn sảnh).`
        );
      }
      if (topGroupEntry && topGroupEntry[1] > 0) {
        const grpObj = getGroupByPrefix(topGroupEntry[0], cfg);
        const grpTitle = grpObj ? grpObj.name : `Nhóm ${topGroupEntry[0]}`;
        insights.push(
          `Nghiệp vụ tập trung lưu lượng lớn nhất: <strong>${escapeHtml(grpTitle)}</strong> (${topGroupEntry[1]} lượt, chiếm ${((topGroupEntry[1] / grandTotal) * 100).toFixed(1)}%).`
        );
      }
    }
  }

  const groupHeaders = groupOrder.map((code) => {
    const grp = getGroupByPrefix(code, cfg);
    return {
      code,
      label: grp ? `${grp.name} (${code})` : `Nhóm ${code}`
    };
  });

  const dateList = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  const sortedRatings = [...ratingRows].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return {
    tellerList,
    dateList,
    groupHeaders,
    grandTotal,
    totalRatings,
    avgStarsAll,
    avgPerActive,
    insights,
    sortedRatings
  };
}

/**
 * Render giao diện Dashboard KPI vào trong Modal Thống kê
 */
function renderStatsPreview() {
  const container = document.getElementById('stats-preview-content');
  if (!container) return;

  const rows = loadedHistoryRows;
  const ratingRows = loadedRatingRows;
  const {
    tellerList,
    dateList,
    groupHeaders,
    grandTotal,
    totalRatings,
    avgStarsAll,
    insights,
    sortedRatings
  } = computeStatsReport(rows, ratingRows);

  const totalPrio = rows.filter((r) => r.isPriority).length;
  const avgWaitAll = grandTotal > 0
    ? rows.reduce((s, r) => s + (Number(r.waitSec) || 0), 0) / grandTotal
    : 0;
  const avgSrvAll = grandTotal > 0
    ? rows.reduce((s, r) => s + (Number(r.serviceSec) || 0), 0) / grandTotal
    : 0;
  const maxTellerTotal = Math.max(1, ...tellerList.map((t) => t.total));

  let html = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Tổng lượt giao dịch</div>
        <div class="kpi-value">${grandTotal}</div>
        <div class="kpi-sub">Đã hoàn thành</div>
      </div>
      <div class="kpi-card star">
        <div class="kpi-label">Hài lòng khách hàng</div>
        <div class="kpi-value">${totalRatings ? `${avgStarsAll.toFixed(1)} / 5` : '--'}</div>
        <div class="kpi-sub">${totalRatings} lượt đánh giá sao</div>
      </div>
      <div class="kpi-card gold">
        <div class="kpi-label">Khách ưu tiên</div>
        <div class="kpi-value">${totalPrio}</div>
        <div class="kpi-sub">${grandTotal ? ((totalPrio / grandTotal) * 100).toFixed(1) : '0.0'}% tổng lượt</div>
      </div>
      <div class="kpi-card teal">
        <div class="kpi-label">TB Thời gian chờ</div>
        <div class="kpi-value" style="font-size:19px;">${grandTotal ? formatDurationVN(avgWaitAll) : '--'}</div>
        <div class="kpi-sub">Từ lúc lấy số đến gọi</div>
      </div>
      <div class="kpi-card blue">
        <div class="kpi-label">TB Thời gian phục vụ</div>
        <div class="kpi-value" style="font-size:19px;">${grandTotal ? formatDurationVN(avgSrvAll) : '--'}</div>
        <div class="kpi-sub">Mỗi lượt giao dịch</div>
      </div>
    </div>

    <div class="chart-section">
      <h4>Biểu đồ so sánh năng suất theo từng Giao dịch viên (${tellerList.length} quầy)</h4>
      ${tellerList
        .map(
          (t) => `
        <div class="bar-row">
          <div class="bar-label" title="${escapeHtml(t.tellerName)}">Q${t.counter} • ${escapeHtml(t.tellerName)}</div>
          <div class="bar-track">
            <div class="bar-fill ${t.isVip ? 'gold' : ''}" style="width:${grandTotal && t.total > 0 ? Math.max(3, (t.total / maxTellerTotal) * 100) : 0}%"></div>
          </div>
          <div class="bar-val">${t.total} lượt</div>
        </div>`
        )
        .join('')}
    </div>

    <div class="eval-box">
      <h4>Phân tích &amp; Tổng hợp chất lượng phục vụ</h4>
      <ul>
        ${insights.map((txt) => `<li>${txt}</li>`).join('')}
      </ul>
    </div>

    <h4 class="stats-section-title">1. Thống kê &amp; Đánh giá chất lượng theo từng Giao dịch viên</h4>
    <div class="stats-table-wrap">
      <table class="stats-table">
        <thead>
          <tr>
            <th>Quầy</th><th>Họ tên GDV</th><th>Nhóm nghiệp vụ</th>
            <th>Tổng lượt</th><th>Thường</th><th>Ưu tiên</th>
            <th>TB Chờ</th><th>TB Phục vụ</th>
            <th>Lượt đánh giá</th><th>Điểm TB</th><th>Xếp loại (KH)</th>
          </tr>
        </thead>
        <tbody>
          ${tellerList
            .map(
              (t) => `
            <tr>
              <td><strong>Quầy ${t.counter}</strong></td>
              <td style="text-align:left;">${escapeHtml(t.tellerName)}</td>
              <td>${escapeHtml(t.groupLabel)}</td>
              <td><strong>${t.total}</strong></td>
              <td>${t.normal}</td>
              <td>${t.priority}</td>
              <td>${t.total ? formatDurationVN(t.avgWait) : '--'}</td>
              <td>${t.total ? formatDurationVN(t.avgService) : '--'}</td>
              <td><strong>${t.ratingCount}</strong></td>
              <td>${t.ratingCount > 0 ? `<span class="star-score-badge">${t.avgStars.toFixed(1)} / 5</span>` : '--'}</td>
              <td>${t.badgeClass ? `<span class="badge-rate ${t.badgeClass}">${t.rating}</span>` : t.rating}</td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  let nextSecNo = 2;
  if (dateList.length > 0) {
    html += `
      <h4 class="stats-section-title">${nextSecNo}. Tổng hợp theo ngày</h4>
      <div class="stats-table-wrap">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Tổng lượt</th>
              ${groupHeaders.map((gh) => `<th>${escapeHtml(gh.label)}</th>`).join('')}
              <th>Ưu tiên</th>
              <th>TB Chờ</th>
              <th>TB Phục vụ</th>
            </tr>
          </thead>
          <tbody>
            ${dateList
              .map(
                (d) => `
              <tr>
                <td><strong>${escapeHtml(d.date)}</strong></td>
                <td><strong>${d.total}</strong></td>
                ${groupHeaders.map((gh) => `<td>${d.groupCounts[gh.code] || 0}</td>`).join('')}
                <td>${d.priority}</td>
                <td>${formatDurationVN(d.waitSum / d.total)}</td>
                <td>${formatDurationVN(d.serviceSum / d.total)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
    nextSecNo += 1;
  }

  html += `
    <h4 class="stats-section-title">${nextSecNo}. Chi tiết Đánh giá &amp; Nhận xét của Khách hàng (${sortedRatings.length} lượt)</h4>
    ${
      sortedRatings.length === 0
        ? '<p class="stats-empty-note">Chưa có lượt đánh giá nào từ khách hàng trong kỳ báo cáo này.</p>'
        : `
      <div class="stats-table-wrap">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Giờ</th>
              <th>Số phiếu</th>
              <th>Quầy</th>
              <th>Giao dịch viên</th>
              <th>Số sao</th>
              <th>Nhận xét của khách hàng</th>
            </tr>
          </thead>
          <tbody>
            ${sortedRatings
              .map(
                (rt) => `
              <tr>
                <td>${escapeHtml(rt.date || '')}</td>
                <td>${rt.createdAt ? formatTimeShort(rt.createdAt) : '--'}</td>
                <td><strong>${escapeHtml(rt.ticket || '--')}</strong></td>
                <td><strong>Quầy ${Number(rt.counter) || 1}</strong></td>
                <td style="text-align:left;">${escapeHtml(rt.tellerName || '')}</td>
                <td><span class="star-score-badge">${Number(rt.stars) || 0} / 5</span></td>
                <td class="rating-comment-cell">${escapeHtml(rt.comment || '—')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    }
  `;

  container.innerHTML = html;
}

async function loadAndRenderForDate(dateValue) {
  const container = document.getElementById('stats-preview-content');
  if (container) {
    container.innerHTML = '<p style="text-align:center; padding:24px; color:#64748b;">Đang tải dữ liệu thống kê...</p>';
  }

  if (dateValue) {
    activeDateLabel = dateValue;
    const [hist, ratings] = await Promise.all([
      fetchHistoryByDate(dateValue),
      fetchRatingsByDate(dateValue)
    ]);
    loadedHistoryRows = hist;
    loadedRatingRows = ratings;
  } else {
    activeDateLabel = '30NgayGanNhat';
    const [hist, ratings] = await Promise.all([
      fetchRecentHistoryAllDays(30),
      fetchRecentRatingsAllDays(30)
    ]);
    loadedHistoryRows = hist;
    loadedRatingRows = ratings;
  }

  renderStatsPreview();
}

export async function openStatsModal() {
  const modal = document.getElementById('stats-modal');
  const dateInput = document.getElementById('stats-date-filter');
  if (!modal) return;

  if (dateInput && !dateInput.value) {
    dateInput.value = getTodayKey();
  }
  modal.classList.add('open');
  await loadAndRenderForDate(dateInput ? dateInput.value : getTodayKey());
}

export function closeStatsModal() {
  document.getElementById('stats-modal')?.classList.remove('open');
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Xuất báo cáo định dạng Microsoft Excel (.xls) kèm BOM UTF-8 chuẩn Tiếng Việt
 */
export function exportStatsExcel() {
  const cfg = getConfig();
  const rows = loadedHistoryRows;
  const ratingRows = loadedRatingRows;
  const {
    tellerList,
    dateList,
    groupHeaders,
    grandTotal,
    totalRatings,
    avgStarsAll,
    insights,
    sortedRatings
  } = computeStatsReport(rows, ratingRows);
  const dateLabel = activeDateLabel || getTodayKey();
  const totalCols = Math.max(12, groupHeaders.length + 5);

  const doc = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8">
    <style>
      table { border-collapse: collapse; font-family: Arial, sans-serif; font-size: 11pt; }
      th { background-color: ${cfg.theme.agriRed || '#ae1c3f'}; color: #ffffff; font-weight: bold; border: 1px solid #888; padding: 6px; }
      td { border: 1px solid #ccc; padding: 5px; }
      .num { text-align: center; }
      .title { font-size: 15pt; font-weight: bold; color: ${cfg.theme.agriRed || '#ae1c3f'}; border: none; }
      .sub { font-size: 11pt; font-style: italic; border: none; }
      .sec { font-size: 12pt; font-weight: bold; color: ${cfg.theme.agriDark || '#7d112b'}; border: none; padding-top: 12px; }
    </style></head><body>
    <table>
      <tr><td colspan="${totalCols}" class="title">${escapeHtml((cfg.branding.bankName + ' ' + cfg.branding.branchName).toUpperCase())}</td></tr>
      <tr><td colspan="${totalCols}" class="title">BÁO CÁO THỐNG KÊ GIAO DỊCH &amp; ĐÁNH GIÁ CHẤT LƯỢNG PHỤC VỤ</td></tr>
      <tr><td colspan="${totalCols}" class="sub">Kỳ báo cáo: ${escapeHtml(dateLabel)} | Xuất lúc: ${new Date().toLocaleString('vi-VN')} | Tổng số lượt: ${grandTotal} | Đánh giá KH: ${totalRatings > 0 ? `${avgStarsAll.toFixed(1)}/5 sao (${totalRatings} lượt)` : 'Chưa có'}</td></tr>
      <tr><td colspan="${totalCols}" class="sec">I. PHÂN TÍCH &amp; TỔNG HỢP CHẤT LƯỢNG PHỤC VỤ</td></tr>
      ${insights.map((t) => `<tr><td colspan="${totalCols}">${escapeHtml(t.replace(/<[^>]+>/g, ''))}</td></tr>`).join('')}

      <tr><td colspan="${totalCols}" class="sec">II. THỐNG KÊ &amp; XẾP LOẠI THEO GIAO DỊCH VIÊN</td></tr>
      <tr>
        <th>Quầy</th><th>Họ tên Giao dịch viên</th><th>Nhóm nghiệp vụ</th>
        <th>Tổng lượt</th><th>Khách thường</th><th>Khách ưu tiên</th>
        <th>Tỷ trọng (%)</th><th>TB Chờ (giây)</th><th>TB Phục vụ (giây)</th>
        <th>Lượt đánh giá</th><th>Điểm TB (1-5 sao)</th><th>Xếp loại (theo KH)</th>
      </tr>
      ${tellerList
        .map(
          (t) => `
        <tr>
          <td class="num">Quầy ${t.counter}</td>
          <td>${escapeHtml(t.tellerName)}</td>
          <td>${escapeHtml(t.groupLabel)}</td>
          <td class="num">${t.total}</td>
          <td class="num">${t.normal}</td>
          <td class="num">${t.priority}</td>
          <td class="num">${t.sharePct.toFixed(1)}%</td>
          <td class="num">${Math.round(t.avgWait)}</td>
          <td class="num">${Math.round(t.avgService)}</td>
          <td class="num">${t.ratingCount}</td>
          <td class="num">${t.ratingCount > 0 ? t.avgStars.toFixed(1) : '--'}</td>
          <td class="num">${t.rating}</td>
        </tr>`
        )
        .join('')}

      <tr><td colspan="${totalCols}" class="sec">III. TỔNG HỢP THEO NGÀY</td></tr>
      <tr>
        <th>Ngày</th>
        <th>Tổng lượt</th>
        ${groupHeaders.map((gh) => `<th>${escapeHtml(gh.label)}</th>`).join('')}
        <th>Ưu tiên</th>
        <th>TB Chờ (giây)</th>
        <th>TB Phục vụ (giây)</th>
      </tr>
      ${dateList
        .map(
          (d) => `
        <tr>
          <td class="num">${escapeHtml(d.date)}</td>
          <td class="num">${d.total}</td>
          ${groupHeaders.map((gh) => `<td class="num">${d.groupCounts[gh.code] || 0}</td>`).join('')}
          <td class="num">${d.priority}</td>
          <td class="num">${Math.round(d.waitSum / d.total)}</td>
          <td class="num">${Math.round(d.serviceSum / d.total)}</td>
        </tr>`
        )
        .join('')}

      <tr><td colspan="${totalCols}" class="sec">IV. CHI TIẾT TỪNG LƯỢT GIAO DỊCH</td></tr>
      <tr>
        <th>Ngày</th><th>Số phiếu</th><th>Loại khách</th><th>Nghiệp vụ</th>
        <th>Quầy</th><th>Giao dịch viên</th><th>Giờ lấy số</th><th>Giờ gọi số</th>
        <th>Giờ hoàn tất</th><th>Chờ (giây) / Phục vụ (giây)</th>
      </tr>
      ${rows
        .map(
          (r) => `
        <tr>
          <td class="num">${escapeHtml(r.date)}</td>
          <td class="num">${escapeHtml(r.ticket)}</td>
          <td class="num">${r.isPriority ? 'Ưu tiên' : 'Thường'}</td>
          <td>${escapeHtml(r.groupName)}</td>
          <td class="num">Quầy ${r.counter}</td>
          <td>${escapeHtml(r.tellerName)}</td>
          <td class="num">${formatTimeShort(r.issuedAt)}</td>
          <td class="num">${formatTimeShort(r.calledAt)}</td>
          <td class="num">${formatTimeShort(r.finishedAt)}</td>
          <td class="num">${r.waitSec}s / ${r.serviceSec}s</td>
        </tr>`
        )
        .join('')}

      <tr><td colspan="${totalCols}" class="sec">V. CHI TIẾT ĐÁNH GIÁ &amp; NHẬN XÉT CỦA KHÁCH HÀNG</td></tr>
      <tr>
        <th>Ngày</th><th>Giờ</th><th>Số phiếu</th><th>Quầy</th>
        <th>Giao dịch viên</th><th>Số sao (1-5)</th><th colspan="6">Nhận xét của khách hàng</th>
      </tr>
      ${sortedRatings
        .map(
          (rt) => `
        <tr>
          <td class="num">${escapeHtml(rt.date || '')}</td>
          <td class="num">${rt.createdAt ? formatTimeShort(rt.createdAt) : '--'}</td>
          <td class="num">${escapeHtml(rt.ticket || '--')}</td>
          <td class="num">Quầy ${Number(rt.counter) || 1}</td>
          <td>${escapeHtml(rt.tellerName || '')}</td>
          <td class="num">${Number(rt.stars) || 0}</td>
          <td colspan="6">${escapeHtml(rt.comment || '')}</td>
        </tr>`
        )
        .join('')}
    </table></body></html>`;

  const blob = new Blob(['\uFEFF' + doc], {
    type: 'application/vnd.ms-excel;charset=utf-8'
  });
  triggerBlobDownload(blob, `ThongKe_Agribank_${dateLabel}.xls`);
  showToast('Đã xuất báo cáo Excel thành công.', 'success');
}

/**
 * Xuất báo cáo định dạng CSV chuẩn UTF-8 BOM ('\uFEFF') và ký tự thoát '\n'
 */
export function exportStatsCSV() {
  const cfg = getConfig();
  const rows = loadedHistoryRows;
  const ratingRows = loadedRatingRows;
  const { tellerList, sortedRatings } = computeStatsReport(rows, ratingRows);
  const dateLabel = activeDateLabel || getTodayKey();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

  const lines = [];
  lines.push(
    [
      `BÁO CÁO CHẤT LƯỢNG PHỤC VỤ THEO GIAO DỊCH VIÊN - ${cfg.branding.bankName} ${cfg.branding.branchName}`,
      dateLabel
    ]
      .map(esc)
      .join(',')
  );
  lines.push(
    [
      'Quầy',
      'Họ tên GDV',
      'Nhóm nghiệp vụ',
      'Tổng lượt',
      'Khách thường',
      'Khách ưu tiên',
      'Tỷ trọng (%)',
      'TB Chờ (giây)',
      'TB Phục vụ (giây)',
      'Lượt đánh giá',
      'Điểm TB (sao)',
      'Xếp loại (KH)'
    ]
      .map(esc)
      .join(',')
  );

  tellerList.forEach((t) => {
    lines.push(
      [
        `Quầy ${t.counter}`,
        t.tellerName,
        t.groupLabel,
        t.total,
        t.normal,
        t.priority,
        t.sharePct.toFixed(1),
        Math.round(t.avgWait),
        Math.round(t.avgService),
        t.ratingCount,
        t.ratingCount > 0 ? t.avgStars.toFixed(1) : '',
        t.rating
      ]
        .map(esc)
        .join(',')
    );
  });

  lines.push('');
  lines.push(['CHI TIẾT TỪNG LƯỢT GIAO DỊCH'].map(esc).join(','));
  lines.push(
    [
      'Ngày',
      'Số phiếu',
      'Loại khách',
      'Nhóm',
      'Nghiệp vụ',
      'Quầy',
      'GDV',
      'Giờ lấy',
      'Giờ gọi',
      'Giờ xong',
      'Chờ (giây)',
      'Phục vụ (giây)',
      'Số lần gọi lại'
    ]
      .map(esc)
      .join(',')
  );

  rows.forEach((r) => {
    lines.push(
      [
        r.date,
        r.ticket,
        r.isPriority ? 'Ưu tiên' : 'Thường',
        r.group,
        r.groupName,
        `Quầy ${r.counter}`,
        r.tellerName,
        formatTimeShort(r.issuedAt),
        formatTimeShort(r.calledAt),
        formatTimeShort(r.finishedAt),
        r.waitSec,
        r.serviceSec,
        r.recallCount || 0
      ]
        .map(esc)
        .join(',')
    );
  });

  lines.push('');
  lines.push(['CHI TIẾT ĐÁNH GIÁ & NHẬN XÉT CỦA KHÁCH HÀNG'].map(esc).join(','));
  lines.push(
    [
      'Ngày',
      'Giờ',
      'Số phiếu',
      'Quầy',
      'GDV',
      'Số sao (1-5)',
      'Nhận xét'
    ]
      .map(esc)
      .join(',')
  );

  sortedRatings.forEach((rt) => {
    lines.push(
      [
        rt.date || '',
        rt.createdAt ? formatTimeShort(rt.createdAt) : '',
        rt.ticket || '',
        `Quầy ${Number(rt.counter) || 1}`,
        rt.tellerName || '',
        Number(rt.stars) || 0,
        rt.comment || ''
      ]
        .map(esc)
        .join(',')
    );
  });

  // Dùng '\uFEFF' và ký tự thoát '\n' chuẩn (khắc phục lỗi xuống dòng thật của file gốc)
  const blob = new Blob(['\uFEFF' + lines.join('\n')], {
    type: 'text/csv;charset=utf-8;'
  });
  triggerBlobDownload(blob, `ThongKe_Agribank_${dateLabel}.csv`);
  showToast('Đã xuất báo cáo CSV thành công.', 'success');
}

export function initAnalyticsModal() {
  const modal = document.getElementById('stats-modal');
  const closeBtn = document.getElementById('stats-modal-close');
  const dateInput = document.getElementById('stats-date-filter');
  const searchBtn = document.getElementById('stats-search-btn');
  const allDatesBtn = document.getElementById('stats-all-dates-btn');
  const excelBtn = document.getElementById('btn-export-excel');
  const csvBtn = document.getElementById('btn-export-csv');

  closeBtn?.addEventListener('click', closeStatsModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeStatsModal();
  });

  const handleSearchByDate = () => {
    const selectedDate = (dateInput?.value || '').trim();
    if (!selectedDate) {
      showToast('Vui lòng chọn ngày báo cáo cần tìm kiếm.', 'warn');
      dateInput?.focus();
      return;
    }
    loadAndRenderForDate(selectedDate);
  };

  searchBtn?.addEventListener('click', handleSearchByDate);
  dateInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSearchByDate();
    }
  });

  allDatesBtn?.addEventListener('click', () => {
    if (dateInput) dateInput.value = '';
    loadAndRenderForDate('');
  });

  excelBtn?.addEventListener('click', exportStatsExcel);
  csvBtn?.addEventListener('click', exportStatsCSV);
}
