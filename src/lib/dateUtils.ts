/**
 * Utility functions for date and time formatting synchronized with Horário de Brasília (BRT, UTC-3).
 */

export const BRASILIA_TIMEZONE = 'America/Sao_Paulo';

/**
 * Formats a given date/timestamp or current time into BRT (America/Sao_Paulo) 24h time format "HH:mm".
 */
export function getBrasiliaTimeString(dateInput?: string | number | Date): string {
  if (!dateInput) {
    return new Date().toLocaleTimeString('pt-BR', {
      timeZone: BRASILIA_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  if (typeof dateInput === 'string') {
    let d = new Date(dateInput);
    
    // Handle SQL/station format "YYYY-MM-DD HH:MM:SS" without T or Z
    if (isNaN(d.getTime()) && dateInput.includes(' ')) {
      d = new Date(dateInput.replace(' ', 'T') + '-03:00');
    }

    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString('pt-BR', {
        timeZone: BRASILIA_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit'
      });
    }

    // If string is already "HH:mm" or "HH:MM", extract or return
    const matchTime = dateInput.match(/\b(\d{2}:\d{2})\b/);
    if (matchTime) {
      return matchTime[1];
    }
  }

  if (typeof dateInput === 'number' || dateInput instanceof Date) {
    const d = new Date(dateInput);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString('pt-BR', {
        timeZone: BRASILIA_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit'
      });
    }
  }

  return new Date().toLocaleTimeString('pt-BR', {
    timeZone: BRASILIA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit'
  });
}

/**
 * Formats date into BRT date string "DD/MM/YYYY".
 */
export function getBrasiliaDateString(dateInput?: string | number | Date): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (isNaN(d.getTime())) {
    return new Date().toLocaleDateString('pt-BR', {
      timeZone: BRASILIA_TIMEZONE,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  }
  return d.toLocaleDateString('pt-BR', {
    timeZone: BRASILIA_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

/**
 * Formats date and time into BRT string "DD/MM/YYYY HH:mm".
 */
export function getBrasiliaDateTimeString(dateInput?: string | number | Date): string {
  const dateStr = getBrasiliaDateString(dateInput);
  const timeStr = getBrasiliaTimeString(dateInput);
  return `${dateStr} ${timeStr}`;
}

/**
 * Formats date and time into BRT full string "DD/MM/YYYY HH:mm:ss".
 */
export function getBrasiliaFullDateTimeString(dateInput?: string | number | Date): string {
  let d = dateInput ? new Date(dateInput) : new Date();
  if (typeof dateInput === 'string' && dateInput.includes(' ') && !dateInput.includes('T')) {
    d = new Date(dateInput.replace(' ', 'T') + '-03:00');
  }
  const validDate = isNaN(d.getTime()) ? new Date() : d;

  return validDate.toLocaleString('pt-BR', {
    timeZone: BRASILIA_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Returns formatted "Atualizado às HH:mm" in Horário de Brasília.
 */
export function getBrasiliaLastUpdatedString(dateInput?: string | number | Date): string {
  const time = getBrasiliaTimeString(dateInput);
  return `Atualizado às ${time}`;
}

/** Acima disso (minutos) a leitura do rio é tratada como desatualizada (a ANA publica a cada 15 min; mesmo corte do /health). */
export const READING_STALE_MINUTES = 60;

/**
 * Texto do horário da leitura do rio: SEMPRE a hora real da medição (nunca a do servidor nem a do navegador).
 * Leitura recente: "Atualizado às 15:30". Leitura velha: "Desatualizado: última leitura 05:15 (há 10 h)", com a data
 * quando não é de hoje. Texto que não é data (valores antigos do banco) volta como veio.
 */
export function getReadingLabel(measuredAt?: string | number | Date | null, nowMs: number = Date.now()): string {
  if (measuredAt === undefined || measuredAt === null || measuredAt === '') return 'Aguardando leitura';
  const ms = new Date(measuredAt as any).getTime();
  if (Number.isNaN(ms)) return typeof measuredAt === 'string' ? measuredAt : 'Aguardando leitura';
  const ageMin = Math.max(0, Math.round((nowMs - ms) / 60000));
  if (ageMin <= READING_STALE_MINUTES) return getBrasiliaLastUpdatedString(ms);
  const time = getBrasiliaTimeString(ms);
  const sameDay = new Date(ms).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE }) === new Date(nowMs).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE });
  const when = sameDay ? time : `${new Date(ms).toLocaleDateString('pt-BR', { timeZone: BRASILIA_TIMEZONE, day: '2-digit', month: '2-digit' })} ${time}`;
  const ago = ageMin < 120 ? `${ageMin} min` : ageMin < 48 * 60 ? `${Math.round(ageMin / 60)} h` : `${Math.round(ageMin / 1440)} dias`;
  return `Desatualizado: última leitura ${when} (há ${ago})`;
}

