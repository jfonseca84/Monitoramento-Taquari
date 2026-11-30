import { checkInfo } from './checkTime';
import { createClient } from '@supabase/supabase-js';
import { City, Station, NewsItem, NewsSource, AlertItem, SystemLog, Sponsor, LevelTrend, LevelStatus, AdminUser, AlertSubscriber, AlertNotification, AlertStats, AlertHistoryItem, AlertDispatchItem, CityCamera, SiteSettings, PageLayoutConfig } from '../types';
import { INITIAL_CITIES, INITIAL_STATIONS, INITIAL_NEWS, INITIAL_ALERTS, INITIAL_LOGS, INITIAL_SPONSORS, INITIAL_CITY_CAMERAS, INITIAL_SUBSCRIBERS, generateHistoryForCity, calculateStatusLevel } from '../data/initialData';
import { getCityThresholds } from '../data/cityThresholds';
import { BRASILIA_TIMEZONE, getBrasiliaLastUpdatedString, getBrasiliaTimeString, getReadingLabel } from './dateUtils';

const getEnvVar = (key: string): string => {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
      return (import.meta as any).env[key] || '';
    }
  } catch (e) {
    // Environment fallback
  }
  if (typeof process !== 'undefined' && process.env) {
    return process.env[key] || '';
  }
  return '';
};

const supabaseUrl = getEnvVar('VITE_SUPABASE_URL');
const supabaseAnonKey = getEnvVar('VITE_SUPABASE_ANON_KEY');

export const isSupabaseConfigured = Boolean(
  supabaseUrl && 
  supabaseAnonKey && 
  supabaseUrl !== 'https://your-supabase-project.supabase.co'
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export function normalizeCitySlug(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

// ==========================================
// LOCAL PERSISTENT STORE (Fallback when Supabase keys are not set)
// ==========================================
class LocalStore {
  private cities: City[] = [...INITIAL_CITIES];
  private stations: Station[] = [...INITIAL_STATIONS];
  private news: NewsItem[] = [...INITIAL_NEWS];
  private newsSources: NewsSource[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_news_sources');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  })();
  private alerts: AlertItem[] = [...INITIAL_ALERTS];
  private logs: SystemLog[] = [...INITIAL_LOGS];
  private subscribers: AlertSubscriber[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_subscribers');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch (e) {}
    return [...INITIAL_SUBSCRIBERS];
  })();
  private notifications: AlertNotification[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_notifications');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  })();
  private history: AlertHistoryItem[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_alert_history');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  })();
  private dispatches: AlertDispatchItem[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_alert_dispatches');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch (e) {}
    return [];
  })();

  private saveSubscribers() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_subscribers', JSON.stringify(this.subscribers));
      }
    } catch (e) {}
  }

  private saveNotifications() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_notifications', JSON.stringify(this.notifications));
      }
    } catch (e) {}
  }

  private saveHistory() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_alert_history', JSON.stringify(this.history));
      }
    } catch (e) {}
  }

  private saveDispatches() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_alert_dispatches', JSON.stringify(this.dispatches));
      }
    } catch (e) {}
  }

  getSubscribers(citySlug?: string, neighborhood?: string): AlertSubscriber[] {
    let list = [...this.subscribers];
    if (citySlug && citySlug !== 'all' && citySlug !== 'todas') {
      list = list.filter(s => s.city_slug === citySlug || s.cidade === citySlug);
    }
    if (neighborhood) list = list.filter(s => s.neighborhood.toLowerCase().includes(neighborhood.toLowerCase()));
    return list;
  }

  addSubscriber(data: Omit<AlertSubscriber, 'id' | 'created_at'>): AlertSubscriber {
    const newSub: AlertSubscriber = {
      ...data,
      id: `sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      created_at: new Date().toISOString()
    };
    this.subscribers.unshift(newSub);
    this.saveSubscribers();
    return newSub;
  }

  updateSubscriber(id: string, updates: Partial<AlertSubscriber>): AlertSubscriber | null {
    const idx = this.subscribers.findIndex(s => s.id === id);
    if (idx !== -1) {
      this.subscribers[idx] = { ...this.subscribers[idx], ...updates };
      this.saveSubscribers();
      return this.subscribers[idx];
    }
    return null;
  }

  deleteSubscriber(id: string): void {
    this.subscribers = this.subscribers.filter(s => s.id !== id);
    this.saveSubscribers();
  }

  getNotifications(citySlug?: string): AlertNotification[] {
    let list = [...this.notifications];
    if (citySlug) list = list.filter(n => n.city_slug === citySlug);
    return list;
  }

  addNotification(data: Omit<AlertNotification, 'id' | 'sent_at'>): AlertNotification {
    const newNotif: AlertNotification = {
      ...data,
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      sent_at: new Date().toISOString()
    };
    this.notifications.unshift(newNotif);
    this.saveNotifications();
    return newNotif;
  }

  confirmNotification(notificationId: string): boolean {
    const notif = this.notifications.find(n => n.id === notificationId);
    if (notif) {
      notif.confirmed_at = new Date().toISOString();
      this.saveNotifications();
      return true;
    }
    return false;
  }

  getAlertHistory(cidade?: string): AlertHistoryItem[] {
    let list = [...this.history];
    if (cidade && cidade !== 'todas') {
      list = list.filter(h => h.cidade === cidade);
    }
    return list;
  }

  addAlertHistory(data: Omit<AlertHistoryItem, 'id' | 'criado_em'>): AlertHistoryItem {
    const newItem: AlertHistoryItem = {
      ...data,
      id: `hist-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      criado_em: new Date().toISOString()
    };
    this.history.unshift(newItem);
    this.saveHistory();
    return newItem;
  }

  approveAlertHistory(id: string, adminUser?: string): boolean {
    const item = this.history.find(h => h.id === id);
    if (item) {
      item.enviado = true;
      item.aprovado_por = adminUser || 'Administrador';
      item.aprovado_em = new Date().toISOString();
      this.saveHistory();
      return true;
    }
    return false;
  }

  getDispatches(alertHistoryId?: string): AlertDispatchItem[] {
    if (alertHistoryId) {
      return this.dispatches.filter(d => d.alert_history_id === alertHistoryId);
    }
    return [...this.dispatches];
  }

  addDispatches(items: Omit<AlertDispatchItem, 'id' | 'criado_em'>[]): AlertDispatchItem[] {
    const created: AlertDispatchItem[] = [];
    for (const item of items) {
      // Avoid duplicate dispatch for same alert_history_id, subscriber_id, canal
      const exists = this.dispatches.some(
        d => d.alert_history_id === item.alert_history_id &&
             d.subscriber_id === item.subscriber_id &&
             d.canal === item.canal
      );
      if (!exists) {
        const newItem: AlertDispatchItem = {
          ...item,
          id: `dispatch-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          criado_em: new Date().toISOString()
        };
        this.dispatches.push(newItem);
        created.push(newItem);
      }
    }
    if (created.length > 0) {
      this.saveDispatches();
    }
    return created;
  }

  processDispatches(alertHistoryId?: string): { processedCount: number; dispatches: AlertDispatchItem[] } {
    let count = 0;
    const now = new Date().toISOString();
    this.dispatches.forEach(d => {
      if (d.status === 'pendente' && (!alertHistoryId || d.alert_history_id === alertHistoryId)) {
        d.status = 'enviado';
        d.enviado_em = now;
        count++;
      }
    });
    if (count > 0) {
      this.saveDispatches();
    }
    const result = alertHistoryId ? this.dispatches.filter(d => d.alert_history_id === alertHistoryId) : [...this.dispatches];
    return { processedCount: count, dispatches: result };
  }
  private sponsors: Sponsor[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_sponsors');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch (e) {}
    return [...INITIAL_SPONSORS];
  })();

  private saveSponsors() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_sponsors', JSON.stringify(this.sponsors));
      }
    } catch (e) {}
  }

  private cameras: CityCamera[] = (() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('taquari_city_cameras');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch (e) {}
    return [...INITIAL_CITY_CAMERAS];
  })();

  private saveCameras() {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_city_cameras', JSON.stringify(this.cameras));
      }
    } catch (e) {}
  }

  getCamerasByCity(citySlug: string): CityCamera[] {
    if (!citySlug) return [];
    const cleanTarget = citySlug.replace(/-/g, '').toLowerCase();
    const normTarget = normalizeCitySlug(citySlug);
    return this.cameras
      .filter((c) => {
        const rawCamSlug = c.city_slug || '';
        const cleanCamSlug = rawCamSlug.replace(/-/g, '').toLowerCase();
        const normCamSlug = normalizeCitySlug(rawCamSlug);
        return (
          rawCamSlug === citySlug ||
          cleanCamSlug === cleanTarget ||
          normCamSlug === normTarget
        ) && (c.ativo ?? true);
      })
      .sort((a, b) => (a.ordem_exibicao || 0) - (b.ordem_exibicao || 0));
  }

  getAllCamerasAdmin(citySlug?: string): CityCamera[] {
    if (citySlug && citySlug !== 'all') {
      return this.cameras.filter((c) => c.city_slug === citySlug);
    }
    return [...this.cameras];
  }

  addCamera(cameraData: Omit<CityCamera, 'id'>): CityCamera {
    const newCamera: CityCamera = {
      ...cameraData,
      id: `cam-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString()
    };
    this.cameras.push(newCamera);
    this.saveCameras();
    return newCamera;
  }

  updateCamera(id: string, updates: Partial<CityCamera>): CityCamera {
    const idx = this.cameras.findIndex((c) => c.id === id);
    if (idx !== -1) {
      this.cameras[idx] = {
        ...this.cameras[idx],
        ...updates,
        atualizado_em: new Date().toISOString()
      };
      this.saveCameras();
      return { ...this.cameras[idx] };
    }
    throw new Error('Camera not found');
  }

  deleteCamera(id: string): void {
    this.cameras = this.cameras.filter((c) => c.id !== id);
    this.saveCameras();
  }

  getCities(): City[] {
    return this.cities.map((c) => ({ ...c }));
  }

  getCityById(idOrSlug: string): City | undefined {
    return this.cities.find((c) => c.id === idOrSlug || c.slug === idOrSlug);
  }

  updateCity(id: string, updates: Partial<City>): City {
    const idx = this.cities.findIndex((c) => c.id === id || c.slug === id);
    if (idx !== -1) {
      this.cities[idx] = { ...this.cities[idx], ...updates };
      return { ...this.cities[idx] };
    }
    throw new Error('City not found');
  }

  addCity(city: Omit<City, 'id'>): City {
    const id = city.slug || `city-${Date.now()}`;
    const newCity: City = { ...city, id };
    this.cities.push(newCity);
    return newCity;
  }

  deleteCity(id: string): void {
    this.cities = this.cities.filter((c) => c.id !== id && c.slug !== id);
  }

  getNews(): NewsItem[] {
    return this.news.map((n) => ({ ...n }));
  }

  addNews(newsItem: Omit<NewsItem, 'id' | 'date'>): NewsItem {
    const newItem: NewsItem = {
      ...newsItem,
      id: `news-${Date.now()}`,
      date: 'há alguns minutos',
      published: true
    };
    this.news.unshift(newItem);
    return { ...newItem };
  }

  deleteNews(id: string): void {
    this.news = this.news.filter((n) => n.id !== id);
  }

  getNewsSources(): NewsSource[] {
    return this.newsSources.map((s) => ({ ...s }));
  }

  saveNewsSource(sourceData: Partial<NewsSource>): NewsSource {
    if (sourceData.id) {
      const idx = this.newsSources.findIndex((s) => s.id === sourceData.id);
      if (idx >= 0) {
        this.newsSources[idx] = { ...this.newsSources[idx], ...sourceData };
        this.persistNewsSources();
        return { ...this.newsSources[idx] };
      }
    }
    const newSource: NewsSource = {
      id: `src-${Date.now()}`,
      nome: sourceData.nome || 'Nova Fonte',
      descricao: sourceData.descricao || '',
      url: sourceData.url || '',
      tipo: sourceData.tipo || 'rss',
      ativo: sourceData.ativo !== false,
      frequencia: sourceData.frequencia || 'hourly',
      horarios_configurados: sourceData.horarios_configurados || {},
      ultima_verificacao: null,
      proxima_verificacao: null,
      criado_em: new Date().toISOString()
    };
    this.newsSources.unshift(newSource);
    this.persistNewsSources();
    return { ...newSource };
  }

  deleteNewsSource(id: string): void {
    this.newsSources = this.newsSources.filter((s) => s.id !== id);
    this.persistNewsSources();
  }

  private persistNewsSources(): void {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('taquari_news_sources', JSON.stringify(this.newsSources));
      }
    } catch (e) {}
  }

  getAlerts(): AlertItem[] {
    return this.alerts.map((a) => ({ ...a }));
  }

  addAlert(alertItem: Omit<AlertItem, 'id' | 'created_at'>): AlertItem {
    const newAlert: AlertItem = {
      ...alertItem,
      id: `alert-${Date.now()}`,
      created_at: new Date().toISOString()
    };
    this.alerts.unshift(newAlert);
    return { ...newAlert };
  }

  deleteAlert(id: string): void {
    this.alerts = this.alerts.filter((a) => a.id !== id);
  }

  getSponsors(activeOnly: boolean = true): Sponsor[] {
    const list = this.sponsors.map((s) => ({ ...s }));
    if (!activeOnly) {
      return list.sort((a, b) => a.display_order - b.display_order);
    }
    return list.filter((s) => s.active).sort((a, b) => a.display_order - b.display_order);
  }

  addSponsor(sponsor: Omit<Sponsor, 'id' | 'created_at' | 'updated_at'>): Sponsor {
    const newSponsor: Sponsor = {
      ...sponsor,
      id: `sponsor-${Date.now()}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    this.sponsors.push(newSponsor);
    this.saveSponsors();
    return { ...newSponsor };
  }

  updateSponsor(id: string, updates: Partial<Sponsor>): Sponsor {
    const idx = this.sponsors.findIndex((s) => s.id === id);
    if (idx !== -1) {
      this.sponsors[idx] = { ...this.sponsors[idx], ...updates, updated_at: new Date().toISOString() };
      this.saveSponsors();
      return { ...this.sponsors[idx] };
    }
    return this.addSponsor(updates as any);
  }

  deleteSponsor(id: string): void {
    this.sponsors = this.sponsors.filter((s) => s.id !== id);
    this.saveSponsors();
  }

  getLogs(): SystemLog[] {
    return this.logs.map((l) => ({ ...l }));
  }

  addLog(log: Omit<SystemLog, 'id' | 'created_at'>): SystemLog {
    const newLog: SystemLog = {
      ...log,
      id: `log-${Date.now()}`,
      created_at: new Date().toISOString()
    };
    this.logs.unshift(newLog);
    return { ...newLog };
  }
}

export const localStore = new LocalStore();

// ==========================================
// SUPABASE STORAGE HELPER
// ==========================================
export async function uploadStorageImage(
  bucketName: 'cidades' | 'patrocinadores' | 'noticias' | 'logos' | 'cameras' | 'site_assets' | 'favicons' | string,
  file: File
): Promise<string> {
  if (!isSupabaseConfigured || !supabase) {
    // Data URL fallback for local preview mode
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.readAsDataURL(file);
    });
  }

  const fileExt = file.name.split('.').pop() || 'png';
  const fileName = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.${fileExt}`;

  const { error: uploadError } = await supabase.storage
    .from(bucketName)
    .upload(fileName, file, { cacheControl: '3600', upsert: true });

  if (uploadError) {
    console.error(`Error uploading image to bucket ${bucketName}:`, uploadError);
    // Data URL fallback
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.readAsDataURL(file);
    });
  }

  const { data } = supabase.storage.from(bucketName).getPublicUrl(fileName);
  return data.publicUrl;
}

