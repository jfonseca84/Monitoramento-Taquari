// Dados FICTÍCIOS (30 dias) para trabalhar no Centro de Análises com o Supabase falso. Nada daqui é medição real.
// Ligado só com MOCK_ANALISES=1 (veja tests/mock/mock-supabase.mjs). Tudo é determinístico: mesma semente, mesmos números.
//
// Cenário: 3 chuvas fortes sobre a bacia (há 24, 13 e 5 dias; a do meio é a "grande cheia"), chuva fraca de fundo,
// onda de cheia que desce de montante a jusante (atraso por ordem da estação), solo que satura com a chuva,
// vazão do rio (curva-chave), barragens CERAN e rodadas de previsão (ECMWF, ICON, GFS) com erro de modelo.
const HOUR = 3600000;
const DAYS = 30;

// Gerador pseudoaleatório determinístico (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r2 = (v) => Math.round(v * 100) / 100;
const r1 = (v) => Math.round(v * 10) / 10;
const iso = (ms) => new Date(ms).toISOString();

// Chuva horária da bacia (mm/h) nas últimas DAYS*24 h: fundo fraco + tempestades gaussianas
function basinRain(now) {
  const rand = rng(20261126);
  const storms = [ // [horas atrás do pico, duração (h), pico mm/h]
    { ago: 24 * 24, dur: 14, peak: 14 },
    { ago: 24 * 13, dur: 30, peak: 26 },
    { ago: 24 * 5, dur: 12, peak: 11 },
    { ago: 14, dur: 22, peak: 24 }, // chuva de agora: deixa o rio subindo (Lajeado, Muçum e Encantado acima de 13,6 m)
  ];
  const n = DAYS * 24 + 1;
  const out = [];
  for (let k = 0; k < n; k++) {
    const hAgo = n - 1 - k;
    let mm = rand() < 0.07 ? rand() * 1.2 : 0;
    for (const s of storms) mm += s.peak * Math.exp(-0.5 * ((hAgo - s.ago) / (s.dur / 2.4)) ** 2) * (0.7 + rand() * 0.6);
    out.push({ t: now - hAgo * HOUR, mm: mm < 0.1 ? 0 : r1(mm) });
  }
  return out;
}

