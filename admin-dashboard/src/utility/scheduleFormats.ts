import type { ServiceType, ServiceWindow } from '../Models/Schedule';

export const serviceLabels: Record<ServiceType, string> = { morning: 'Morning', evening: 'Evening', off_peak: 'Off-peak' };
export const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const weekdayText = (days: number[]) => [...days].sort((a,b) => a-b).map(day => weekdayLabels[day-1]).join(', ');
export const localDate = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Yangon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
export const localDateTime = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Yangon', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
export function secondsFromTime(value: string) {
  if (!/^(?:[0-3]\d|4[0-7]):[0-5]\d(?::[0-5]\d)?$/.test(value)) return NaN;
  const [hours, minutes, seconds = 0] = value.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

export function serviceWindowBounds(window: ServiceWindow): [number, number] | null {
  const start = secondsFromTime(window.startsAt ?? '');
  const end = secondsFromTime(window.endsAt ?? '');
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= 86400 || end >= 86400 || start === end) return null;
  return [start, end < start ? end + 86400 : end];
}

export function serviceWindowLabel(window: ServiceWindow) {
  const bounds = serviceWindowBounds(window);
  if (!bounds || !window.startsAt || !window.endsAt) return 'Not configured';
  const shorten = (time: string) => time.endsWith(':00') && time.length === 8 ? time.slice(0, 5) : time;
  return shorten(window.startsAt) + ' – ' + shorten(window.endsAt) + (bounds[1] >= 86400 ? ' (+1 day)' : '');
}