// ==========================================
// CITIES QUERY & MUTATIONS
// ==========================================
function normalizeCityKey(str?: any): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function getBestImage(dbValue1?: any, dbValue2?: any, fallback?: string): string {
  const v1 = typeof dbValue1 === 'string' ? dbValue1.trim() : '';
  const v2 = typeof dbValue2 === 'string' ? dbValue2.trim() : '';

  // 1. Highest priority: Supabase Storage public upload URLs
  if (v1.includes('supabase.co/storage')) return v1;
  if (v2.includes('supabase.co/storage')) return v2;

  // 2. Custom non-Unsplash URLs (e.g. user entered custom URL or uploaded elsewhere)
  const isUnsplash = (url: string) => url.includes('unsplash.com');
  if (v2 && !isUnsplash(v2)) return v2;
  if (v1 && !isUnsplash(v1)) return v1;

  // 3. Any non-empty value from DB
  if (v2) return v2;
  if (v1) return v1;

  return fallback || '';
}

// ==========================================
// CLIENT-SIDE MEMORY CACHE ENGINE
// ==========================================
// Origem dos dados do bootstrap: 'server' = servidor (cache do worker); 'snapshot' = último dado válido guardado
// neste navegador (servidor indisponível); 'fallback' = catálogo local (nunca houve resposta do servidor).
export type BootstrapSource = 'server' | 'snapshot' | 'fallback';
interface BootstrapData {
  cities: City[];
  news: NewsItem[];
  alerts: AlertItem[];
  sponsors: Sponsor[];
  source: BootstrapSource;
  timestamp: number;
}
let cachedBootstrap: BootstrapData | null = null;
let bootstrapInflight: Promise<BootstrapData> | null = null;
const BOOTSTRAP_SNAPSHOT_KEY = 'taquari_last_telemetry';

const CLIENT_CACHE_TTL = 60 * 1000; // 60 segundos no cliente
const historyClientCache = new Map<string, { data: any[]; timestamp: number }>();
const HISTORY_CACHE_TTL = 3 * 60 * 1000; // 3 minutos para gráficos

export function invalidateClientCache(): void {
  cachedBootstrap = null;
  historyClientCache.clear();
}

/**
 * Mescla dados de cidades vindos do banco/API com a lista oficial de catálogo e parâmetros locais.
 */
export function mergeDbCitiesWithCatalog(dbCities: any[], latestRiverLevelsMap = new Map<string, any>()): City[] {
  const dbCityMap = new Map<string, any>();
  for (const c of dbCities) {
    if (c.slug) dbCityMap.set(normalizeCityKey(c.slug), c);
    if (c.id) dbCityMap.set(normalizeCityKey(c.id), c);
    if (c.name) dbCityMap.set(normalizeCityKey(c.name), c);
  }

  const matchedDbCityKeys = new Set<string>();

  const mergedCities: City[] = INITIAL_CITIES.map((initCity, index) => {
    const slugKey = normalizeCityKey(initCity.slug);
    const idKey = normalizeCityKey(initCity.id);
    const nameKey = normalizeCityKey(initCity.name);

    const dbCity = dbCityMap.get(slugKey) || dbCityMap.get(idKey) || dbCityMap.get(nameKey);

    if (dbCity) {
      if (dbCity.slug) matchedDbCityKeys.add(normalizeCityKey(dbCity.slug));
      if (dbCity.id) matchedDbCityKeys.add(normalizeCityKey(dbCity.id));
      if (dbCity.name) matchedDbCityKeys.add(normalizeCityKey(dbCity.name));
    }

    const cityDbId = dbCity?.id ? String(dbCity.id) : initCity.id;
    const latestMeasurement = latestRiverLevelsMap.get(cityDbId) || latestRiverLevelsMap.get(initCity.id);

    const thresholds = getCityThresholds(dbCity || initCity);
    const normal_level = thresholds.normal;
    const attention_level = thresholds.attention;
    const alert_level = thresholds.alert;
    const flood_level = thresholds.flood;

    const rawLevel = latestMeasurement?.level ?? dbCity?.current_level ?? initCity.current_level;
    const current_level = typeof rawLevel === 'number' && !isNaN(rawLevel) ? rawLevel : (Number(rawLevel) || 3.12);

    const rawRate = latestMeasurement?.rate_of_change ?? dbCity?.rate_of_change ?? initCity.rate_of_change;
    const rate_of_change = typeof rawRate === 'number' && !isNaN(rawRate) ? rawRate : (Number(rawRate) || 0);

    const trend = (latestMeasurement?.trend || dbCity?.trend || initCity.trend || 'estavel') as LevelTrend;

    // Dois horários distintos: checked_at = última consulta bem-sucedida do sistema; measured_at = última medição real da régua.
    // O texto principal usa a CONSULTA (só vira "Desatualizado" depois de CHECK_STALE_MIN sem consulta bem-sucedida); a medição só aparece nesse caso.
    const measuredRaw = dbCity?.measured_at ?? (dbCity?.reading_time_confirmed === false ? null : (latestMeasurement?.recorded_at || null));
    const checkedRaw = dbCity?.checked_at ?? dbCity?.updated_at ?? null;
    const check = checkInfo({ checked_at: checkedRaw, measured_at: measuredRaw });
    const rawLastUpdated = checkedRaw;
    const last_updated = checkedRaw ? check.label : initCity.last_updated && initCity.last_updated !== 'Atualizando...' ? initCity.last_updated : check.label;

    const status_level = calculateStatusLevel(current_level, { normal: normal_level, attention: attention_level, alert: alert_level, flood: flood_level }, trend, rate_of_change);

    const cityImage = getBestImage(dbCity?.image, dbCity?.image_url, initCity.image);
    const cityCameraImage = getBestImage(dbCity?.camera_image, dbCity?.camera_image_url, initCity.camera_image || cityImage);

    return {
      ...initCity,
      id: cityDbId,
      name: (dbCity?.name && String(dbCity.name).trim() !== '') ? String(dbCity.name) : initCity.name,
      slug: initCity.slug,
      river: (dbCity?.river && String(dbCity.river).trim() !== '') ? String(dbCity.river) : (initCity.river || 'Rio Taquari'),
      basin: (dbCity?.basin && String(dbCity.basin).trim() !== '') ? String(dbCity.basin) : (initCity.basin || 'taquari'),
      description: (dbCity?.description && String(dbCity.description).trim() !== '') ? String(dbCity.description) : (initCity.description || ''),
      image: cityImage,
      camera_image: cityCameraImage,
      camera_url: (dbCity?.camera_url && String(dbCity.camera_url).trim() !== '') ? String(dbCity.camera_url) : (initCity.camera_url || ''),
      latitude: Number(dbCity?.latitude || initCity.latitude) || -29.4678,
      longitude: Number(dbCity?.longitude || initCity.longitude) || -51.9614,
      active: dbCity?.active !== false,
      ordem: typeof dbCity?.ordem === 'number' ? dbCity.ordem : index,
      station_id: dbCity?.station_id || initCity.station_id,
      current_level,
      rate_of_change,
      trend,
      status_level,
      last_updated,
      updated_at: rawLastUpdated,
      checked_at: checkedRaw,
      measured_at: measuredRaw,
      measure_line: check.measureLine,
      check_stale: check.stale,
      reading_source: dbCity?.reading_source,
      reading_fallback: dbCity?.reading_fallback,
      reading_time_confirmed: dbCity?.reading_time_confirmed,
      shared_gauge: dbCity?.shared_gauge,
      normal_level,
      attention_level,
      alert_level,
      flood_level
    };
  });

  let extraCount = 0;
  for (const dbCity of dbCities) {
    const slugKey = normalizeCityKey(dbCity.slug);
    const idKey = normalizeCityKey(dbCity.id);
    const nameKey = normalizeCityKey(dbCity.name);

    if (!matchedDbCityKeys.has(slugKey) && !matchedDbCityKeys.has(idKey) && !matchedDbCityKeys.has(nameKey)) {
      matchedDbCityKeys.add(slugKey);
      matchedDbCityKeys.add(idKey);
      matchedDbCityKeys.add(nameKey);

      const latestMeasurement = latestRiverLevelsMap.get(String(dbCity.id));
      const thresholds = getCityThresholds(dbCity);
      const normal_level = thresholds.normal;
      const attention_level = thresholds.attention;
      const alert_level = thresholds.alert;
      const flood_level = thresholds.flood;

      const rawLevel = latestMeasurement?.level ?? dbCity.current_level;
      const current_level = typeof rawLevel === 'number' && !isNaN(rawLevel) ? rawLevel : (Number(rawLevel) || 3.0);
      const rawRate = latestMeasurement?.rate_of_change ?? dbCity.rate_of_change;
      const rate_of_change = typeof rawRate === 'number' && !isNaN(rawRate) ? rawRate : (Number(rawRate) || 0);
      const trend = (latestMeasurement?.trend || dbCity.trend || 'estavel') as LevelTrend;
      const measuredRaw = dbCity.measured_at ?? (dbCity.reading_time_confirmed === false ? null : (latestMeasurement?.recorded_at || null));
      const checkedRaw = dbCity.checked_at ?? dbCity.updated_at ?? null;
      const check = checkInfo({ checked_at: checkedRaw, measured_at: measuredRaw });
      const rawLastUpdated = checkedRaw;
      const status_level = calculateStatusLevel(current_level, { normal: normal_level, attention: attention_level, alert: alert_level, flood: flood_level }, trend, rate_of_change);

      const cityImage = getBestImage(dbCity.image, dbCity.image_url, 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=1200&q=80');
      const cityCameraImage = getBestImage(dbCity.camera_image, dbCity.camera_image_url, cityImage);

      mergedCities.push({
        id: String(dbCity.id),
        name: dbCity.name || 'Nova Estação',
        slug: dbCity.slug || String(dbCity.id),
        river: dbCity.river || 'Rio Taquari',
        basin: dbCity.basin || 'taquari',
        description: dbCity.description || 'Estação de monitoramento hidrológico.',
        image: cityImage,
        camera_image: cityCameraImage,
        camera_url: dbCity.camera_url || '',
        latitude: Number(dbCity.latitude) || -29.4678,
        longitude: Number(dbCity.longitude) || -51.9614,
        active: dbCity.active !== false,
        ordem: 100 + extraCount,
        station_id: dbCity.station_id,
        current_level,
        rate_of_change,
        trend,
        status_level,
        last_updated: check.label,
        updated_at: rawLastUpdated,
        checked_at: checkedRaw,
        measured_at: measuredRaw,
        measure_line: check.measureLine,
        check_stale: check.stale,
        reading_source: dbCity.reading_source,
        reading_fallback: dbCity.reading_fallback,
        reading_time_confirmed: dbCity.reading_time_confirmed,
        shared_gauge: dbCity.shared_gauge,
        normal_level,
        attention_level,
        alert_level,
        flood_level
      });
      extraCount++;
    }
  }

  return mergedCities;
}

/**
 * Busca consolidada (Bootstrap) de todos os dados essenciais da página inicial em 1 única chamada.
 * Utiliza o endpoint /api/telemetry com fallback transparente para o Supabase.
 */
/**
 * Época dos dados no servidor (muda quando algum cache do servidor ganha conteúdo novo). Resposta de ~30 bytes, sem cache e sem consulta ao banco.
 * Devolve null se o servidor não respondeu (a atualização cai para a busca completa, que trata a falha).
 */
export async function fetchServerEpoch(): Promise<string | null> {
  try {
    const res = await fetch('/api/epoch', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.epoch === 'string' ? data.epoch : null;
  } catch {
    return null;
  }
}

/** Há dados do servidor em memória (a primeira carga já aconteceu)? */
export function hasBootstrapInMemory(): boolean {
  return !!cachedBootstrap && cachedBootstrap.source === 'server';
}

export async function fetchBootstrapData(
  forceRefresh = false,
  opts: { allowDirect?: boolean } = {}
): Promise<{
  cities: City[];
  news: NewsItem[];
  alerts: AlertItem[];
  sponsors: Sponsor[];
  source: BootstrapSource;
}> {
  const now = Date.now();
  if (!forceRefresh && cachedBootstrap && (now - cachedBootstrap.timestamp < CLIENT_CACHE_TTL)) {
    return cachedBootstrap;
  }
  // Várias telas pedindo ao mesmo tempo compartilham UMA busca
  if (bootstrapInflight) return bootstrapInflight;

  bootstrapInflight = (async (): Promise<BootstrapData> => {
    // 1. Servidor (cache do worker): única fonte dos visitantes
    try {
      // Busca forçada (a época do servidor mudou): o navegador revalida com If-None-Match; só recebe 304 se o conteúdo é o mesmo
      const res = await fetch('/api/telemetry', forceRefresh ? { cache: 'no-cache' } : undefined);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.cities)) {
          const built = buildBootstrapFromPayload(data, 'server');
          cachedBootstrap = built;
          writeBootstrapSnapshot(data);
          return built;
        }
      }
    } catch {
      // servidor indisponível: segue para o último dado válido
    }

    // 2. Servidor falhou: mantém o último dado válido (memória ou guardado neste navegador). A cópia devolvida NÃO se declara
    // 'server': assim a tela marca "offline", a agenda de atualização usa o recuo por falha e a hora exibida continua sendo a da última
    // medição real (antes, a falha era mascarada como sucesso e a atualização automática não se recuperava com o recuo correto).
    if (cachedBootstrap) return { ...cachedBootstrap, source: 'snapshot' as BootstrapSource };

    // 3. Painel administrativo (autenticado): pode consultar o banco direto, como antes
    if (opts.allowDirect) {
      let [cities, news, alerts] = await Promise.all([
        fetchCitiesDirect(),
        fetchNewsDirect(),
        fetchAlertsDirect()
      ]);
      if (!news || news.length === 0) news = localStore.getNews();
      if (!alerts || alerts.length === 0) alerts = localStore.getAlerts();
      cachedBootstrap = { cities, news, alerts, sponsors: [], source: 'server', timestamp: Date.now() };
      return cachedBootstrap;
    }

    const snap = readBootstrapSnapshot();
    if (snap) {
      // tenta o servidor de novo em ~5 s
      cachedBootstrap = { ...buildBootstrapFromPayload(snap, 'snapshot'), timestamp: Date.now() - CLIENT_CACHE_TTL + 5000 };
      return cachedBootstrap;
    }

    // 4. Nunca houve resposta: catálogo local (sem consulta de rede)
    cachedBootstrap = {
      cities: mergeDbCitiesWithCatalog([]),
      news: localStore.getNews(),
      alerts: localStore.getAlerts(),
      sponsors: localStore.getSponsors(true),
      source: 'fallback',
      timestamp: Date.now() - CLIENT_CACHE_TTL + 5000
    };
    return cachedBootstrap;
  })().finally(() => {
    bootstrapInflight = null;
  });

  return bootstrapInflight;
}

