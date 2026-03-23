const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const ROOT = path.resolve(__dirname, "..");
const DB_PATH = path.join(__dirname, "db.json");
const FRONTEND_DIR = path.join(ROOT, "frontend");

function readDb() {
  const raw = fs.readFileSync(DB_PATH, "utf8");
  return JSON.parse(raw);
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf8");
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function notFound(res) {
  sendJson(res, 404, { message: "Not found" });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 10 * 1024 * 1024) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (e) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function randomId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function ageYearsFromBirthDate(birthDate) {
  if (!birthDate) return null;
  const birth = new Date(birthDate);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  const diffMs = now.getTime() - birth.getTime();
  return diffMs / (1000 * 60 * 60 * 24 * 365.25);
}

function getLifeStage(ageYears) {
  if (ageYears === null) return "unknown";
  if (ageYears < 1) return "kitten";
  if (ageYears <= 7) return "adult";
  return "senior";
}

function getReferenceRange(metric, stage) {
  const refs = {
    temperature: { min: 38.0, max: 39.2 },
    respirationRate: { min: 20, max: 30 },
    heartRate: stage === "senior" ? { min: 100, max: 130 } : { min: 120, max: 140 },
    glucose: { min: 3.9, max: 7.2 },
    alt: { min: 10, max: 100 },
    wbc: { min: 5.5, max: 19.5 }
  };
  return refs[metric] || null;
}

function pushAbnormalFlag(flags, field, value, min, max) {
  if (typeof value !== "number") return;
  if (value < min || value > max) {
    flags.push({ field, value, min, max, severity: "warning" });
  }
}

function detectRecordAbnormalities(record, cat) {
  const ageYears = ageYearsFromBirthDate(cat.birthDate);
  const stage = getLifeStage(ageYears);
  const flags = [];

  const hr = getReferenceRange("heartRate", stage);
  const temp = getReferenceRange("temperature", stage);
  const rr = getReferenceRange("respirationRate", stage);
  const glucose = getReferenceRange("glucose", stage);
  const alt = getReferenceRange("alt", stage);
  const wbc = getReferenceRange("wbc", stage);

  pushAbnormalFlag(flags, "heartRate", record.heartRate, hr.min, hr.max);
  pushAbnormalFlag(flags, "temperature", record.temperature, temp.min, temp.max);
  pushAbnormalFlag(flags, "respirationRate", record.respirationRate, rr.min, rr.max);
  pushAbnormalFlag(flags, "glucose", record.glucose, glucose.min, glucose.max);
  pushAbnormalFlag(flags, "alt", record.alt, alt.min, alt.max);
  pushAbnormalFlag(flags, "wbc", record.wbc, wbc.min, wbc.max);

  if (cat.breed && cat.breed.includes("折耳")) {
    flags.push({ field: "breedRule", severity: "info", message: "折耳猫建议关注骨骼检查" });
  }
  if (cat.breed && (cat.breed.includes("布偶") || cat.breed.includes("美短"))) {
    flags.push({ field: "breedRule", severity: "info", message: "建议定期心脏病筛查" });
  }

  return { stage, flags };
}

function sortByRecordTimeAsc(records) {
  return [...records].sort((a, b) => new Date(a.recordTime) - new Date(b.recordTime));
}

function buildTrendAlerts(records) {
  const sorted = sortByRecordTimeAsc(records);
  const alerts = [];

  if (sorted.length >= 3) {
    let consecutiveWeightLargeChange = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].weight;
      const cur = sorted[i].weight;
      if (typeof prev === "number" && prev > 0 && typeof cur === "number") {
        const pct = Math.abs((cur - prev) / prev);
        if (pct > 0.1) {
          consecutiveWeightLargeChange += 1;
        } else {
          consecutiveWeightLargeChange = 0;
        }
        if (consecutiveWeightLargeChange >= 3) {
          alerts.push({
            type: "weightTrend",
            level: "warning",
            message: "连续3次体重变化超过10%，建议重点排查代谢与营养问题"
          });
          break;
        }
      }
    }
  }

  const highTemp = sorted.filter((r) => typeof r.temperature === "number" && r.temperature > 39.2);
  if (highTemp.length >= 2) {
    alerts.push({
      type: "temperatureTrend",
      level: "warning",
      message: "体温持续偏高（>39.2℃），建议排查感染或炎症"
    });
  }

  const latest = sorted[sorted.length - 1];
  if (latest) {
    const weightDrop = sorted.length > 1 ? sorted[sorted.length - 2].weight - latest.weight : 0;
    const waterRise = sorted.length > 1 ? latest.waterIntake - sorted[sorted.length - 2].waterIntake : 0;
    if (weightDrop > 0.2 && waterRise > 20) {
      alerts.push({
        type: "jointRule",
        level: "warning",
        message: "体重下降且饮水上升，建议排查糖尿病/肾病并咨询兽医"
      });
    }
    if (latest.temperature > 39.2 && latest.symptomNote && latest.symptomNote.includes("精神")) {
      alerts.push({
        type: "jointRule",
        level: "warning",
        message: "体温偏高且存在精神萎靡描述，建议排查感染/炎症"
      });
    }
  }

  return alerts;
}