export function seedAnalises(db, now) {
  const rain = basinRain(now);
  const cities = db.cities;
  const nHours = rain.length;
  const rand = rng(7);

  // Previsões horárias futuras e antigas dependem da chuva "real" + erro do modelo; guarda a soma móvel
  const cum = [0];
  for (const p of rain) cum.push(cum[cum.length - 1] + p.mm);
  const sumRain = (fromIdx, toIdx) => cum[Math.min(Math.max(toIdx, 0), nHours)] - cum[Math.min(Math.max(fromIdx, 0), nHours)];

  db.river_levels = [];
  db.weather_readings = [];
  db.river_flow_readings = [];
  db.dam_levels = [];
  db.rain_forecast_runs = [];

  cities.forEach((c, ci) => {
    const lag = Math.round(ci * 1.3 + (ci % 3)); // horas de atraso: montante primeiro, jusante depois
    const scale = 0.7 + (ci % 5) * 0.12; // sensibilidade de cada estação à chuva
    const tau = 14 + (ci % 6) * 3; // memória do rio (horas)
    const base = 4.5 + (ci % 7) * 1.1;
    const local = rng(1000 + ci);
    let store = 0; // água acumulada na bacia da estação
    let soil = 28 + local() * 6; // umidade do solo (%)
    const stores = [];
    const soils = [];
    for (let k = 0; k < nHours; k++) {
      store = store * Math.exp(-1 / tau) + rain[Math.max(k - lag, 0)].mm * scale;
      soil += rain[k].mm * 0.45 - (soil - 26) * 0.012;
      soil = Math.min(Math.max(soil, 18), 47);
      stores.push(store); soils.push(soil);
    }
    // O pico da grande cheia passa da cota de inundação (18 m) em todas as estações, chegando a 18,5–24,9 m (cotas de teste: atenção 12, alerta 15, inundação 18)
    const maxStore = Math.max(...stores);
    const rise = 18.5 + ((ci * 5) % 9) * 0.8 - base;
    const levelsHourly = stores.map((s, k) => ({
      t: rain[k].t, level: r2(base + rise * Math.pow(s / maxStore, 0.85) + Math.sin(k / 9 + ci) * 0.05), soil: soils[k], mm: rain[k].mm,
    }));

    // Nível a cada 30 min (interpolado) com tendência e variação por hora
    for (let k = 0; k < nHours - 1; k++) {
      const a = levelsHourly[k], b = levelsHourly[k + 1];
      for (let h = 0; h < 2; h++) {
        const t = a.t + h * HOUR / 2;
        const level = r2(a.level + (b.level - a.level) * (h / 2) + (local() - 0.5) * 0.02);
        const rate = r2((b.level - a.level));
        db.river_levels.push({
          id: `an-${c.slug}-${t}`, city_id: c.id, station_id: `st-${c.slug}`, level, recorded_at: iso(t),
          rate_of_change: rate, trend: rate > 0.05 ? 'subindo' : rate < -0.05 ? 'descendo' : 'estavel', source_origin: 'teste',
        });
      }
    }
    const last = levelsHourly[nHours - 1];
    db.river_levels.push({
      id: `an-${c.slug}-${last.t}`, city_id: c.id, station_id: `st-${c.slug}`, level: last.level, recorded_at: iso(last.t),
      rate_of_change: 0, trend: 'estavel', source_origin: 'teste',
    });
    // Estado atual da cidade = última leitura
    c.current_level = last.level;
    c.last_updated = iso(last.t); c.updated_at = iso(last.t);
    c.trend = 'estavel'; c.rate_of_change = 0;
    c.status_level = last.level >= c.flood_level ? 'inundacao' : last.level >= c.alert_level ? 'alerta' : last.level >= c.attention_level ? 'atencao' : 'normal';

    // Chuva medida e solo, a cada hora
    levelsHourly.forEach((p, k) => {
      db.weather_readings.push({
        id: `an-w-${c.slug}-${p.t}`, city_id: c.id, recorded_at: iso(p.t),
        precipitation_mm: p.mm, rain_1h_mm: p.mm, rain_6h_mm: r1(sumRain(k - 5, k + 1)), rain_24h_mm: r1(sumRain(k - 23, k + 1)),
        rain_72h_mm: r1(sumRain(k - 71, k + 1)), rain_7d_mm: r1(sumRain(k - 167, k + 1)),
        soil_moisture_0_1cm: r2(p.soil / 100), soil_moisture_1_3cm: r2((p.soil - 2) / 100), soil_moisture_3_9cm: r2((p.soil - 4) / 100), soil_moisture_9_27cm: r2((p.soil - 6) / 100),
        temperature: r1(19 + Math.sin(k / 24 * Math.PI * 2 - 2) * 5), humidity: Math.round(68 + p.mm * 2 + Math.sin(k / 24 * Math.PI * 2) * 8),
        wind_speed: r1(7 + local() * 6), pressure_msl: Math.round(1012 - p.mm * 0.3), source: ci % 4 === 0 ? 'ana' : 'open-meteo', created_at: iso(p.t),
      });
    });

    // Vazão do rio: só nas estações da ANA (a cada 15 min, curva-chave Q = a * (h - h0)^b)
    if (ci % 4 === 0) {
      for (let k = 0; k < nHours - 1; k++) {
        const a = levelsHourly[k], b = levelsHourly[k + 1];
        for (let q = 0; q < 4; q++) {
          const t = a.t + q * HOUR / 4;
          const lv = a.level + (b.level - a.level) * (q / 4);
          db.river_flow_readings.push({
            id: `an-f-${c.slug}-${t}`, city_id: c.id, recorded_at: iso(t),
            vazao_m3s: r1(18 * Math.pow(Math.max(lv - base + 0.6, 0.1), 1.9) * (1 + ci * 0.15)), nivel_m: r2(lv), chuva_mm: r1(a.mm / 4),
          });
        }
      }
    }

    // Rodadas de previsão de chuva a cada 3 h: o que cada modelo previa para as próximas 24/48/72 h (com erro de modelo)
    const bias = { ECMWF: 0.95, ICON: 1.15, GFS: 0.8 };
    const noise = { ECMWF: 0.18, ICON: 0.3, GFS: 0.4 };
    for (let k = 0; k < nHours - 1; k += 3) {
      const t = rain[k].t;
      for (const model of Object.keys(bias)) {
        const f = (h) => Math.max(0, r1(sumRain(k, k + h) * bias[model] * (1 + (local() - 0.5) * 2 * noise[model]) * scale));
        let peak = 0, peakAt = null;
        for (let h = 1; h <= 24 && k + h < nHours; h++) if (rain[k + h].mm > peak) { peak = rain[k + h].mm; peakAt = rain[k + h].t; }
        db.rain_forecast_runs.push({
          id: `an-r-${c.slug}-${model}-${t}`, city_id: c.id, model, run_bucket: iso(t), issued_at: iso(t + 12 * 60000),
          next_24h_mm: f(24), next_48h_mm: f(48), next_72h_mm: f(72), peak_1h_mm: r1(peak * bias[model]), peak_1h_at: peakAt ? iso(peakAt) : null,
        });
      }
    }
  });

  // Barragens do rio das Antas (CERAN), a cada hora. Vazão afluente segue a chuva; turbina até o limite, o resto vertido.
  const dams = [
    { code: 'UHCA', cap: 150, full: 275.0, sensi: 5.5, tau: 16 },
    { code: 'UHMC', cap: 200, full: 439.0, sensi: 7.0, tau: 20 },
    { code: 'UHQJ', cap: 280, full: 127.0, sensi: 9.0, tau: 24 },
  ];
  dams.forEach((d, di) => {
    const local = rng(500 + di);
    let store = 0;
    let reservoir = d.full - 0.8;
    for (let k = 0; k < nHours; k++) {
      store = store * Math.exp(-1 / d.tau) + rain[Math.max(k - 4 - di * 3, 0)].mm;
      const inflow = 25 + store * d.sensi * (1 + local() * 0.05);
      const turbined = Math.min(inflow, d.cap) * (0.96 + local() * 0.04);
      const spilled = Math.max(inflow - d.cap, 0) * 0.92;
      reservoir = Math.min(d.full + 0.6, Math.max(d.full - 2.5, reservoir + (inflow - turbined - spilled) * 0.0004));
      const t = rain[k].t;
      db.dam_levels.push({
        id: `an-d-${d.code}-${t}`, station_code: d.code, recorded_at: iso(t),
        nivel_montante: r2(reservoir), vazao_afluente: r1(inflow), vazao_turbinada: r1(turbined), vazao_vertida: r1(spilled), vazao_defluente: r1(turbined + spilled),
      });
    }
  });

  return { cities: cities.length, riverLevels: db.river_levels.length, weather: db.weather_readings.length, flow: db.river_flow_readings.length, dams: db.dam_levels.length, rainRuns: db.rain_forecast_runs.length };
}