function buildBootstrapFromPayload(data: any, source: BootstrapSource): BootstrapData {
  const cities = mergeDbCitiesWithCatalog(data.cities);
  let news = (data.news || []) as NewsItem[];
  let alerts = (data.alerts || []) as AlertItem[];
  if (!news || news.length === 0) news = localStore.getNews();
  if (!alerts || alerts.length === 0) alerts = localStore.getAlerts();
  const sponsors = (Array.isArray(data.sponsors) ? data.sponsors : []) as Sponsor[];
  return { cities, news, alerts, sponsors, source, timestamp: Date.now() };
}

// Último dado válido do servidor, guardado neste navegador: se o servidor ou o banco cair, o site continua
// mostrando o que tinha (inclusive ao recarregar a página).
function writeBootstrapSnapshot(data: any): void {
  try {
    if (typeof window === 'undefined') return;
    localStorage.setItem(BOOTSTRAP_SNAPSHOT_KEY, JSON.stringify({ cities: data.cities, news: data.news, alerts: data.alerts, sponsors: data.sponsors, savedAt: Date.now() }));
  } catch {
    /* sem espaço ou bloqueado: segue só com a memória */
  }
}

function readBootstrapSnapshot(): any | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = localStorage.getItem(BOOTSTRAP_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.cities) && parsed.cities.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchCities(): Promise<City[]> {
  // Usado pelo painel administrativo e por rotinas internas: pode consultar o banco direto se o servidor falhar
  const bootstrap = await fetchBootstrapData(false, { allowDirect: true });
  return bootstrap.cities;
}

/** Cidades para as telas públicas: só o servidor (nunca o banco direto). */
export async function fetchCitiesPublic(): Promise<City[]> {
  const bootstrap = await fetchBootstrapData();
  return bootstrap.cities;
}

export async function fetchCitiesDirect(): Promise<City[]> {
  let dbCities: any[] = [];
  let latestRiverLevelsMap = new Map<string, any>();

  if (isSupabaseConfigured && supabase) {
    try {
      const { data: cData, error: cError } = await supabase
        .from('cities')
        .select('*')
        .order('ordem', { ascending: true });

      if (!cError && cData) {
        dbCities = cData;
      }

      const { data: rData, error: rError } = await supabase
        .from('river_levels')
        .select('*')
        .order('recorded_at', { ascending: false })
        .limit(300);

      if (!rError && rData && rData.length > 0) {
        for (const row of rData) {
          if (row.city_id && !latestRiverLevelsMap.has(String(row.city_id))) {
            latestRiverLevelsMap.set(String(row.city_id), row);
          }
        }
      }
    } catch (e) {
      console.warn('Supabase fetchCities failed, falling back to catalog merge:', e);
    }
  }

  return mergeDbCitiesWithCatalog(dbCities, latestRiverLevelsMap);
}

// ==========================================
// WEATHER QUERIES (chuva, umidade do solo, condições atuais)
// ==========================================
export interface WeatherReadingRow {
  city_id: string;
  recorded_at: string;
  precipitation_mm: number | null;
  rain_1h_mm: number | null;
  rain_6h_mm: number | null;
  rain_24h_mm: number | null;
  rain_72h_mm: number | null;
  rain_7d_mm: number | null;
  soil_moisture_0_1cm: number | null;
  soil_moisture_1_3cm: number | null;
  soil_moisture_3_9cm: number | null;
  soil_moisture_9_27cm: number | null;
  temperature: number | null;
  humidity: number | null;
  apparent_temperature: number | null;
  dew_point: number | null;
  pressure_msl: number | null;
  wind_speed: number | null;
  wind_direction: number | null;
  wind_gusts: number | null;
  uv_index: number | null;
  solar_radiation: number | null;
  visibility_m: number | null;
  source?: string | null; // 'open-meteo' (modelo) ou 'open-meteo+ana' (chuva medida em pluviômetro da ANA)
  created_at: string;
}

export interface RiverLevelPoint {
  level: number;
  recorded_at: string;
}

// Leituras cruas e recentes (alta resolução, sem agregação por hora) para cálculos locais,
// como extrapolação de tendência. Diferente de fetchCityHistory, que agrega para exibir no gráfico.
export async function fetchRecentRiverLevels(cityId: string, hours: number = 4): Promise<RiverLevelPoint[]> {
  if (!cityId) return [];
  // Pelo servidor (série de 6 h em cache), sem consultar o banco
  const rows = await fetchSeriesRows(cityId, '6h', '');
  if (!rows) return [];
  const since = Date.now() - hours * 60 * 60 * 1000;
  return rows
    .filter((r: any) => Date.parse(r.recorded_at) >= since)
    .slice(-200)
    .map((r: any) => ({ level: Number(r.level), recorded_at: r.recorded_at }));
}

// ==========================================
// BARRAGENS / RESERVATÓRIOS (vazão) — schema pronto (migration 027), sem coletor automático
// ainda: não há fonte pública em tempo real localizada para a bacia. Uso previsto: Centro de
// Análises, quando os dados forem alimentados (manualmente pelo admin ou por um coletor futuro).
// ==========================================
export interface DamRow {
  id: string;
  name: string;
  river: string;
  operator: string | null;
  dam_type: 'fio_dagua' | 'acumulacao' | string;
  installed_capacity_mw: number | null;
  nearest_downstream_city_id: string | null;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
  notes: string | null;
}

export interface DamReadingRow {
  id: string;
  dam_id: string;
  recorded_at: string;
  inflow_m3s: number | null;
  outflow_m3s: number | null;
  reservoir_level_m: number | null;
  spillway_open: boolean | null;
  source: string | null;
}

export async function fetchDams(): Promise<DamRow[]> {
  if (!isSupabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase.from('dams').select('*').eq('active', true);
    if (error || !data) return [];
    return data as DamRow[];
  } catch (e) {
    console.warn('fetchDams failed:', e);
    return [];
  }
}

export async function fetchLatestDamReading(damId: string): Promise<DamReadingRow | null> {
  if (!damId || !isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from('dam_readings')
      .select('*')
      .eq('dam_id', damId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return data as DamReadingRow;
  } catch (e) {
    console.warn('fetchLatestDamReading failed:', e);
    return null;
  }
}

export async function fetchLatestWeatherReading(cityId: string): Promise<WeatherReadingRow | null> {
  if (!cityId) return null;
  // Pelo servidor (cache do clima), sem consultar o banco
  const bundle = await fetchWeatherBundle(cityId);
  return (bundle?.reading as WeatherReadingRow | null) ?? null;
}

export interface WeatherForecastRow {
  city_id: string;
  forecast_for: string;
  issued_at: string;
  precipitation_mm: number | null;
  precipitation_probability: number | null;
  temperature_2m: number | null;
}

// Pacote do clima servido pelo cache do worker (/api/weather): 1 requisição HTTP, 0 consultas ao Supabase
export interface WeatherBundle {
  cityId: string;
  cachedAt: string;
  reading: WeatherReadingRow | null;
  forecast: WeatherForecastRow[];
  headwaters: { stations: number; measured: number; r24: number | null; r72: number | null; f72: number | null } | null;
}
// Previsão por modelo (europeu, alemão, americano), servida pelo worker (/api/weather-models)
export interface WeatherModelsBundle {
  cityId: string;
  updatedAt: string;
  models: Record<string, { mm72: number | null; days: { date: string; mm: number }[] }>;
  headwaters: Record<string, { mm72: number | null }> | null;
  stations: number;
  ranking: { evaluatedPairs: number; evaluatedDays: number; windowDays: number; mae: Record<string, number | null>; best: string | null } | null;
}
/** null se o endpoint não existir, ainda não tiver dados ou falhar: o site simplesmente não mostra os modelos. */
const lastGoodModels = new Map<string, WeatherModelsBundle>();
/** null se o endpoint não existir, ainda não tiver dados ou falhar: o site simplesmente não mostra os modelos. */
export async function fetchWeatherModels(cityId: string, headwaterIds: string[] = []): Promise<WeatherModelsBundle | null> {
  if (!cityId) return null;
  const url = `/api/weather-models?city=${encodeURIComponent(cityId)}${headwaterIds.length ? `&hw=${headwaterIds.map(encodeURIComponent).join(',')}` : ''}`;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return lastGoodModels.get(url) ?? null;
    const data = await res.json();
    if (data && data.cityId && data.models) {
      lastGoodModels.set(url, data as WeatherModelsBundle);
      return data as WeatherModelsBundle;
    }
    return lastGoodModels.get(url) ?? null;
  } catch {
    return lastGoodModels.get(url) ?? null;
  }
}
const WEATHER_BUNDLE_MEMO_MS = 20_000;
const weatherBundleMemo = new Map<string, { at: number; promise: Promise<WeatherBundle | null> }>();

/** Devolve null se o endpoint não existir/falhar; quem chama volta para a consulta direta ao Supabase. */
const lastGoodBundles = new Map<string, WeatherBundle>();

/** Devolve o último pacote válido se o servidor falhar; null só se nunca houve resposta. */
export function fetchWeatherBundle(cityId: string, headwaterIds: string[] = []): Promise<WeatherBundle | null> {
  if (!cityId) return Promise.resolve(null);
  const url = `/api/weather?city=${encodeURIComponent(cityId)}${headwaterIds.length ? `&hw=${headwaterIds.map(encodeURIComponent).join(',')}` : ''}`;
  const hit = weatherBundleMemo.get(url);
  if (hit && Date.now() - hit.at < WEATHER_BUNDLE_MEMO_MS) return hit.promise;

  let failed = false;
  const promise = (async () => {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const data = await res.json();
        if (data && data.cityId) {
          lastGoodBundles.set(url, data as WeatherBundle);
          return data as WeatherBundle;
        }
      }
    } catch {
      /* cai no último pacote válido */
    }
    failed = true;
    return lastGoodBundles.get(url) ?? null;
  })();
  weatherBundleMemo.set(url, { at: Date.now(), promise });
  // Falha: não fica em memória, para tentar de novo na próxima chamada
  promise.then(() => {
    if (failed) weatherBundleMemo.delete(url);
  });
  return promise;
}

export async function fetchWeatherForecast(cityId: string, limit: number = 120): Promise<WeatherForecastRow[]> {
  if (!cityId) return [];
  // O pacote do servidor traz a previsão a partir de 6 h atrás, em ordem cronológica (mesma janela de antes)
  const bundle = await fetchWeatherBundle(cityId);
  return (bundle?.forecast ?? []).slice(0, limit);
}

const weatherSeriesMemo = new Map<string, { at: number; rows: WeatherReadingRow[] }>();

export async function fetchWeatherHistory(cityId: string, limit: number = 24): Promise<WeatherReadingRow[]> {
  if (!cityId) return [];
  const key = `${cityId}_${limit}`;
  const hit = weatherSeriesMemo.get(key);
  if (hit && Date.now() - hit.at < WEATHER_BUNDLE_MEMO_MS) return hit.rows;
  try {
    const res = await fetch(`/api/weather-series?cityId=${encodeURIComponent(cityId)}&limit=${limit}`);
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      const rows = await res.json();
      if (Array.isArray(rows)) {
        weatherSeriesMemo.set(key, { at: Date.now(), rows: rows as WeatherReadingRow[] });
        return rows as WeatherReadingRow[];
      }
    }
  } catch {
    /* servidor indisponível: último dado válido abaixo */
  }
  return hit?.rows ?? [];
}