function filterRange(records, range) {
  const now = new Date();
  const start = new Date(now);
  if (range === "week") start.setDate(now.getDate() - 7);
  else if (range === "month") start.setMonth(now.getMonth() - 1);
  else if (range === "year") start.setFullYear(now.getFullYear() - 1);
  else if (range === "quarter") start.setMonth(now.getMonth() - 3);
  else return records;

  return records.filter((r) => new Date(r.recordTime) >= start);
}

function buildReport(cat, records, period) {
  const recent = filterRange(sortByRecordTimeAsc(records), period === "quarterly" ? "quarter" : "month");
  const alerts = buildTrendAlerts(recent);
  const latest = recent[recent.length - 1];
  const suggestions = [];

  if (alerts.length === 0) {
    suggestions.push("当前趋势整体稳定，保持规律监测与记录。");
  } else {
    suggestions.push("检测到异常趋势，请优先安排线下复查。");
  }
  if (latest && latest.stoolStatus && latest.stoolStatus !== "正常") {
    suggestions.push("排便状态异常时可先进行饮食调整并考虑益生菌补充。");
  }
  suggestions.push("以上建议仅供参考，不替代兽医诊断，建议及时咨询专业兽医。");

  return {
    catId: cat.id,
    catName: cat.name,
    period,
    generatedAt: new Date().toISOString(),
    trendSummary: `统计区间内共 ${recent.length} 条记录，重点跟踪体重、体温、心率变化。`,
    alerts,
    suggestions
  };
}

function parseNumericFields(payload, fields) {
  const result = { ...payload };
  for (const field of fields) {
    if (result[field] === "" || result[field] === null || result[field] === undefined) {
      result[field] = null;
      continue;
    }
    const n = Number(result[field]);
    result[field] = Number.isFinite(n) ? n : null;
  }
  return result;
}

