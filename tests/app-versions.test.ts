import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import type { StoreUpdateInfo } from "../src/versions/appUpdates";
import { isNotFromPlay, parseSnooze, parseStoreVersionCode, shouldShowUpdatePrompt, SNOOZE_MS, snoozeFor } from "../src/versions/updateRules";
import { compareVersions, installedHistory, VERSION_HISTORY } from "../src/versions/versionHistory";

const appVersion = JSON.parse(readFileSync(resolve(__dirname, "../app.json"), "utf8")).expo.version as string;
const info = (patch: Partial<StoreUpdateInfo> = {}): StoreUpdateInfo => ({ available: true, storeVersionCode: 170, inProgress: false, inAppAllowed: true, ...patch });

test("el historial tiene la versión de app.json, ordenado de la más nueva a la más antigua y con fechas válidas", () => {
  assert.ok(VERSION_HISTORY.some(entry => entry.version === appVersion), `Falta la versión ${appVersion} en src/versions/versionHistory.ts`);
  for (let index = 1; index < VERSION_HISTORY.length; index += 1) assert.ok(compareVersions(VERSION_HISTORY[index - 1]!.version, VERSION_HISTORY[index]!.version) > 0);
  for (const entry of VERSION_HISTORY) {
    assert.match(entry.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(entry.notes.length > 0 && entry.notes.every(note => note.trim().length > 0));
  }
});

test("compara versiones por número y muestra solo las instaladas", () => {
  assert.ok(compareVersions("1.0.10", "1.0.9") > 0);
  assert.equal(compareVersions("1.0.162", "1.0.162"), 0);
  assert.ok(compareVersions("1.0.99", "1.1.0") < 0);
  assert.deepEqual(installedHistory("1.0.160").map(entry => entry.version).slice(0, 2), ["1.0.160", "1.0.159"]);
  assert.equal(installedHistory(null).length, VERSION_HISTORY.length);
});

test("el aviso aparece solo con una versión más nueva en Google Play", () => {
  assert.equal(shouldShowUpdatePrompt(info(), 163, null, 0, false), true);
  assert.equal(shouldShowUpdatePrompt(info({ available: false }), 163, null, 0, true), false, "sin versión nueva");
  assert.equal(shouldShowUpdatePrompt(info({ storeVersionCode: 163 }), 163, null, 0, true), false, "Play informa la misma versión");
  assert.equal(shouldShowUpdatePrompt(info({ available: false, inProgress: true }), 163, null, 0, false), true, "una actualización a medio instalar");
  assert.equal(shouldShowUpdatePrompt(info({ storeVersionCode: null }), 163, null, 0, false), true, "Play no informó el código");
});

test("«Más tarde» pospone esa versión un día al reabrir la app, pero al iniciar sesión se vuelve a mostrar", () => {
  const now = 1_000_000;
  const snooze = snoozeFor(info(), now);
  assert.deepEqual(snooze, { versionCode: 170, until: now + SNOOZE_MS });
  assert.equal(shouldShowUpdatePrompt(info(), 163, snooze, now + 1000, false), false);
  assert.equal(shouldShowUpdatePrompt(info(), 163, snooze, now + SNOOZE_MS + 1, false), true, "pasado el día");
  assert.equal(shouldShowUpdatePrompt(info({ storeVersionCode: 171 }), 163, snooze, now + 1000, false), true, "otra versión nueva");
  assert.equal(shouldShowUpdatePrompt(info(), 163, snooze, now + 1000, true), true, "al iniciar sesión");
  assert.deepEqual(parseSnooze(JSON.stringify(snooze)), snooze);
  for (const raw of [null, "", "x", "{}", JSON.stringify({ versionCode: "170", until: 1 }), JSON.stringify({ versionCode: 170 })]) assert.equal(parseSnooze(raw), null, String(raw));
});

test("lee el código de Google Play y reconoce una app instalada fuera de Play", () => {
  assert.equal(parseStoreVersionCode("170"), 170);
  assert.equal(parseStoreVersionCode(170), 170);
  for (const value of ["", "1.0.170", "-1", 0, null, undefined, "abc"]) assert.equal(parseStoreVersionCode(value), null, String(value));
  assert.equal(isNotFromPlay("Install Error(-10): The app is not owned by any user on this device. (https://developer.android.com/reference/com/google/android/play/core/install/model/InstallErrorCode#ERROR_APP_NOT_OWNED)"), true);
  assert.equal(isNotFromPlay("Install Error(-3): The API is not available on this device."), true);
  assert.equal(isNotFromPlay("Network timeout"), false);
});