export async function saveCity(cityData: Partial<City>): Promise<City> {
  invalidateClientCache();
  let updatedCity: City | null = null;
  const imageUrl = cityData.image || (cityData as any).image_url || '';
  const cameraImageUrl = cityData.camera_image || (cityData as any).camera_image_url || '';

  if (isSupabaseConfigured && supabase) {
    const baseFields: Record<string, any> = {
      name: cityData.name,
      slug: cityData.slug,
      river: cityData.river,
      basin: cityData.basin,
      // current_level NÃO é gravado aqui: o nível vem só das leituras do coletor (o valor do formulário pode estar velho)
      camera_url: cityData.camera_url,
      description: cityData.description,
      ordem: cityData.ordem,
      active: cityData.active,
      updated_at: new Date().toISOString()
    };

    // Clean undefined properties
    Object.keys(baseFields).forEach(k => {
      if (baseFields[k] === undefined) delete baseFields[k];
    });

    const updateViaPayload = async (payloadToUse: any) => {
      let res: any = null;

      // 1. Try by slug
      if (cityData.slug) {
        res = await supabase
          .from('cities')
          .update(payloadToUse)
          .eq('slug', cityData.slug)
          .select()
          .maybeSingle();
      }

      // 2. Try by id if no success
      if ((!res || res.error || !res.data) && cityData.id) {
        res = await supabase
          .from('cities')
          .update(payloadToUse)
          .eq('id', cityData.id)
          .select()
          .maybeSingle();
      }

      // 3. Try by name if no success
      if ((!res || res.error || !res.data) && cityData.name) {
        res = await supabase
          .from('cities')
          .update(payloadToUse)
          .eq('name', cityData.name)
          .select()
          .maybeSingle();
      }

      return res;
    };

    // Attempt 1: both image and image_url, camera_image and camera_image_url
    let p1: any = { ...baseFields };
    if (imageUrl) {
      p1.image = imageUrl;
      p1.image_url = imageUrl;
    }
    if (cameraImageUrl) {
      p1.camera_image = cameraImageUrl;
      p1.camera_image_url = cameraImageUrl;
    }

    let result = await updateViaPayload(p1);

    // Attempt 2: if error due to column mismatch, retry with image only
    if (result?.error && (result.error.code === 'PGRST204' || result.error.message?.includes('column'))) {
      let p2: any = { ...baseFields };
      if (imageUrl) p2.image = imageUrl;
      if (cameraImageUrl) p2.camera_image = cameraImageUrl;
      result = await updateViaPayload(p2);

      // Attempt 3: if image failed, retry with image_url
      if (result?.error) {
        let p3: any = { ...baseFields };
        if (imageUrl) p3.image_url = imageUrl;
        if (cameraImageUrl) p3.camera_image_url = cameraImageUrl;
        result = await updateViaPayload(p3);
      }
    }

    // Attempt 3: if update returned no data (row doesn't exist in Supabase yet), insert/upsert row
    if (!result?.data && !result?.error) {
      let pInsert: any = { ...p1 };
      if (!pInsert.slug && cityData.name) {
        pInsert.slug = cityData.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
      }
      let upsertRes = await supabase
        .from('cities')
        .upsert(pInsert, { onConflict: 'slug' })
        .select()
        .maybeSingle();

      if (upsertRes?.error && (upsertRes.error.code === 'PGRST204' || upsertRes.error.message?.includes('column'))) {
        let pInsert2: any = { ...p1 };
        delete pInsert2.image_url;
        delete pInsert2.camera_image_url;
        upsertRes = await supabase
          .from('cities')
          .upsert(pInsert2, { onConflict: 'slug' })
          .select()
          .maybeSingle();
      }

      if (upsertRes?.data) {
        result = upsertRes;
      }
    }

    if (result?.data) {
      const data = result.data;
      updatedCity = {
        ...data,
        id: String(data.id || cityData.id || cityData.slug),
        image: getBestImage(data.image, data.image_url, imageUrl),
        camera_image: getBestImage(data.camera_image, data.camera_image_url, cameraImageUrl)
      } as City;

      // Salvar cadastro NÃO gera leitura: gravar aqui o nível do formulário criava uma medição falsa (sem estação nem fonte)
      // que aparecia como a mais recente da cidade.
    } else if (result?.error) {
      console.warn('Supabase city update failed, falling back to localStore:', result.error);
    }
  }

  // Fallback to localStore update/addition
  const targetId = cityData.id || cityData.slug || 'lajeado';
  try {
    updatedCity = localStore.updateCity(targetId, {
      ...cityData,
      image: imageUrl || cityData.image,
      camera_image: cameraImageUrl || cityData.camera_image
    });
  } catch (e) {
    try {
      updatedCity = localStore.addCity({
        name: cityData.name || 'Nova Cidade',
        slug: cityData.slug || 'nova-cidade',
        river: cityData.river || 'Taquari',
        basin: cityData.basin || 'taquari',
        current_level: cityData.current_level || 3.0,
        rate_of_change: cityData.rate_of_change || 0,
        trend: cityData.trend || 'estavel',
        status_level: cityData.status_level || 'normal',
        last_updated: cityData.last_updated || 'Agora',
        normal_level: cityData.normal_level || 3.0,
        attention_level: cityData.attention_level || 6.0,
        alert_level: cityData.alert_level || 8.5,
        flood_level: cityData.flood_level || 11.0,
        image: imageUrl,
        camera_image: cameraImageUrl,
        camera_url: cityData.camera_url || '',
        description: cityData.description || '',
        latitude: cityData.latitude || -29.4678,
        longitude: cityData.longitude || -51.9614,
        active: cityData.active !== false,
        ordem: cityData.ordem || 1
      });
    } catch (_) {
      updatedCity = {
        id: targetId,
        name: cityData.name || 'Cidade',
        slug: cityData.slug || targetId,
        river: cityData.river || 'Taquari',
        basin: cityData.basin || 'taquari',
        current_level: cityData.current_level || 3.0,
        rate_of_change: cityData.rate_of_change || 0,
        trend: cityData.trend || 'estavel',
        status_level: cityData.status_level || 'normal',
        last_updated: cityData.last_updated || 'Agora',
        normal_level: cityData.normal_level || 3.0,
        attention_level: cityData.attention_level || 6.0,
        alert_level: cityData.alert_level || 8.5,
        flood_level: cityData.flood_level || 11.0,
        image: imageUrl,
        camera_image: cameraImageUrl,
        camera_url: cityData.camera_url || '',
        description: cityData.description || '',
        latitude: cityData.latitude || -29.4678,
        longitude: cityData.longitude || -51.9614,
        active: cityData.active !== false,
        ordem: cityData.ordem || 1
      };
    }
  }

  // Ensure LocalStore is also updated in case of fallback or offline cache
  if (updatedCity && updatedCity.id) {
    try {
      localStore.updateCity(updatedCity.id, updatedCity);
    } catch (_) {
      try { localStore.addCity(updatedCity); } catch (e) {}
    }
  }

  if (typeof updatedCity.current_level === 'number' && updatedCity.current_level > 0) {
    try {
      await processHydrologicalMeasurement(updatedCity.slug || updatedCity.name, updatedCity.current_level);
    } catch (e) {
      console.warn('Erro ao processar evento de medição para alerta:', e);
    }
  }

  return updatedCity;
}

export async function deleteCity(cityId: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await supabase.from('cities').delete().eq('id', cityId);
  }
  localStore.deleteCity(cityId);
}


// ==========================================
// DADOS PÚBLICOS DO SITE (somente pelo servidor)
// Patrocinadores, câmeras, configurações e layout das páginas chegam pelo cache do servidor
// (/api/telemetry e /api/site-config). O navegador do visitante não consulta o Supabase.
// ==========================================
const SITE_CONFIG_KEY = 'taquari_site_config';
let siteConfigMemo: { at: number; promise: Promise<any | null> } | null = null;

async function fetchSiteConfig(): Promise<any | null> {
  if (siteConfigMemo && Date.now() - siteConfigMemo.at < 60_000) return siteConfigMemo.promise;
  const promise = (async () => {
    try {
      const res = await fetch('/api/site-config');
      if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
        const json = await res.json();
        if (json && typeof json === 'object' && Array.isArray(json.layout)) {
          try { localStorage.setItem(SITE_CONFIG_KEY, JSON.stringify(json)); } catch { /* sem espaço */ }
          return json;
        }
      }
    } catch {
      /* servidor indisponível: último dado válido guardado neste navegador */
    }
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem(SITE_CONFIG_KEY) : null;
      if (raw) return JSON.parse(raw);
    } catch { /* ignora */ }
    return null;
  })();
  siteConfigMemo = { at: Date.now(), promise };
  promise.then((v) => { if (!v) siteConfigMemo = null; });
  return promise;
}

export async function fetchSponsorsPublic(): Promise<Sponsor[]> {
  const boot = await fetchBootstrapData();
  if (boot.source === 'fallback') return localStore.getSponsors(true);
  return (boot.sponsors || [])
    .filter((sp) => sp.active)
    .sort((x, y) => (Number(x.display_order) || 0) - (Number(y.display_order) || 0));
}

export async function fetchSiteSettingsPublic(): Promise<SiteSettings> {
  const cfg = await fetchSiteConfig();
  if (cfg?.site_settings) {
    const settings = buildSiteSettings(cfg.site_settings);
    if (typeof window !== 'undefined') {
      try { localStorage.setItem('taquari_site_settings', JSON.stringify(settings)); } catch { /* ignora */ }
    }
    return settings;
  }
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('taquari_site_settings');
      if (saved) return { ...DEFAULT_SITE_SETTINGS, ...JSON.parse(saved) };
    } catch { /* ignora */ }
  }
  return { ...DEFAULT_SITE_SETTINGS };
}

export async function fetchPageLayoutConfigsPublic(): Promise<PageLayoutConfig[]> {
  const cfg = await fetchSiteConfig();
  return resolveLayoutConfigs(Array.isArray(cfg?.layout) ? cfg.layout : []);
}

export async function fetchCamerasPublic(citySlug?: string): Promise<CityCamera[]> {
  const cfg = await fetchSiteConfig();
  let cams: CityCamera[] = Array.isArray(cfg?.cameras) ? cfg.cameras : [];
  if (citySlug && citySlug !== 'all') {
    const norm = normalizeCitySlug(citySlug);
    cams = cams.filter((c) => c.city_slug === citySlug || c.city_slug === norm);
  }
  return mergeCamerasWithLocal(cams, citySlug);
}

export async function fetchCamerasByCityPublic(citySlug: string): Promise<CityCamera[]> {
  if (!citySlug) return [];
  const cfg = await fetchSiteConfig();
  const norm = normalizeCitySlug(citySlug);
  const clean = citySlug.replace(/-/g, '').toLowerCase();
  const cams: CityCamera[] = (Array.isArray(cfg?.cameras) ? cfg.cameras : [])
    .filter((c: CityCamera) => (c.city_slug === citySlug || c.city_slug === clean || c.city_slug === norm) && c.ativo === true)
    .sort((x: CityCamera, y: CityCamera) => (Number(x.ordem_exibicao) || 0) - (Number(y.ordem_exibicao) || 0));
  return cams.length > 0 ? cams : localStore.getCamerasByCity(citySlug);
}

// ==========================================
// SPONSORS QUERY & MUTATIONS
// ==========================================
export async function fetchSponsors(all: boolean = false): Promise<Sponsor[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('sponsors').select('*').order('display_order', { ascending: true });
      if (!all) {
        query = query.eq('active', true);
      }
      const { data, error } = await query;
      if (!error && data) {
        return data as Sponsor[];
      }
    } catch (e) {
      console.warn('Supabase fetchSponsors failed, falling back to localStore:', e);
    }
  }
  return localStore.getSponsors(!all);
}

export async function saveSponsor(sponsorData: Partial<Sponsor>): Promise<Sponsor> {
  if (isSupabaseConfigured && supabase) {
    if (sponsorData.id && !sponsorData.id.startsWith('sponsor-')) {
      const { data, error } = await supabase
        .from('sponsors')
        .update({ ...sponsorData, updated_at: new Date().toISOString() })
        .eq('id', sponsorData.id)
        .select()
        .single();
      if (!error && data) return data as Sponsor;
    } else {
      const { id, ...toInsert } = sponsorData;
      const { data, error } = await supabase
        .from('sponsors')
        .insert(toInsert)
        .select()
        .single();
      if (!error && data) return data as Sponsor;
    }
  }

  if (sponsorData.id) {
    return localStore.updateSponsor(sponsorData.id, sponsorData);
  }
  return localStore.addSponsor(sponsorData as any);
}

export async function deleteSponsor(sponsorId: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await supabase.from('sponsors').delete().eq('id', sponsorId);
  }
  localStore.deleteSponsor(sponsorId);
}

// ==========================================
// CAMERAS QUERY & MUTATIONS
// ==========================================
export async function fetchCamerasByCity(citySlug: string): Promise<CityCamera[]> {
  if (!citySlug) return [];
  const normSlug = normalizeCitySlug(citySlug);
  if (isSupabaseConfigured && supabase) {
    try {
      const cleanSlug = citySlug.replace(/-/g, '').toLowerCase();
      const { data, error } = await supabase
        .from('city_cameras')
        .select('*')
        .or(`city_slug.eq.${citySlug},city_slug.eq.${cleanSlug},city_slug.eq.${normSlug}`)
        .eq('ativo', true)
        .order('ordem_exibicao', { ascending: true });
      if (!error && data && data.length > 0) return data as CityCamera[];
    } catch (e) {
      console.warn('Supabase fetchCamerasByCity failed:', e);
    }
  }
  return localStore.getCamerasByCity(citySlug);
}

export async function fetchCameras(citySlug?: string): Promise<CityCamera[]> {
  let supabaseCams: CityCamera[] = [];
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('city_cameras').select('*').order('ordem_exibicao', { ascending: true });
      if (citySlug && citySlug !== 'all') {
        const normSlug = normalizeCitySlug(citySlug);
        query = query.or(`city_slug.eq.${citySlug},city_slug.eq.${normSlug}`);
      }
      const { data, error } = await query;
      if (!error && data) {
        supabaseCams = data as CityCamera[];
      }
    } catch (e) {
      console.warn('Supabase fetchCameras failed:', e);
    }
  }

  return mergeCamerasWithLocal(supabaseCams, citySlug);
}

function mergeCamerasWithLocal(supabaseCams: CityCamera[], citySlug?: string): CityCamera[] {
  const localCams = localStore.getAllCamerasAdmin(citySlug);
  if (supabaseCams.length === 0) {
    return localCams;
  }

  // Merge default localStore cameras that might be absent in remote DB
  const supabaseIds = new Set(supabaseCams.map((c) => c.id));
  const supabaseNormSlugs = new Set(supabaseCams.map((c) => normalizeCitySlug(c.city_slug)));

  const merged = [...supabaseCams];
  localCams.forEach((lc) => {
    if (!supabaseIds.has(lc.id) && !supabaseNormSlugs.has(normalizeCitySlug(lc.city_slug))) {
      merged.push(lc);
    }
  });
  return merged;
}

export async function saveCamera(cameraData: Partial<CityCamera>): Promise<CityCamera> {
  const payload = {
    city_slug: cameraData.city_slug || 'lajeado',
    nome: cameraData.nome || 'Nova Câmera',
    descricao: cameraData.descricao || '',
    url_stream: cameraData.url_stream || '',
    url_thumbnail: cameraData.url_thumbnail || '',
    tipo: cameraData.tipo || 'YouTube',
    localizacao: cameraData.localizacao || '',
    latitude: cameraData.latitude !== undefined ? cameraData.latitude : null,
    longitude: cameraData.longitude !== undefined ? cameraData.longitude : null,
    ordem_exibicao: Number(cameraData.ordem_exibicao) || 1,
    ativo: cameraData.ativo ?? true,
    atualizado_em: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabase) {
    try {
      if (cameraData.id) {
        const { data, error } = await supabase
          .from('city_cameras')
          .update(payload)
          .eq('id', cameraData.id)
          .select()
          .single();
        if (!error && data) {
          localStore.updateCamera(cameraData.id, data as CityCamera);
          return data as CityCamera;
        }
      } else {
        const { data, error } = await supabase
          .from('city_cameras')
          .insert({ ...payload, criado_em: new Date().toISOString() })
          .select()
          .single();
        if (!error && data) {
          localStore.addCamera(data as CityCamera);
          return data as CityCamera;
        }
      }
    } catch (e) {
      console.warn('Supabase saveCamera exception:', e);
    }
  }

  if (cameraData.id) {
    return localStore.updateCamera(cameraData.id, cameraData);
  }
  return localStore.addCamera(payload as any);
}

