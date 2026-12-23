// Fechas ISO (AAAA-MM-DD) y reloj de Europe/Madrid para las tareas programadas.

export function getMadridClock(now = new Date()): {
  isoDate: string;
  isoDay: number;
  minutesOfDay: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  return { isoDate, isoDay: getIsoDay(isoDate), minutesOfDay: hour * 60 + minute };
}

export function addIsoDays(isoDate: string, delta: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export function getIsoDay(isoDate: string): number {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export interface ClosurePeriod {
  start: string;
  end: string;
}

/**
 * Cierre que terminó ayer, con los fines de semana contiguos incluidos.
 * Devuelve null tras un fin de semana ordinario: solo cuenta si cerró algún día de lunes a viernes.
 */
export async function findClosureEndedYesterday(
  todayIso: string,
  isHoliday: (isoDate: string) => Promise<boolean>
): Promise<ClosurePeriod | null> {
  const end = addIsoDays(todayIso, -1);
  let start = todayIso;
  let closedWeekday = false;
  for (let step = 0; step < 90; step++) {
    const candidate = addIsoDays(start, -1);
    if (getIsoDay(candidate) <= 5) {
      if (!(await isHoliday(candidate))) break;
      closedWeekday = true;
    }
    start = candidate;
  }
  return closedWeekday ? { start, end } : null;
}
