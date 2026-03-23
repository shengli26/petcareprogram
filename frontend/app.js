const state = { cats: [], selectedCatId: "", chart: null };

function qs(s) { return document.querySelector(s); }

function fmtDate(dateStr) {
  if (!dateStr) return "-";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ageFromBirthDate(birthDate) {
  if (!birthDate) return "未知";
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return "未知";
  const y = ((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 365.25)).toFixed(1);
  return `${y} 岁`;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "请求失败");
  return data;
}

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((el) => el.classList.remove("active"));
  qs(`#${tab}`).classList.add("active");
  qs(`.nav-btn[data-tab="${tab}"]`).classList.add("active");
}

function renderCats() {
  const wrap = qs("#catCards");
  if (!state.cats.length) {
    wrap.innerHTML = `<div class="card">暂无猫咪档案，请先添加。</div>`;
    return;
  }
  wrap.innerHTML = state.cats.map((cat) => `
    <article class="card cat-card ${state.selectedCatId === cat.id ? "selected" : ""}" data-cat-id="${cat.id}">
      <div class="cat-title">${cat.name}</div>
      <div class="meta">${cat.breed || "未知品种"} / ${ageFromBirthDate(cat.birthDate)}</div>
      <div class="meta">${cat.neutered ? "已绝育" : "未绝育"}</div>
    </article>
  `).join("");

  document.querySelectorAll(".cat-card").forEach((card) => {
    card.addEventListener("click", () => {
      state.selectedCatId = card.dataset.catId;
      renderCats();
      renderSelectedCatInfo();
    });
  });
}

function renderSelectedCatInfo() {
  const cat = state.cats.find((c) => c.id === state.selectedCatId);
  qs("#selectedCatHint").textContent = cat ? `当前：${cat.name}` : "未选择猫咪";
  qs("#selectedCatInfo").innerHTML = cat ? `
    <h3>${cat.name}</h3>
    <p>品种：${cat.breed || "-"}</p>
    <p>年龄：${ageFromBirthDate(cat.birthDate)}</p>
    <p>绝育：${cat.neutered ? "是" : "否"}</p>
    <p>既往史：${cat.medicalHistory || "-"}</p>
  ` : "请先在档案页选择一只猫咪";
}

async function loadCats() {
  state.cats = await api("/api/cats");
  if (!state.selectedCatId && state.cats[0]) state.selectedCatId = state.cats[0].id;
  if (state.selectedCatId && !state.cats.some((c) => c.id === state.selectedCatId)) {
    state.selectedCatId = state.cats[0] ? state.cats[0].id : "";
  }
  renderCats();
  renderSelectedCatInfo();
}

function datetimeLocalToIso(value) {
  if (!value) return new Date().toISOString();
  return new Date(value).toISOString();
}

function renderAlerts(alerts = []) {
  const el = qs("#alerts");
  if (!alerts.length) {
    el.innerHTML = "<p>最近没有明显异常趋势。</p>";
    return;
  }
  el.innerHTML = alerts.map((a) => `<div class="alert-item">${a.message}</div>`).join("");
}

function renderTrendChart(records) {
  const ctx = qs("#trendChart");
  const labels = records.map((r) => fmtDate(r.recordTime));
  const weight = records.map((r) => r.weight);
  const temperature = records.map((r) => r.temperature);
  const heartRate = records.map((r) => r.heartRate);

  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "体重(kg)", data: weight, borderColor: "#333333", tension: 0.2 },
        { label: "体温(℃)", data: temperature, borderColor: "#D4C8B8", tension: 0.2 },
        { label: "心率(次/分)", data: heartRate, borderColor: "#8f8373", tension: 0.2 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { grid: { display: false } }, x: { grid: { display: false } } }
    }
  });
}

async function loadAnalysis() {
  if (!state.selectedCatId) return alert("请先选择猫咪");
  const range = qs("#rangeSelect").value;
  const data = await api(`/api/cats/${state.selectedCatId}/analysis?range=${range}`);
  renderTrendChart(data.records);
  renderAlerts(data.alerts);
}

async function loadReport() {
  if (!state.selectedCatId) return;
  const report = await api(`/api/cats/${state.selectedCatId}/report?period=monthly`);
  const box = qs("#reportPanel");
  box.innerHTML = `
    <h3>${report.catName} 月度健康报告</h3>
    <p>${report.trendSummary}</p>
    <p><span class="highlight">异常提示：</span> ${report.alerts.length ? report.alerts.map((a) => a.message).join("；") : "暂无明显异常"}</p>
    <p><span class="highlight">基础建议：</span></p>
    ${report.suggestions.map((s) => `<p>- ${s}</p>`).join("")}
  `;
}

function bindEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
      if (tab === "report") {
        await loadAnalysis();
        await loadReport();
      }
    });
  });

  qs("#refreshCatsBtn").addEventListener("click", loadCats);

  qs("#catForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    payload.neutered = payload.neutered === "true";
    await api("/api/cats", { method: "POST", body: JSON.stringify(payload) });
    e.target.reset();
    await loadCats();
    alert("猫咪档案已保存");
  });

  qs("#recordForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.selectedCatId) return alert("请先选择猫咪");
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    payload.recordTime = datetimeLocalToIso(payload.recordTime);
    const record = await api(`/api/cats/${state.selectedCatId}/records`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    e.target.reset();
    const warnings = (record.abnormalFlags || []).filter((x) => x.severity === "warning");
    if (warnings.length) {
      alert(`已保存，发现 ${warnings.length} 项异常值，请到报告页查看。`);
    } else {
      alert("体检记录已保存");
    }
  });

  qs("#loadAnalysisBtn").addEventListener("click", async () => {
    await loadAnalysis();
    await loadReport();
  });

  qs("#exportPdfBtn").addEventListener("click", () => window.print());
}

async function init() {
  bindEvents();
  await loadCats();
  renderSelectedCatInfo();
}

init().catch((e) => {
  console.error(e);
  alert(e.message || "初始化失败");
});
