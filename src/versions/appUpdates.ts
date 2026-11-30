import Constants from "expo-constants";
import { Linking, Platform } from "react-native";
import { isNotFromPlay, parseStoreVersionCode } from "./updateRules";

/**
 * Actualizaciones de la app:
 * - Versión nueva (APK/AAB): la entrega Google Play. Con la app instalada desde Play se actualiza sin salir de la app
 *   (ventana de Google Play que descarga, instala y vuelve a abrir); si no, se abre la ficha de Play.
 * - Ajuste menor de la misma versión: actualización por internet firmada (expo-updates), se descarga y se reinicia.
 * Los módulos nativos se cargan al usarlos: en la web, Expo Go o las pruebas responden "no disponible" sin fallar.
 */
export const PLAY_PACKAGE = "com.qualitzer.field";
const PLAY_MARKET_URL = `market://details?id=${PLAY_PACKAGE}`;
export const PLAY_WEB_URL = `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}`;

export interface StoreUpdateInfo {
  /** Google Play tiene una versión más nueva que la instalada. */
  available: boolean;
  /** Código de la versión publicada en Google Play (versionCode), si Play lo informa. */
  storeVersionCode: number | null;
  /** Ya hay una actualización descargándose o a medio instalar. */
  inProgress: boolean;
  /** Play permite actualizar desde la app (ventana de Google Play). */
  inAppAllowed: boolean;
}

export type StoreCheck =
  | { status: "checked"; info: StoreUpdateInfo }
  /** La revisión con Google Play no aplica aquí (web, iPhone, Expo Go o instalada con el código QR). */
  | { status: "unsupported" }
  | { status: "failed"; message: string };

export interface OtaInfo {
  enabled: boolean;
  /** Identificador corto del ajuste instalado por internet; null si corre el código original del APK. */
  updateId: string | null;
  createdAt: Date | null;
}

export interface AppUpdateService {
  installedVersion(): string | null;
  installedVersionCode(): number | null;
  checkStore(): Promise<StoreCheck>;
  /** Abre la ventana de Google Play para actualizar sin salir de la app. Devuelve false si no se pudo iniciar. */
  startStoreUpdate(): Promise<boolean>;
  openStore(): Promise<void>;
  otaInfo(): OtaInfo;
  /** Busca y descarga un ajuste por internet; devuelve true si quedó listo para reiniciar. */
  fetchOta(): Promise<boolean>;
  applyOta(): Promise<void>;
}

type InAppUpdatesModule = typeof import("expo-in-app-updates");
type UpdatesModule = typeof import("expo-updates");

function load<T>(loader: () => T): T | null {
  try { return loader(); } catch { return null; }
}

const inAppUpdates = () => Platform.OS === "android" ? load<InAppUpdatesModule>(() => require("expo-in-app-updates")) : null;
const expoUpdates = () => Platform.OS === "web" ? null : load<UpdatesModule>(() => require("expo-updates"));

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "No se pudo consultar Google Play.";
}

export function createAppUpdateService(): AppUpdateService {
  return {
    installedVersion: () => Constants.expoConfig?.version ?? null,
    installedVersionCode: () => parseStoreVersionCode(Constants.expoConfig?.android?.versionCode),
    async checkStore() {
      // Solo en desarrollo: permite simular una versión nueva para probar el aviso en pantalla.
      const simulated = typeof __DEV__ !== "undefined" && __DEV__ ? (globalThis as { __QZ_SIMULATED_STORE_UPDATE__?: StoreUpdateInfo }).__QZ_SIMULATED_STORE_UPDATE__ : undefined;
      if (simulated) return { status: "checked", info: simulated };
      const module = inAppUpdates();
      if (!module || Constants.executionEnvironment === "storeClient") return { status: "unsupported" };
      try {
        const result = await module.checkForUpdate();
        return { status: "checked", info: {
          available: result.updateAvailable === true, storeVersionCode: parseStoreVersionCode(result.storeVersion),
          inProgress: result.updateInProgress === true, inAppAllowed: result.immediateAllowed === true || result.updateInProgress === true,
        } };
      } catch (error) {
        const message = errorMessage(error);
        return isNotFromPlay(message) ? { status: "unsupported" } : { status: "failed", message };
      }
    },
    async startStoreUpdate() {
      const module = inAppUpdates();
      if (!module) return false;
      try { return await module.startUpdate(true); } catch { return false; }
    },
    async openStore() {
      if (Platform.OS === "android") {
        try { await Linking.openURL(PLAY_MARKET_URL); return; } catch { /* Sin la tienda instalada se usa el navegador. */ }
      }
      await Linking.openURL(PLAY_WEB_URL);
    },
    otaInfo() {
      const module = expoUpdates();
      if (!module?.isEnabled) return { enabled: false, updateId: null, createdAt: null };
      return { enabled: true, updateId: module.isEmbeddedLaunch ? null : module.updateId ?? null, createdAt: module.isEmbeddedLaunch ? null : module.createdAt ?? null };
    },
    async fetchOta() {
      const module = expoUpdates();
      if (!module?.isEnabled) return false;
      const check = await module.checkForUpdateAsync();
      if (!check.isAvailable) return false;
      const fetched = await module.fetchUpdateAsync();
      return fetched.isNew === true;
    },
    async applyOta() {
      const module = expoUpdates();
      if (module?.isEnabled) await module.reloadAsync();
    },
  };
}

export const appUpdateService = createAppUpdateService();