function serveStatic(req, res, pathname) {
  let target = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(target).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(FRONTEND_DIR, safePath);

  if (!filePath.startsWith(FRONTEND_DIR)) {
    return notFound(res);
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return notFound(res);
  }
  const ext = path.extname(filePath).toLowerCase();
  const typeMap = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8"
  };
  const contentType = typeMap[ext] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": contentType });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = requestUrl.pathname;

  if (pathname.startsWith("/api/")) {
    try {
      const db = readDb();

      if (pathname === "/api/cats" && req.method === "GET") {
        return sendJson(res, 200, db.cats);
      }

      if (pathname === "/api/cats" && req.method === "POST") {
        const body = await readBody(req);
        if (!body.name) return sendJson(res, 400, { message: "name is required" });
        const cat = {
          id: randomId("cat"),
          name: body.name,
          breed: body.breed || "",
          breedType: body.breedType || "mixed",
          sex: body.sex || "unknown",
          neutered: !!body.neutered,
          birthDate: body.birthDate || "",
          vaccineHistory: body.vaccineHistory || "",
          dewormingHistory: body.dewormingHistory || "",
          medicalHistory: body.medicalHistory || "",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        db.cats.push(cat);
        writeDb(db);
        return sendJson(res, 201, cat);
      }

      const catIdMatch = pathname.match(/^\/api\/cats\/([^/]+)$/);
      if (catIdMatch) {
        const catId = catIdMatch[1];
        const idx = db.cats.findIndex((c) => c.id === catId);
        if (idx === -1) return sendJson(res, 404, { message: "cat not found" });

        if (req.method === "PUT") {
          const body = await readBody(req);
          db.cats[idx] = { ...db.cats[idx], ...body, updatedAt: new Date().toISOString() };
          writeDb(db);
          return sendJson(res, 200, db.cats[idx]);
        }
        if (req.method === "DELETE") {
          db.cats.splice(idx, 1);
          db.records = db.records.filter((r) => r.catId !== catId);
          writeDb(db);
          return sendJson(res, 200, { success: true });
        }
      }

      const recordsMatch = pathname.match(/^\/api\/cats\/([^/]+)\/records$/);
      if (recordsMatch) {
        const catId = recordsMatch[1];
        const cat = db.cats.find((c) => c.id === catId);
        if (!cat) return sendJson(res, 404, { message: "cat not found" });

        if (req.method === "GET") {
          const records = sortByRecordTimeAsc(db.records.filter((r) => r.catId === catId));
          return sendJson(res, 200, records);
        }

        if (req.method === "POST") {
          const body = await readBody(req);
          const normalized = parseNumericFields(body, [
            "weight",
            "temperature",
            "heartRate",
            "respirationRate",
            "waterIntake",
            "foodIntake",
            "wbc",
            "alt",
            "glucose"
          ]);
          const record = {
            id: randomId("rec"),
            catId,
            recordTime: normalized.recordTime || new Date().toISOString(),
            weight: normalized.weight,
            temperature: normalized.temperature,
            heartRate: normalized.heartRate,
            respirationRate: normalized.respirationRate,
            waterIntake: normalized.waterIntake,
            foodIntake: normalized.foodIntake,
            stoolStatus: normalized.stoolStatus || "正常",
            wbc: normalized.wbc,
            alt: normalized.alt,
            glucose: normalized.glucose,
            symptomNote: normalized.symptomNote || ""
          };
          const detection = detectRecordAbnormalities(record, cat);
          record.stageTag = detection.stage;
          record.abnormalFlags = detection.flags;
          db.records.push(record);
          writeDb(db);
          return sendJson(res, 201, record);
        }
      }

      const analysisMatch = pathname.match(/^\/api\/cats\/([^/]+)\/analysis$/);
      if (analysisMatch && req.method === "GET") {
        const catId = analysisMatch[1];
        const cat = db.cats.find((c) => c.id === catId);
        if (!cat) return sendJson(res, 404, { message: "cat not found" });
        const range = requestUrl.searchParams.get("range") || "month";
        const all = db.records.filter((r) => r.catId === catId);
        const records = sortByRecordTimeAsc(filterRange(all, range));
        const alerts = buildTrendAlerts(records);
        return sendJson(res, 200, { cat, range, records, alerts });
      }

      const reportMatch = pathname.match(/^\/api\/cats\/([^/]+)\/report$/);
      if (reportMatch && req.method === "GET") {
        const catId = reportMatch[1];
        const cat = db.cats.find((c) => c.id === catId);
        if (!cat) return sendJson(res, 404, { message: "cat not found" });
        const period = requestUrl.searchParams.get("period") || "monthly";
        const records = db.records.filter((r) => r.catId === catId);
        return sendJson(res, 200, buildReport(cat, records, period));
      }

      return notFound(res);
    } catch (e) {
      return sendJson(res, 500, { message: e.message || "server error" });
    }
  }

  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
