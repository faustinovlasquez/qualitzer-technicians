import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { OrderPdfAction, OrderPdfResult } from "../domain/TechnicianRepository";

/** Descarga un .zip del conector al teléfono y abre el menú del sistema para guardarlo o enviarlo (Archivos, WhatsApp, correo…). */
export async function saveAndShareZip(url: string, headers: Record<string, string>, name: string): Promise<void> {
  const target = new File(Paths.cache, name);
  if (target.exists) target.delete();
  let file: File;
  try { file = await File.downloadFileAsync(url, target, { headers }); }
  catch { throw new Error("No se pudo descargar el comprimido. Revisa tu conexión e inténtalo de nuevo."); }
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este teléfono no permite compartir archivos desde la app.");
  await Sharing.shareAsync(file.uri, { mimeType: "application/zip", dialogTitle: "Guardar o enviar las fotos", UTI: "public.zip-archive" });
}

async function downloadPdf(url: string, headers: Record<string, string>, name: string): Promise<File> {
  const target = new File(Paths.cache, name);
  if (target.exists) target.delete();
  try { return await File.downloadFileAsync(url, target, { headers }); }
  catch { throw new Error("No se pudo descargar el PDF. Revisa tu conexión e inténtalo de nuevo."); }
}

async function sharePdf(file: File, title: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este teléfono no permite compartir archivos desde la app.");
  await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", dialogTitle: title, UTI: "com.adobe.pdf" });
}

/** Abre el PDF en el visor del teléfono. En iPhone el menú del sistema ya muestra la vista previa. */
async function viewPdf(file: File): Promise<void> {
  if (Platform.OS !== "android") { await sharePdf(file, "Ver el PDF"); return; }
  // Módulos nativos cargados solo al usarlos (no existen en la web ni en las pruebas).
  const { getContentUriAsync } = require("expo-file-system/legacy") as typeof import("expo-file-system/legacy");
  const IntentLauncher = require("expo-intent-launcher") as typeof import("expo-intent-launcher");
  const contentUri = await getContentUriAsync(file.uri);
  try {
    // 1 = permiso de lectura para la app que abre el PDF.
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", { data: contentUri, type: "application/pdf", flags: 1 });
  } catch {
    throw new Error("No hay una aplicación para ver PDF en este teléfono. Usa \"Compartir\" para abrirlo con otra aplicación.");
  }
}

/** Guarda una copia en la carpeta que elija la persona (por ejemplo Descargas). Devuelve false si cancela. */
async function savePdf(file: File, name: string): Promise<boolean> {
  if (Platform.OS !== "android") { await sharePdf(file, "Guardar el PDF"); return true; }
  let folder: Directory;
  try { folder = await Directory.pickDirectoryAsync(); }
  catch { return false; }
  try {
    const copy = folder.createFile(name, "application/pdf");
    copy.write(await file.bytes());
  } catch {
    throw new Error("No se pudo guardar el PDF en esa carpeta. Elige otra, por ejemplo Descargas.");
  }
  return true;
}

/** Descarga el informe PDF de una OT y lo abre, lo guarda en una carpeta o abre el menú para enviarlo. */
export async function handleOrderPdf(url: string, headers: Record<string, string>, name: string, action: OrderPdfAction): Promise<OrderPdfResult> {
  const file = await downloadPdf(url, headers, name);
  if (action === "view") { await viewPdf(file); return "done"; }
  if (action === "save") return await savePdf(file, name) ? "done" : "cancelled";
  await sharePdf(file, "Guardar o enviar el PDF");
  return "done";
}
