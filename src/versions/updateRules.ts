import type { StoreUpdateInfo } from "./appUpdates";

/** "Más tarde" esconde el aviso de esa versión por un día; al iniciar sesión de nuevo se vuelve a mostrar. */
export const SNOOZE_MS = 24 * 60 * 60 * 1000;
export const SNOOZE_STORAGE_KEY = "qualitzer:update-snooze";

export interface UpdateSnooze {
  /** versionCode de Google Play que se pospuso (null si Play no lo informó). */
  versionCode: number | null;
  until: number;
}

export function parseSnooze(raw: string | null): UpdateSnooze | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<UpdateSnooze>;
    const versionCode = value.versionCode === null ? null : typeof value.versionCode === "number" && Number.isSafeInteger(value.versionCode) ? value.versionCode : undefined;
    return versionCode !== undefined && typeof value.until === "number" && Number.isFinite(value.until) ? { versionCode, until: value.until } : null;
  } catch { return null; }
}

/**
 * Se muestra el aviso si Google Play tiene una versión más nueva que la instalada.
 * Al iniciar sesión (login) se muestra siempre; al reabrir la app se respeta "Más tarde" durante un día para esa versión.
 */
export function shouldShowUpdatePrompt(info: StoreUpdateInfo, installedVersionCode: number | null, snooze: UpdateSnooze | null, now: number, fromLogin: boolean): boolean {
  if (!info.available && !info.inProgress) return false;
  if (info.storeVersionCode !== null && installedVersionCode !== null && info.storeVersionCode <= installedVersionCode) return false;
  if (fromLogin || !snooze) return true;
  return !(snooze.versionCode === info.storeVersionCode && now < snooze.until);
}

/** versionCode que informa Google Play (número o texto); null si no es un entero positivo. */
export function parseStoreVersionCode(value: unknown): number | null {
  const code = typeof value === "number" ? value : typeof value === "string" && /^\d{1,10}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(code) && code > 0 ? code : null;
}

/** Google Play responde con error si la app no se instaló desde Play (por ejemplo, con el código QR). */
export function isNotFromPlay(message: string): boolean {
  return /ERROR_APP_NOT_OWNED|ERROR_INSTALL_NOT_ALLOWED|ERROR_API_NOT_AVAILABLE|-10\b|-3\b|not owned|install.*not allowed/i.test(message);
}

export function snoozeFor(info: StoreUpdateInfo, now: number): UpdateSnooze {
  return { versionCode: info.storeVersionCode, until: now + SNOOZE_MS };
}