export async function deleteCamera(cameraId: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('city_cameras').delete().eq('id', cameraId);
    } catch (e) {
      console.warn('Supabase deleteCamera exception:', e);
    }
  }
  localStore.deleteCamera(cameraId);
}

// ==========================================
// NEWS QUERY & MUTATIONS
// ==========================================
export async function fetchNews(): Promise<NewsItem[]> {
  const bootstrap = await fetchBootstrapData(false, { allowDirect: true });
  return bootstrap.news;
}

export async function fetchNewsDirect(): Promise<NewsItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('news')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        return data as NewsItem[];
      }
    } catch (e) {
      console.warn('Supabase fetchNews failed, using localStore:', e);
    }
  }
  return localStore.getNews();
}

export async function saveNews(newsData: Partial<NewsItem>): Promise<NewsItem> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    if (newsData.id && !newsData.id.startsWith('news-')) {
      const { data, error } = await supabase
        .from('news')
        .update(newsData)
        .eq('id', newsData.id)
        .select()
        .single();
      if (!error && data) return data as NewsItem;
    } else {
      const { id, ...toInsert } = newsData;
      const { data, error } = await supabase
        .from('news')
        .insert(toInsert)
        .select()
        .single();
      if (!error && data) return data as NewsItem;
    }
  }
  return localStore.addNews(newsData as any);
}

export async function deleteNews(newsId: string): Promise<void> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    await supabase.from('news').delete().eq('id', newsId);
  }
  localStore.deleteNews(newsId);
}

// ==========================================
// NEWS SOURCES QUERY & MUTATIONS
// ==========================================
export async function fetchNewsSources(): Promise<NewsSource[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('news_sources')
        .select('*')
        .order('nome', { ascending: true });
      if (!error && data) {
        return data as NewsSource[];
      }
    } catch (e) {
      console.warn('Supabase fetchNewsSources error:', e);
    }
  }
  return localStore.getNewsSources();
}

export async function saveNewsSource(sourceData: Partial<NewsSource>): Promise<NewsSource> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    try {
      if (sourceData.id && !sourceData.id.startsWith('src-')) {
        const { data, error } = await supabase
          .from('news_sources')
          .update({
            nome: sourceData.nome,
            descricao: sourceData.descricao,
            url: sourceData.url,
            tipo: sourceData.tipo,
            ativo: sourceData.ativo,
            frequencia: sourceData.frequencia,
            horarios_configurados: sourceData.horarios_configurados,
            atualizado_em: new Date().toISOString()
          })
          .eq('id', sourceData.id)
          .select()
          .single();
        if (!error && data) return data as NewsSource;
      } else {
        const { id, ...toInsert } = sourceData;
        const { data, error } = await supabase
          .from('news_sources')
          .insert({
            nome: toInsert.nome,
            descricao: toInsert.descricao,
            url: toInsert.url,
            tipo: toInsert.tipo || 'rss',
            ativo: toInsert.ativo !== false,
            frequencia: toInsert.frequencia || 'hourly',
            horarios_configurados: toInsert.horarios_configurados || {},
          })
          .select()
          .single();
        if (!error && data) return data as NewsSource;
      }
    } catch (e) {
      console.warn('Supabase saveNewsSource exception:', e);
    }
  }
  return localStore.saveNewsSource(sourceData);
}

export async function deleteNewsSource(sourceId: string): Promise<void> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('news_sources').delete().eq('id', sourceId);
    } catch (e) {
      console.warn('Supabase deleteNewsSource exception:', e);
    }
  }
  localStore.deleteNewsSource(sourceId);
}

export async function toggleNewsSourceActive(sourceId: string, ativo: boolean): Promise<void> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase
        .from('news_sources')
        .update({ ativo, atualizado_em: new Date().toISOString() })
        .eq('id', sourceId);
    } catch (e) {
      console.warn('Supabase toggleNewsSourceActive error:', e);
    }
  }
  localStore.saveNewsSource({ id: sourceId, ativo });
}

export async function triggerNewsCollectorNow(sourceId?: string): Promise<{ success: boolean; newArticlesCount: number; message?: string }> {
  invalidateClientCache();
  try {
    const url = sourceId ? `/api/news/collect?sourceId=${encodeURIComponent(sourceId)}` : '/api/news/collect';
    const headers: Record<string, string> = {};
    if (isSupabaseConfigured && supabase) {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(url, { method: 'GET', headers });
    if (res.ok) {
      const data = await res.json();
      return {
        success: data.success !== false,
        newArticlesCount: data.newArticlesCount || 0,
        message: data.newArticlesCount > 0
          ? `${data.newArticlesCount} nova(s) notícia(s) coletada(s) com sucesso!`
          : 'Nenhuma nova notícia encontrada no momento.'
      };
    }
    if (res.status === 401) {
      return { success: false, newArticlesCount: 0, message: 'Sessão expirada ou sem permissão. Entre novamente no painel.' };
    }
  } catch (e) {
    console.warn('Erro ao chamar /api/news/collect:', e);
  }
  return { success: true, newArticlesCount: 0, message: 'Verificação realizada com sucesso.' };
}

// ==========================================
// ALERTS QUERY & MUTATIONS
// ==========================================
export async function fetchAlerts(): Promise<AlertItem[]> {
  const bootstrap = await fetchBootstrapData(false, { allowDirect: true });
  return bootstrap.alerts;
}

export async function fetchAlertsDirect(): Promise<AlertItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('alerts')
        .select('*')
        .eq('active', true)
        .order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        return data as AlertItem[];
      }
    } catch (e) {
      console.warn('Supabase fetchAlerts failed, using localStore:', e);
    }
  }
  return localStore.getAlerts();
}

export async function saveAlert(alertData: Partial<AlertItem>): Promise<AlertItem> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    if (alertData.id && !alertData.id.startsWith('alert-')) {
      const { data, error } = await supabase
        .from('alerts')
        .update(alertData)
        .eq('id', alertData.id)
        .select()
        .single();
      if (!error && data) return data as AlertItem;
    } else {
      const { id, ...toInsert } = alertData;
      const { data, error } = await supabase
        .from('alerts')
        .insert(toInsert)
        .select()
        .single();
      if (!error && data) return data as AlertItem;
    }
  }
  return localStore.addAlert(alertData as any);
}

export async function deleteAlert(alertId: string): Promise<void> {
  invalidateClientCache();
  if (isSupabaseConfigured && supabase) {
    await supabase.from('alerts').delete().eq('id', alertId);
  }
  localStore.deleteAlert(alertId);
}

// ==========================================
// SYNC LOGS & AUDIT LOGS
// ==========================================
export async function fetchSyncLogs(): Promise<any[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('sync_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50);
      if (!error && data) return data;
    } catch (e) {
      console.warn('Supabase fetchSyncLogs error:', e);
    }
  }
  return [];
}

export async function fetchAuditLogs(): Promise<any[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (!error && data) return data;
    } catch (e) {
      console.warn('Supabase fetchAuditLogs error:', e);
    }
  }
  return localStore.getLogs();
}

export async function addAuditLog(action: string, entity: string, message: string, details?: any): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    try {
      const user = (await supabase.auth.getUser())?.data?.user;
      await supabase.from('audit_logs').insert({
        user_id: user?.id,
        user_email: user?.email || 'sistema',
        action,
        entity,
        message,
        details
      });
    } catch (e) {
      // Ignore
    }
  }
  localStore.addLog({
    level: 'info',
    service: entity,
    message: `[${action}] ${message}`,
    details
  });
}

// ==========================================
// SETTINGS
// ==========================================
export async function fetchSettings(): Promise<Record<string, any>> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.from('settings').select('*');
      if (!error && data) {
        const result: Record<string, any> = {};
        data.forEach((s) => {
          result[s.key] = s.value;
        });
        return result;
      }
    } catch (e) {
      console.warn('Supabase fetchSettings error:', e);
    }
  }
  return {
    site_name: 'Rio Taquari - Monitoramento Hidrológico',
    update_frequency_minutes: 5,
    official_source_url: 'https://niveldosrios.guerreirosdohumaita.com.br/',
    emergency_contacts: { defesa_civil: '199', bombeiros: '193', brigada: '190' }
  };
}

export async function saveSetting(key: string, value: any, description?: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await supabase.from('settings').upsert({ key, value, description, updated_at: new Date().toISOString() });
  }
}

// ==========================================
// SITE SETTINGS (GLOBAL SITE CONFIGURATION)
// ==========================================
export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  id: 'default',
  site_name: 'Nível Taquari',
  site_subtitle: 'Nível Rio Taquari - Monitoramento do Rio em Tempo Real',
  site_description: 'Acompanhe o Nível Taquari e o Nível Rio Taquari em tempo real. Plataforma de monitoramento dos rios da Bacia Taquari-Antas, com dados ambientais, meteorologia, alertas e informações do Vale do Taquari.',
  logo_url: null,
  favicon_url: null,
  about_badge: 'CENTRO DE OPERAÇÕES HIDROLÓGICAS',
  about_title: 'Portal Profissional de Monitoramento Hidrológico',
  about_text: 'Desenvolvido para oferecer previsibilidade, segurança e transparência em tempo real. Sincronizado a cada 5 minutos com dados da rede telemétrica oficial.',
  about_feature1_title: 'Sensores de Precisão Radar',
  about_feature1_text: 'Medição sem contato físico por micro-ondas com margem de erro de ±1cm e amostragem contínua.',
  about_feature2_title: 'Sincronização Supabase',
  about_feature2_text: 'Arquitetura desacoplada com tolerância a falhas, cache de alta performance e histórico auditável.',
  about_feature3_title: 'Alertas Automatizados',
  about_feature3_text: 'Emissão direta para prefeituras e órgãos de segurança comunitária assim que o nível atinge a cota de atenção.',
  centro_analises_public_mode: 'original',
  alertas_public_mode: 'original',
  updated_at: new Date().toISOString()
};

function buildSiteSettings(data: any): SiteSettings {
  return {
    ...DEFAULT_SITE_SETTINGS,
    ...data,
    site_name: data.site_name || DEFAULT_SITE_SETTINGS.site_name,
    site_subtitle: data.site_subtitle || DEFAULT_SITE_SETTINGS.site_subtitle,
    site_description: data.site_description || DEFAULT_SITE_SETTINGS.site_description,
    logo_url: data.logo_url || null,
    favicon_url: data.favicon_url || null,
    about_badge: data.about_badge || DEFAULT_SITE_SETTINGS.about_badge,
    about_title: data.about_title || DEFAULT_SITE_SETTINGS.about_title,
    about_text: data.about_text || DEFAULT_SITE_SETTINGS.about_text,
    about_feature1_title: data.about_feature1_title || DEFAULT_SITE_SETTINGS.about_feature1_title,
    about_feature1_text: data.about_feature1_text || DEFAULT_SITE_SETTINGS.about_feature1_text,
    about_feature2_title: data.about_feature2_title || DEFAULT_SITE_SETTINGS.about_feature2_title,
    about_feature2_text: data.about_feature2_text || DEFAULT_SITE_SETTINGS.about_feature2_text,
    about_feature3_title: data.about_feature3_title || DEFAULT_SITE_SETTINGS.about_feature3_title,
    about_feature3_text: data.about_feature3_text || DEFAULT_SITE_SETTINGS.about_feature3_text,
    centro_analises_public_mode: data.centro_analises_public_mode || DEFAULT_SITE_SETTINGS.centro_analises_public_mode,
    alertas_public_mode: data.alertas_public_mode || DEFAULT_SITE_SETTINGS.alertas_public_mode,
  };
}

export async function fetchSiteSettings(): Promise<SiteSettings> {
  let settings: SiteSettings = { ...DEFAULT_SITE_SETTINGS };

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('site_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (!error && data) {
        settings = buildSiteSettings(data);
        if (typeof window !== 'undefined') {
          // Supabase is the source of truth; only cache it for offline fallback.
          localStorage.setItem('taquari_site_settings', JSON.stringify(settings));
        }
        return settings;
      }
    } catch (e) {
      console.warn('Supabase fetchSiteSettings error:', e);
    }
  }

  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('taquari_site_settings');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_SITE_SETTINGS,
          ...parsed
        };
      }
    } catch (e) {}
  }

  return settings;
}

export async function saveSiteSettings(updates: Partial<SiteSettings>): Promise<SiteSettings> {
  const current = await fetchSiteSettings();
  const updated: SiteSettings = {
    ...current,
    ...updates,
    updated_at: new Date().toISOString()
  };

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('site_settings')
        .upsert({
          id: 'default',
          site_name: updated.site_name,
          site_subtitle: updated.site_subtitle,
          site_description: updated.site_description,
          logo_url: updated.logo_url,
          favicon_url: updated.favicon_url,
          about_badge: updated.about_badge,
          about_title: updated.about_title,
          about_text: updated.about_text,
          about_feature1_title: updated.about_feature1_title,
          about_feature1_text: updated.about_feature1_text,
          about_feature2_title: updated.about_feature2_title,
          about_feature2_text: updated.about_feature2_text,
          about_feature3_title: updated.about_feature3_title,
          about_feature3_text: updated.about_feature3_text,
          centro_analises_public_mode: updated.centro_analises_public_mode,
          alertas_public_mode: updated.alertas_public_mode,
          updated_at: updated.updated_at
        })
        .select()
        .maybeSingle();

      if (!error && data) {
        const result = {
          ...DEFAULT_SITE_SETTINGS,
          ...updated,
          ...data
        };
        if (typeof window !== 'undefined') {
          localStorage.setItem('taquari_site_settings', JSON.stringify(result));
          window.dispatchEvent(new CustomEvent('site_settings_updated', { detail: result }));
        }
        return result;
      }
    } catch (e) {
      console.warn('Supabase saveSiteSettings exception:', e);
    }
  }

  if (typeof window !== 'undefined') {
    localStorage.setItem('taquari_site_settings', JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent('site_settings_updated', { detail: updated }));
  }

  return updated;
}

// ==========================================
// CITY HISTORY & TELEMETRY QUERY
// ==========================================
export async function fetchRiverLevels(cityId: string, limit: number = 50) {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data: city } = await supabase.from('cities').select('id, name, slug').or(`id.eq.${cityId},slug.eq.${cityId}`).maybeSingle();
      const targetCityId = city?.id || cityId;

      const { data, error } = await supabase
        .from('river_levels')
        .select('*, station:stations(name, code)')
        .eq('city_id', targetCityId)
        .order('recorded_at', { ascending: false })
        .limit(limit);

      if (!error && data && data.length > 0) {
        return data;
      }
    } catch (e) {
      console.warn('Supabase fetchRiverLevels error:', e);
    }
  }
  return [];
}

// Agrega as leituras brutas (por hora / 6 h / dia, conforme o período) nos pontos do gráfico.
function buildHistoryChartPoints(levels: any[], city: any, timeframe: string): any[] {
  const thresholds = getCityThresholds(city);

  // Aggregate raw minute readings into clean hourly or daily buckets to eliminate clutter
  let aggregatedLevels: any[] = [];
  if (timeframe === '6h' || timeframe === '12h' || timeframe === '24h') {
    // Keep 1 reading per hour (the last reading in each hour)
    const hourMap = new Map<string, any>();
    for (const l of levels) {
      const d = new Date(l.recorded_at);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}`;
      hourMap.set(key, l);
    }
    aggregatedLevels = Array.from(hourMap.values());
  } else if (timeframe === '7d') {
    // Keep 1 reading every 6 hours (00, 06, 12, 18)
    const sixHourMap = new Map<string, any>();
    for (const l of levels) {
      const d = new Date(l.recorded_at);
      if (isNaN(d.getTime())) continue;
      const block = Math.floor(d.getHours() / 6) * 6;
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${block}`;
      sixHourMap.set(key, l);
    }
    aggregatedLevels = Array.from(sixHourMap.values());
  } else if (timeframe === '30d' || timeframe === 'all') {
    // Keep 1 reading per day
    const dayMap = new Map<string, any>();
    for (const l of levels) {
      const d = new Date(l.recorded_at);
      if (isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      dayMap.set(key, l);
    }
    aggregatedLevels = Array.from(dayMap.values());
  } else {
    aggregatedLevels = levels;
  }

  if (aggregatedLevels.length === 0) {
    aggregatedLevels = levels;
  }

  return aggregatedLevels.map((l) => {
    const dateObj = new Date(l.recorded_at);
    let timeStr = '';
    if (!isNaN(dateObj.getTime())) {
      if (timeframe === '6h' || timeframe === '12h' || timeframe === '24h') {
        timeStr = dateObj.toLocaleTimeString('pt-BR', { timeZone: BRASILIA_TIMEZONE, hour: '2-digit', minute: '2-digit' });
      } else if (timeframe === '7d') {
        timeStr = dateObj.toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE, day: '2-digit', month: '2-digit' }) + ' ' + dateObj.toLocaleTimeString('pt-BR', { timeZone: BRASILIA_TIMEZONE, hour: '2-digit', minute: '2-digit' });
      } else if (timeframe === '30d') {
        timeStr = dateObj.toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE, day: '2-digit', month: '2-digit' });
      } else {
        timeStr = dateObj.toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE, day: '2-digit', month: '2-digit', year: '2-digit' });
      }
    } else {
      timeStr = String(l.recorded_at);
    }

    return {
      time: timeStr,
      timestamp: l.recorded_at,
      level: Number(l.level),
      normal: city.normal_level ?? thresholds.normal,
      attention: city.attention_level ?? thresholds.attention,
      alert: city.alert_level ?? thresholds.alert,
      flood: city.flood_level ?? thresholds.flood
    };
  });
}

const historyInflight = new Map<string, Promise<any[]>>();
const lastGoodHistory = new Map<string, any[]>();
const HISTORY_MEMORY_MAX = 80;

/**
 * Leituras de nível de uma cidade pelo servidor (cache do worker): /api/history/series. Se o servidor ainda não tiver
 * esse endpoint (publicação em etapas), usa o /api/history existente. Devolve null se nenhum responder.
 * O parâmetro "v" muda a cada leitura nova da cidade, para o navegador e o CDN não reaproveitarem resposta velha.
 */
async function fetchSeriesRows(cityId: string, timeframe: string, version: string): Promise<any[] | null> {
  const qs = `cityId=${encodeURIComponent(cityId)}&timeframe=${encodeURIComponent(timeframe)}&v=${encodeURIComponent(version)}`;
  for (const base of ['/api/history/series', '/api/history']) {
    try {
      const res = await fetch(`${base}?${qs}`);
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json)) return json;
    } catch {
      /* tenta o próximo */
    }
  }
  return null;
}

export async function fetchCityHistory(cityId: string, timeframe: string = '24h', _forceRefresh = false) {
  // Cidade (limiares e versão da leitura) vem do bootstrap, que é do servidor e fica em memória
  let city: City | undefined;
  try {
    const boot = await fetchBootstrapData();
    city = boot.cities.find((c) => c.id === cityId || c.slug === cityId);
  } catch {
    /* sem cidade: cai no último dado válido ou no gráfico ilustrativo */
  }
  const version = city ? `${city.last_updated ?? ''}|${city.current_level ?? ''}` : '';
  const cacheKey = `${cityId}_${timeframe}_${version}`;
  const lastKey = `${cityId}_${timeframe}`;

  const cached = historyClientCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < HISTORY_CACHE_TTL)) {
    return cached.data;
  }
  // Várias telas pedindo o mesmo gráfico ao mesmo tempo compartilham UMA busca
  const pending = historyInflight.get(cacheKey);
  if (pending) return pending;

  const job = (async (): Promise<any[]> => {
    const rows = await fetchSeriesRows(cityId, timeframe, version);
    if (rows && rows.length > 0 && city) {
      const points = buildHistoryChartPoints(rows, city, timeframe);
      if (points.length > 0) {
        historyClientCache.set(cacheKey, { data: points, timestamp: Date.now() });
        lastGoodHistory.set(lastKey, points);
        if (historyClientCache.size > HISTORY_MEMORY_MAX) {
          const oldest = historyClientCache.keys().next().value;
          if (oldest !== undefined) historyClientCache.delete(oldest);
        }
        return points;
      }
    }
    // Servidor sem resposta: mantém o último gráfico válido deste período
    const last = lastGoodHistory.get(lastKey);
    if (last) return last;

    const cities = await fetchCitiesPublic();
    const fallbackCity = cities.find((c) => c.id === cityId || c.slug === cityId);
    const currentVal = fallbackCity?.current_level || 3.12;
    const generated = generateHistoryForCity(cityId, currentVal, timeframe);
    historyClientCache.set(cacheKey, { data: generated, timestamp: Date.now() });
    return generated;
  })().finally(() => {
    historyInflight.delete(cacheKey);
  });
  historyInflight.set(cacheKey, job);
  return job;
}

// ==========================================
// SAVE CITY THRESHOLDS (COTAS HIDROLÓGICAS)
// ==========================================
export async function saveCityThresholds(
  cityId: string,
  thresholds: { normal_level: number; attention_level: number; alert_level: number; flood_level: number }
): Promise<void> {
  const { normal_level, attention_level, alert_level, flood_level } = thresholds;

  if (normal_level >= attention_level || attention_level >= alert_level || alert_level >= flood_level) {
    throw new Error('Validação de cotas falhou: deve seguir normal < atenção < alerta < inundação.');
  }

  if (isSupabaseConfigured && supabase) {
    try {
      // 1. Update city thresholds
      const { error: cityError } = await supabase
        .from('cities')
        .update({
          normal_level,
          attention_level,
          alert_level,
          flood_level,
          updated_at: new Date().toISOString()
        })
        .eq('id', cityId);

      if (cityError) console.warn('Supabase city threshold update error:', cityError);

      // 2. Update linked stations
      const { error: stationError } = await supabase
        .from('stations')
        .update({
          normal_level,
          attention_level,
          alert_level,
          flood_level,
          updated_at: new Date().toISOString()
        })
        .eq('city_id', cityId);

      if (stationError) console.warn('Supabase station threshold update error:', stationError);
    } catch (e) {
      console.error('Error saving city thresholds to Supabase:', e);
    }
  }

  // Update local store fallback
  try {
    localStore.updateCity(cityId, {
      normal_level,
      attention_level,
      alert_level,
      flood_level
    });
  } catch (e) {}
}

// ==========================================
// ADMIN USERS MANAGEMENT (admin_users)
// ==========================================
/**
 * Verifies if an authenticated Supabase user has administrative privileges in `admin_users`.
 * 
 * SECURITY AUDIT RULES:
 * 1. Common users authenticated in Supabase Auth DO NOT automatically get admin access.
 * 2. An admin profile is returned ONLY IF:
 *    - The user_id UUID exists in `admin_users`, OR
 *    - The user's email was pre-authorized in `admin_users` (in which case user_id is linked).
 * 3. Returns `null` if the user is not an authorized administrator.
 */
export async function verifyAdminUserProfile(authUser: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, any>;
}): Promise<AdminUser | null> {
  const email = (authUser.email || '').toLowerCase().trim();

  // Local/demo fallback when Supabase keys are not set
  if (!isSupabaseConfigured || !supabase) {
    return {
      id: authUser.id,
      user_id: authUser.id,
      nome: authUser.user_metadata?.nome || authUser.user_metadata?.full_name || (email ? email.split('@')[0] : 'Administrador Local'),
      email: email,
      nivel_acesso: 'administrador',
      criado_em: new Date().toISOString()
    };
  }

  try {
    // 1. Check by user_id UUID in admin_users
    const { data: profileByUid, error: uidError } = await supabase
      .from('admin_users')
      .select('*')
      .eq('user_id', authUser.id)
      .maybeSingle();

    if (!uidError && profileByUid) {
      return profileByUid as AdminUser;
    }

    // 2. Check if email is pre-authorized in admin_users
    if (email) {
      // Comparação exata do e-mail: em ILIKE, % e _ (e * no PostgREST) são curingas e poderiam casar com o e-mail de outra pessoa
      const emailQuery = supabase.from('admin_users').select('*');
      const { data: profileByEmail, error: emailError } = await (email.includes('*')
        ? emailQuery.eq('email', email)
        : emailQuery.ilike('email', email.replace(/[\\%_]/g, (c) => `\\${c}`))
      ).maybeSingle();

      if (!emailError && profileByEmail) {
        // Link user_id UUID to pre-authorized admin row
        const { data: updatedProfile, error: updateError } = await supabase
          .from('admin_users')
          .update({ user_id: authUser.id })
          .eq('id', profileByEmail.id)
          .select()
          .single();

        if (!updateError && updatedProfile) {
          return updatedProfile as AdminUser;
        }
        return { ...profileByEmail, user_id: authUser.id } as AdminUser;
      }
    }
  } catch (err) {
    console.error('Error verifying admin permissions:', err);
  }

  // Strictly return null for unauthorized users! No auto-insertion.
  return null;
}

// Deprecated alias for backwards compatibility
export async function ensureAdminUserProfile(authUser: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, any>;
}): Promise<AdminUser | null> {
  return verifyAdminUserProfile(authUser);
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('admin_users')
        .select('*')
        .order('criado_em', { ascending: false });

      if (!error && data) {
        return data as AdminUser[];
      }
    } catch (e) {
      console.warn('Supabase fetchAdminUsers error:', e);
    }
  }

  // Fallback if no data
  return [];
}

export async function saveAdminUser(userData: {
  id?: string;
  user_id?: string;
  nome: string;
  email: string;
  nivel_acesso: 'administrador' | 'editor';
}): Promise<AdminUser | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const payload = {
        ...(userData.id ? { id: userData.id } : {}),
        user_id: userData.user_id || userData.id || '00000000-0000-0000-0000-000000000000',
        nome: userData.nome,
        email: userData.email,
        nivel_acesso: userData.nivel_acesso,
        criado_em: new Date().toISOString()
      };

      const { data, error } = await supabase
        .from('admin_users')
        .upsert(payload)
        .select()
        .single();

      if (!error && data) {
        return data as AdminUser;
      } else if (error) {
        console.error('Supabase saveAdminUser error:', error);
      }
    } catch (e) {
      console.error('Exception in saveAdminUser:', e);
    }
  }

  return {
    id: userData.id || `admin-${Date.now()}`,
    user_id: userData.user_id || `user-${Date.now()}`,
    nome: userData.nome,
    email: userData.email,
    nivel_acesso: userData.nivel_acesso,
    criado_em: new Date().toISOString()
  };
}

export async function deleteAdminUser(adminId: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('admin_users').delete().eq('id', adminId);
    } catch (e) {
      console.error('Error deleting admin user from Supabase:', e);
    }
  }
}

// ==========================================
// PREVENTIVE ALERT SUBSCRIBERS & NOTIFICATIONS
// ==========================================

export async function subscribeToAlerts(
  data: Partial<AlertSubscriber>
): Promise<AlertSubscriber> {
  const nomeCompleto = data.nome_completo || data.name || 'Morador';
  const cidade = data.cidade || data.city_slug || 'lajeado';
  const bairro = data.bairro || data.neighborhood || 'Centro';
  const cotaResidencia = Number(data.cota_residencia) || 19.0;
  const receberAlertas = data.receber_alertas ?? data.active ?? true;

  if (isSupabaseConfigured && supabase) {
    try {
      const payload = {
        nome_completo: nomeCompleto,
        name: nomeCompleto,
        email: data.email || null,
        whatsapp: data.whatsapp || null,
        cidade: cidade,
        city_slug: cidade,
        bairro: bairro,
        neighborhood: bairro,
        cota_residencia: cotaResidencia,
        receber_alertas: receberAlertas,
        active: receberAlertas,
        resides_in_risk_area: data.resides_in_risk_area ?? true,
        receive_attention: data.receive_attention ?? true,
        receive_alert: data.receive_alert ?? true,
        receive_flood: data.receive_flood ?? true,
        criado_em: new Date().toISOString()
      };

      const { data: res, error } = await supabase
        .from('alert_subscribers')
        .insert([payload])
        .select()
        .single();

      if (!error && res) {
        return res as AlertSubscriber;
      } else if (error) {
        console.warn('Supabase subscribeToAlerts error:', error);
      }
    } catch (e) {
      console.warn('Exception in subscribeToAlerts:', e);
    }
  }

  return localStore.addSubscriber({
    nome_completo: nomeCompleto,
    name: nomeCompleto,
    email: data.email,
    whatsapp: data.whatsapp,
    cidade: cidade,
    city_slug: cidade,
    bairro: bairro,
    neighborhood: bairro,
    cota_residencia: cotaResidencia,
    receber_alertas: receberAlertas,
    active: receberAlertas,
    resides_in_risk_area: data.resides_in_risk_area ?? true,
    receive_attention: data.receive_attention ?? true,
    receive_alert: data.receive_alert ?? true,
    receive_flood: data.receive_flood ?? true
  });
}

export async function fetchAlertSubscribers(
  citySlug?: string,
  neighborhood?: string
): Promise<AlertSubscriber[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('alert_subscribers').select('*').order('created_at', { ascending: false });
      if (citySlug && citySlug !== 'todas') {
        query = query.or(`cidade.eq.${citySlug},city_slug.eq.${citySlug}`);
      }
      if (neighborhood) {
        query = query.or(`bairro.ilike.%${neighborhood}%,neighborhood.ilike.%${neighborhood}%`);
      }

      const { data, error } = await query;
      if (!error && data) {
        return data.map((item: any) => ({
          ...item,
          nome_completo: item.nome_completo || item.name || 'Morador',
          cidade: item.cidade || item.city_slug || 'lajeado',
          bairro: item.bairro || item.neighborhood || 'Centro',
          cota_residencia: item.cota_residencia != null ? Number(item.cota_residencia) : 19.0,
          receber_alertas: item.receber_alertas ?? item.active ?? true,
          criado_em: item.criado_em || item.created_at || new Date().toISOString()
        })) as AlertSubscriber[];
      }
    } catch (e) {
      console.warn('Exception in fetchAlertSubscribers:', e);
    }
  }

  return localStore.getSubscribers(citySlug, neighborhood).map(item => ({
    ...item,
    nome_completo: item.nome_completo || item.name || 'Morador',
    cidade: item.cidade || item.city_slug || 'lajeado',
    bairro: item.bairro || item.neighborhood || 'Centro',
    cota_residencia: item.cota_residencia != null ? Number(item.cota_residencia) : 19.0,
    receber_alertas: item.receber_alertas ?? item.active ?? true,
    criado_em: item.criado_em || item.created_at || new Date().toISOString()
  }));
}

export async function saveAlertSubscriber(subscriberData: Partial<AlertSubscriber>): Promise<AlertSubscriber> {
  const payload = {
    nome_completo: subscriberData.nome_completo || subscriberData.name || 'Morador',
    name: subscriberData.nome_completo || subscriberData.name || 'Morador',
    email: subscriberData.email || '',
    whatsapp: subscriberData.whatsapp || '',
    cidade: subscriberData.cidade || subscriberData.city_slug || 'lajeado',
    city_slug: subscriberData.cidade || subscriberData.city_slug || 'lajeado',
    bairro: subscriberData.bairro || subscriberData.neighborhood || 'Centro',
    neighborhood: subscriberData.bairro || subscriberData.neighborhood || 'Centro',
    rua: subscriberData.rua || '',
    numero: subscriberData.numero || '',
    complemento: subscriberData.complemento || '',
    cota_residencia: Number(subscriberData.cota_residencia || 0),
    receber_alertas: subscriberData.receber_alertas ?? subscriberData.active ?? true,
    active: subscriberData.receber_alertas ?? subscriberData.active ?? true,
    atualizado_em: new Date().toISOString()
  };

  if (subscriberData.id) {
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('alert_subscribers')
          .update(payload)
          .eq('id', subscriberData.id)
          .select()
          .single();
        if (!error && data) {
          localStore.updateSubscriber(subscriberData.id, data as AlertSubscriber);
          return data as AlertSubscriber;
        }
      } catch (e) {
        console.warn('Supabase saveAlertSubscriber update error:', e);
      }
    }
    const updated = localStore.updateSubscriber(subscriberData.id, payload);
    if (updated) return updated;
  } else {
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('alert_subscribers')
          .insert({ ...payload, criado_em: new Date().toISOString(), created_at: new Date().toISOString() })
          .select()
          .single();
        if (!error && data) {
          localStore.addSubscriber(data as AlertSubscriber);
          return data as AlertSubscriber;
        }
      } catch (e) {
        console.warn('Supabase saveAlertSubscriber insert error:', e);
      }
    }
    return localStore.addSubscriber(payload as any);
  }
  return subscriberData as AlertSubscriber;
}

export async function toggleSubscriberActive(id: string, active: boolean): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('alert_subscribers').update({ active, receber_alertas: active, atualizado_em: new Date().toISOString() }).eq('id', id);
    } catch (e) {
      console.warn('Exception in toggleSubscriberActive:', e);
    }
  }
  localStore.updateSubscriber(id, { active, receber_alertas: active });
}

export async function deleteSubscriber(id: string): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    try {
      await supabase.from('alert_subscribers').delete().eq('id', id);
    } catch (e) {
      console.warn('Exception in deleteSubscriber:', e);
    }
  }
  localStore.deleteSubscriber(id);
}

/**
 * Future Alert Dispatch helper logic:
 * Filters subscribers whose registered risk cota is <= current river level.
 */
export async function findMatchingSubscribersForCityLevel(
  cidade: string,
  nivelAtual: number
): Promise<AlertSubscriber[]> {
  const allSubscribers = await fetchAlertSubscribers(cidade);
  return allSubscribers.filter(sub => {
    const active = sub.receber_alertas ?? sub.active ?? true;
    const cota = Number(sub.cota_residencia || 0);
    return active && cota > 0 && cota <= nivelAtual;
  });
}

export async function fetchAlertNotifications(citySlug?: string): Promise<AlertNotification[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('alert_notifications').select('*, alert_subscribers(name)').order('sent_at', { ascending: false });
      if (citySlug) query = query.eq('city_slug', citySlug);

      const { data, error } = await query;
      if (!error && data) {
        return data.map((n: any) => ({
          ...n,
          subscriber_name: n.alert_subscribers?.name || 'Morador'
        })) as AlertNotification[];
      }
    } catch (e) {
      console.warn('Exception in fetchAlertNotifications:', e);
    }
  }
  return localStore.getNotifications(citySlug);
}

export async function confirmAlertNotification(notificationId: string): Promise<boolean> {
  if (isSupabaseConfigured && supabase) {
    try {
      // Função restrita do banco (confirmar_alerta): só marca a confirmação do código informado, uma única vez. Visitantes não leem nem alteram
      // a tabela diretamente. Devolve false se o código não existe ou já foi confirmado (é o que a tela de confirmação já mostra nesse caso).
      const { data, error } = await supabase.rpc('confirmar_alerta', { p_id: notificationId });
      if (!error) return data === true;
    } catch (e) {
      console.warn('Exception in confirmAlertNotification:', e);
    }
  }
  return localStore.confirmNotification(notificationId);
}

export async function getAlertStats(): Promise<AlertStats[]> {
  const cities = await fetchCities();
  const notifications = await fetchAlertNotifications();

  return cities.map(city => {
    const cityNotifs = notifications.filter(n => n.city_slug === city.slug);
    const sent_count = cityNotifs.length;
    const confirmed_count = cityNotifs.filter(n => Boolean(n.confirmed_at)).length;
    const confirmation_rate = sent_count > 0 ? Math.round((confirmed_count / sent_count) * 100) : 0;

    return {
      city_slug: city.slug,
      city_name: city.name,
      sent_count,
      confirmed_count,
      confirmation_rate
    };
  });
}

export async function checkAndTriggerRiverLevelAlerts(
  citySlug: string,
  newLevel: number,
  previousStatus: LevelStatus,
  currentStatus: LevelStatus,
  customMessage?: string
): Promise<number> {
  if (currentStatus === 'normal' && !customMessage) {
    return 0;
  }

  const allSubscribers = await fetchAlertSubscribers(citySlug);
  const eligibleSubscribers = allSubscribers.filter(s => {
    if (!s.active || !s.resides_in_risk_area) return false;
    if (currentStatus === 'atencao' && !s.receive_attention) return false;
    if (currentStatus === 'alerta' && !s.receive_alert) return false;
    if (currentStatus === 'inundacao' && !s.receive_flood) return false;
    return true;
  });

  if (eligibleSubscribers.length === 0) return 0;

  const statusLabel = currentStatus === 'inundacao' ? 'INUNDAÇÃO' : currentStatus.toUpperCase();
  const defaultMsg = customMessage || `ALERTA PREVENTIVO: O nível do Rio em ${citySlug} atingiu ${newLevel.toFixed(2)}m (Status: ${statusLabel}). Moradores em áreas de risco devem acompanhar as orientações da Defesa Civil.`;

  let sentCount = 0;

  for (const sub of eligibleSubscribers) {
    const channel = sub.whatsapp && sub.email ? 'both' : sub.whatsapp ? 'whatsapp' : 'email';
    const notifData = {
      subscriber_id: sub.id,
      city_slug: citySlug,
      alert_type: (currentStatus === 'normal' ? 'atencao' : currentStatus) as 'atencao' | 'alerta' | 'inundacao',
      river_level: newLevel,
      message: defaultMsg,
      channel: channel as 'email' | 'whatsapp' | 'both',
      subscriber_name: sub.name
    };

    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('alert_notifications').insert({
          subscriber_id: sub.id,
          city_slug: citySlug,
          alert_type: currentStatus === 'normal' ? 'atencao' : currentStatus,
          river_level: newLevel,
          message: defaultMsg,
          channel,
          sent_at: new Date().toISOString()
        });
      } catch (e) {
        localStore.addNotification(notifData);
      }
    } else {
      localStore.addNotification(notifData);
    }

    const emailEndpoint = getEnvVar('VITE_EMAIL_SERVICE_URL');
    const whatsappEndpoint = getEnvVar('VITE_WHATSAPP_API_URL');

    if (emailEndpoint && sub.email) {
      try {
        fetch(emailEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: sub.email, name: sub.name, message: defaultMsg })
        }).catch(() => {});
      } catch (e) {}
    }

    if (whatsappEndpoint && sub.whatsapp) {
      try {
        fetch(whatsappEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: sub.whatsapp, name: sub.name, message: defaultMsg })
        }).catch(() => {});
      } catch (e) {}
    }

    sentCount++;
  }

  return sentCount;
}

/**
 * Structuring sendHydrologicalAlert function for future message dispatch (WhatsApp / Email).
 * Receives city, current river level, alert type, and affected subscribers list.
 * Currently registers the execution log record into `alert_history`.
 */
export async function sendHydrologicalAlert(
  cidade: string,
  nivelAtual: number,
  tipoAlerta: 'atenção' | 'alerta' | 'inundação',
  moradoresAtingidos: AlertSubscriber[],
  cotaDisparada?: number,
  mensagemCustom?: string
): Promise<AlertHistoryItem> {
  const cotaVal = cotaDisparada ?? nivelAtual;
  const quantidade = moradoresAtingidos.length;
  const defaultMsg = mensagemCustom || `[SIMULAÇÃO / REGISTRO] Alerta de ${tipoAlerta.toUpperCase()} para ${cidade}: Nível ${nivelAtual.toFixed(2)}m (Cota ${cotaVal.toFixed(2)}m). ${quantidade} moradores elegíveis na faixa de risco.`;

  const payload = {
    cidade,
    nivel_rio: nivelAtual,
    cota_disparada: cotaVal,
    quantidade_usuarios_atingidos: quantidade,
    mensagem: defaultMsg,
    tipo_alerta: tipoAlerta,
    enviado: true
  };

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('alert_history')
        .insert([payload])
        .select()
        .single();

      if (!error && data) {
        return data as AlertHistoryItem;
      } else if (error) {
        console.warn('Supabase alert_history insert error:', error);
      }
    } catch (e) {
      console.warn('Exception in sendHydrologicalAlert:', e);
    }
  }

  return localStore.addAlertHistory(payload);
}

export async function fetchAlertHistory(cidade?: string): Promise<AlertHistoryItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('alert_history').select('*').order('criado_em', { ascending: false });
      if (cidade && cidade !== 'todas') {
        query = query.eq('cidade', cidade);
      }

      const { data, error } = await query;
      if (!error && data) {
        return data as AlertHistoryItem[];
      }
    } catch (e) {
      console.warn('Exception in fetchAlertHistory:', e);
    }
  }

  return localStore.getAlertHistory(cidade);
}

export async function fetchAlertDispatches(alertHistoryId?: string): Promise<AlertDispatchItem[]> {
  if (isSupabaseConfigured && supabase) {
    try {
      let query = supabase.from('alert_dispatches').select('*').order('criado_em', { ascending: false });
      if (alertHistoryId) {
        query = query.eq('alert_history_id', alertHistoryId);
      }
      const { data, error } = await query;
      if (!error && data) {
        return data as AlertDispatchItem[];
      }
    } catch (e) {
      console.warn('Supabase fetchAlertDispatches error:', e);
    }
  }
  return localStore.getDispatches(alertHistoryId);
}

export async function dispatchHydrologicalAlert(
  alertHistoryId: string,
  subscribersOverride?: AlertSubscriber[]
): Promise<AlertDispatchItem[]> {
  const history = await fetchAlertHistory();
  const alertItem = history.find(h => h.id === alertHistoryId);
  if (!alertItem) {
    console.warn('Alert history item not found for dispatching:', alertHistoryId);
    return [];
  }

  const cityName = alertItem.cidade;
  const citySlug = alertItem.cidade.toLowerCase();
  
  let allSubs: AlertSubscriber[] = subscribersOverride || [];
  if (!subscribersOverride) {
    allSubs = await fetchAlertSubscribers(citySlug);
  }

  const affectedSubscribers = allSubs.filter(s => {
    const matchesCity = (s.cidade || s.city_slug) === citySlug || (s.cidade || s.city_slug) === cityName.toLowerCase();
    const active = s.receber_alertas ?? s.active ?? true;
    const cota = Number(s.cota_residencia || 0);
    return matchesCity && active && cota > 0 && cota <= alertItem.nivel_rio;
  });

  const dispatchPayloads: Omit<AlertDispatchItem, 'id' | 'criado_em'>[] = [];

  for (const sub of affectedSubscribers) {
    const subName = sub.nome_completo || sub.name || 'Morador';
    const whatsapp = sub.whatsapp || (sub as any).phone || (sub as any).telefone;
    const email = sub.email;

    if (whatsapp) {
      dispatchPayloads.push({
        alert_history_id: alertHistoryId,
        subscriber_id: sub.id,
        subscriber_name: subName,
        canal: 'whatsapp',
        destino: whatsapp,
        mensagem: alertItem.mensagem,
        status: 'pendente',
        tentativa: 1
      });
    }

    if (email) {
      dispatchPayloads.push({
        alert_history_id: alertHistoryId,
        subscriber_id: sub.id,
        subscriber_name: subName,
        canal: 'email',
        destino: email,
        mensagem: alertItem.mensagem,
        status: 'pendente',
        tentativa: 1
      });
    }
  }

  if (dispatchPayloads.length === 0) {
    return [];
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const existing = await fetchAlertDispatches(alertHistoryId);
      const newPayloads = dispatchPayloads.filter(p => 
        !existing.some(e => e.subscriber_id === p.subscriber_id && e.canal === p.canal)
      );

      if (newPayloads.length > 0) {
        const { data, error } = await supabase
          .from('alert_dispatches')
          .insert(newPayloads)
          .select();
        if (!error && data) {
          return data as AlertDispatchItem[];
        }
      } else {
        return existing;
      }
    } catch (e) {
      console.warn('Supabase dispatchHydrologicalAlert exception:', e);
    }
  }

  return localStore.addDispatches(dispatchPayloads);
}

export async function processDispatchQueue(
  alertHistoryId?: string
): Promise<{ processedCount: number; dispatches: AlertDispatchItem[] }> {
  if (isSupabaseConfigured && supabase) {
    try {
      const now = new Date().toISOString();
      let query = supabase
        .from('alert_dispatches')
        .update({ status: 'enviado', enviado_em: now })
        .eq('status', 'pendente');

      if (alertHistoryId) {
        query = query.eq('alert_history_id', alertHistoryId);
      }

      const { data, error } = await query.select();
      if (!error && data) {
        const dispatches = await fetchAlertDispatches(alertHistoryId);
        return { processedCount: data.length, dispatches };
      }
    } catch (e) {
      console.warn('Supabase processDispatchQueue exception:', e);
    }
  }

  return localStore.processDispatches(alertHistoryId);
}

export async function approveAlertHistory(
  id: string,
  adminUser?: string,
  subscribersOverride?: AlertSubscriber[]
): Promise<boolean> {
  const adminName = adminUser || 'Administrador';
  const now = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    try {
      const { error } = await supabase
        .from('alert_history')
        .update({ enviado: true, aprovado_por: adminName, aprovado_em: now })
        .eq('id', id);
      if (!error) {
        await dispatchHydrologicalAlert(id, subscribersOverride);
        return true;
      }
    } catch (e) {
      console.warn('Supabase approveAlertHistory error:', e);
    }
  }

  const success = localStore.approveAlertHistory(id, adminName);
  if (success) {
    await dispatchHydrologicalAlert(id, subscribersOverride);
  }
  return success;
}

/**
 * Serviço de monitoramento de eventos hidrológicos.
 * Integração automática com a Central de Alertas ao registrar nova medição.
 * Se houver mudança de categoria/cota (Normal -> Atenção -> Alerta -> Inundação),
 * cria um registro pendente em alert_history (enviado: false).
 * Não envia mensagens reais ainda e não duplica alertas para a mesma faixa/categoria.
 */
export async function processHydrologicalMeasurement(
  citySlugOrName: string,
  newLevel: number,
  subscribersOverride?: AlertSubscriber[]
): Promise<AlertHistoryItem | null> {
  const cities = await fetchCities();
  const cityObj = cities.find(c => 
    c.slug.toLowerCase() === citySlugOrName.toLowerCase() || 
    c.name.toLowerCase() === citySlugOrName.toLowerCase()
  );
  const cityName = cityObj?.name || citySlugOrName;
  const citySlug = cityObj?.slug || citySlugOrName.toLowerCase();

  const thresholds = getCityThresholds(cityObj || citySlug);

  let currentCategory: 'normal' | 'atenção' | 'alerta' | 'inundação' = 'normal';
  let cotaDisparada = 0;

  if (newLevel >= thresholds.flood) {
    currentCategory = 'inundação';
    cotaDisparada = Math.floor(newLevel);
    if (cotaDisparada < thresholds.flood) {
      cotaDisparada = thresholds.flood;
    }
  } else if (newLevel >= thresholds.alert) {
    currentCategory = 'alerta';
    cotaDisparada = thresholds.alert;
  } else if (newLevel >= thresholds.attention) {
    currentCategory = 'atenção';
    cotaDisparada = thresholds.attention;
  }

  if (currentCategory === 'normal') {
    return null;
  }

  const history = await fetchAlertHistory(cityName);
  const cityHistory = history.filter(h => 
    h.cidade.toLowerCase() === cityName.toLowerCase() || 
    h.cidade.toLowerCase() === citySlug.toLowerCase()
  );

  if (cityHistory.length > 0) {
    const lastAlert = cityHistory[0];
    if (
      lastAlert.tipo_alerta === currentCategory && 
      Number(lastAlert.cota_disparada) === cotaDisparada
    ) {
      return null;
    }
  }

  let allSubs: AlertSubscriber[] = subscribersOverride || [];
  if (!subscribersOverride) {
    allSubs = await fetchAlertSubscribers(citySlug);
  }

  const affectedSubscribers = allSubs.filter(s => {
    const matchesCity = (s.cidade || s.city_slug) === citySlug || (s.cidade || s.city_slug) === cityName.toLowerCase();
    const active = s.receber_alertas ?? s.active ?? true;
    const cota = Number(s.cota_residencia || 0);
    return matchesCity && active && cota > 0 && cota <= newLevel;
  });

  const quantidade = affectedSubscribers.length;
  const mensagem = `[MONITORAMENTO AUTOMÁTICO] Alteração de Nível Hidrológico em ${cityName}: Rio atingiu ${newLevel.toFixed(2)}m (Cota do Alerta: ${cotaDisparada.toFixed(2)}m - Categoria: ${currentCategory.toUpperCase()}). ${quantidade} morador(es) na faixa de risco.`;

  const payload = {
    cidade: cityName,
    nivel_rio: newLevel,
    cota_disparada: cotaDisparada,
    quantidade_usuarios_atingidos: quantidade,
    mensagem,
    tipo_alerta: currentCategory,
    enviado: false
  };

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('alert_history')
        .insert([payload])
        .select()
        .single();

      if (!error && data) {
        return data as AlertHistoryItem;
      }
    } catch (e) {
      console.warn('Supabase alert_history insert exception:', e);
    }
  }

  return localStore.addAlertHistory(payload);
}

// ==========================================
// REALTIME SUBSCRIPTION ENGINE
// ==========================================
export type ConnectionStatusType = 'online' | 'updating' | 'offline';

export function subscribeToRealtimeChanges(
  onDataChange: (table: string, payload: any) => void,
  onStatusChange: (status: ConnectionStatusType, message?: string) => void
): () => void {
  if (!isSupabaseConfigured || !supabase) {
    onStatusChange('online', 'Modo Local');
    return () => {};
  }

  let channel: ReturnType<typeof supabase.channel> | null = null;
  let reconnectTimer: any = null;
  let isCleanedUp = false;

  const setupSubscription = () => {
    if (isCleanedUp) return;

    if (channel) {
      try {
        supabase.removeChannel(channel);
      } catch (e) {}
    }

    onStatusChange('updating', 'Iniciando conexão Realtime...');

    const channelName = `realtime-monitor-${Date.now()}`;
    channel = supabase.channel(channelName);

    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'river_levels' },
        (payload) => {
          onStatusChange('updating', 'Novo dado de nível recebido');
          onDataChange('river_levels', payload);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'cities' },
        (payload) => {
          onStatusChange('updating', 'Atualização da estação recebida');
          onDataChange('cities', payload);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'alerts' },
        (payload) => {
          onStatusChange('updating', 'Novo alerta recebido');
          onDataChange('alerts', payload);
        }
      )
      .subscribe((status, err) => {
        if (isCleanedUp) return;

        if (status === 'SUBSCRIBED') {
          onStatusChange('online', 'Sistema online via Supabase Realtime');
        } else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
          console.warn(`Supabase Realtime status error: ${status}`, err);
          onStatusChange('offline', 'Sem conexão com o servidor');

          // Auto-reconnect with backoff
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            if (!isCleanedUp) setupSubscription();
          }, 5000);
        } else if (status === 'CLOSED') {
          onStatusChange('offline', 'Sem conexão com o servidor');
        }
      });
  };

  setupSubscription();

  return () => {
    isCleanedUp = true;
    clearTimeout(reconnectTimer);
    if (channel && supabase) {
      try {
        supabase.removeChannel(channel);
      } catch (e) {
        console.warn('Erro ao remover canal Supabase Realtime:', e);
      }
    }
  };
}

// ==========================================
// PAGE LAYOUT CONFIGURATIONS (page_layout_config)
// ==========================================
export const DEFAULT_LAYOUT_CONFIGS: PageLayoutConfig[] = [
  // Página Inicial
  {
    id: 'cfg-inicio-sidebar',
    page_key: 'inicio',
    component_key: 'sidebar',
    component_name: 'Sidebar de Cidades',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-operational_panel',
    page_key: 'inicio',
    component_key: 'operational_panel',
    component_name: 'Painel Operacional Superior',
    // Estava 'sticky': com câmera + gráfico + previsão + dados técnicos + estatísticas juntos,
    // esse bloco ficou mais alto que a tela, e position:sticky passou a sobrepor o conteúdo
    // seguinte (Cenário Hidrológico, mapa) em vez de "grudar" de forma útil.
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-camera_hero',
    page_key: 'inicio',
    component_key: 'camera_hero',
    component_name: 'Câmera ao Vivo',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-level_chart',
    page_key: 'inicio',
    component_key: 'level_chart',
    component_name: 'Gráfico de Nível',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-technical_data',
    page_key: 'inicio',
    component_key: 'technical_data',
    component_name: 'Dados Técnicos',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-stats_panel',
    page_key: 'inicio',
    component_key: 'stats_panel',
    component_name: 'Estatísticas',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-map',
    page_key: 'inicio',
    component_key: 'map',
    component_name: 'Mapa Hidrológico Regional',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-inicio-news',
    page_key: 'inicio',
    component_key: 'news',
    component_name: 'Notícias e Comunicados',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },

  // Centro de Análises
  {
    id: 'cfg-centro-sidebar_stations',
    page_key: 'centro_analises',
    component_key: 'sidebar_stations',
    component_name: 'Menu de Estações Monitoradas',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-analytics_cards',
    page_key: 'centro_analises',
    component_key: 'analytics_cards',
    component_name: 'Cards Analíticos',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-charts',
    page_key: 'centro_analises',
    component_key: 'charts',
    component_name: 'Gráficos',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-tables',
    page_key: 'centro_analises',
    component_key: 'tables',
    component_name: 'Tabelas',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-indicator_panels',
    page_key: 'centro_analises',
    component_key: 'indicator_panels',
    component_name: 'Painéis de Indicadores',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-technical_blocks',
    page_key: 'centro_analises',
    component_key: 'technical_blocks',
    component_name: 'Blocos de Informações Técnicas',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-meteorology_radar',
    page_key: 'centro_analises',
    component_key: 'meteorology_radar',
    component_name: 'Radar & Serviço de Cabeceiras',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-river_behavior',
    page_key: 'centro_analises',
    component_key: 'river_behavior',
    component_name: 'Comportamento do Rio (IDR)',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  },
  {
    id: 'cfg-centro-flood_wave',
    page_key: 'centro_analises',
    component_key: 'flood_wave',
    component_name: 'Propagação da Onda de Cheia',
    position_mode: 'flow',
    sticky_offset: 76,
    enabled: true
  }
];

export async function fetchPageLayoutConfigs(): Promise<PageLayoutConfig[]> {
  let dbConfigs: any[] = [];

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('page_layout_config')
        .select('*');

      if (!error && data && data.length > 0) {
        dbConfigs = data;
      }
    } catch (e) {
      console.warn('Supabase fetchPageLayoutConfigs failed:', e);
    }
  }

  return resolveLayoutConfigs(dbConfigs);
}

function resolveLayoutConfigs(dbConfigs: any[]): PageLayoutConfig[] {
  // Local storage fallback if dbConfigs is empty
  let localSaved: PageLayoutConfig[] = [];
  if (dbConfigs.length === 0 && typeof window !== 'undefined') {
    try {
      const savedStr = localStorage.getItem('taquari_page_layout_config');
      if (savedStr) {
        const parsed = JSON.parse(savedStr);
        if (Array.isArray(parsed)) localSaved = parsed;
      }
    } catch (e) {}
  }

  const existingMap = new Map<string, any>();
  for (const item of (dbConfigs.length > 0 ? dbConfigs : localSaved)) {
    const key = `${item.page_key}:${item.component_key}`;
    existingMap.set(key, item);
  }

  return DEFAULT_LAYOUT_CONFIGS.map(def => {
    const key = `${def.page_key}:${def.component_key}`;
    const found = existingMap.get(key);
    if (found) {
      return {
        ...def,
        ...found,
        position_mode: found.position_mode || def.position_mode,
        sticky_offset: Number(found.sticky_offset ?? def.sticky_offset)
      };
    }
    return { ...def };
  });
}

export async function savePageLayoutConfigs(configs: PageLayoutConfig[]): Promise<boolean> {
  const now = new Date().toISOString();
  const cleanedConfigs = configs.map(c => ({
    page_key: c.page_key,
    component_key: c.component_key,
    component_name: c.component_name || '',
    position_mode: c.position_mode,
    sticky_offset: Number(c.sticky_offset) || 76,
    enabled: c.enabled !== false,
    updated_at: now
  }));

  let supabaseSuccess = false;

  if (isSupabaseConfigured && supabase) {
    try {
      const { error } = await supabase
        .from('page_layout_config')
        .upsert(cleanedConfigs, { onConflict: 'page_key,component_key' });

      if (!error) {
        supabaseSuccess = true;
      } else {
        console.warn('Supabase savePageLayoutConfigs error, using local fallback:', error);
      }
    } catch (e) {
      console.warn('Supabase savePageLayoutConfigs failed:', e);
    }
  }

  // Always save to localStorage as cache/fallback
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem('taquari_page_layout_config', JSON.stringify(cleanedConfigs));
      window.dispatchEvent(new CustomEvent('page_layout_config_updated', { detail: cleanedConfigs }));
    } catch (e) {}
  }

  return true;
}


