import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Keyboard } from '@capacitor/keyboard';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { SpeechRecognition as NativeSpeechRecognition } from '@capacitor-community/speech-recognition';

import { bytesToBase64 } from './export-cart';

export interface NativeNavigationCallbacks {
    isConfirmModalOpen: () => boolean;
    closeConfirmModal: () => void;
    isExportModalOpen: () => boolean;
    closeExportModal: () => void;
    isEditModalOpen: () => boolean;
    closeEditModal: () => void;
    isSelectionModeActive: () => boolean;
    exitSelectionMode: () => void;
    isListViewOpen: () => boolean;
    closeListView: () => void;
    blurActiveInput: () => boolean;
    showToast: (msg: string, onUndo?: (() => boolean) | null, duration?: number) => void;
}

export type HapticKind = 'light' | 'medium' | 'success';

export type ExportSaveStatus = 'saved' | 'cancelled' | 'error';

export interface ExportSaveResult {
    status: ExportSaveStatus;
    via: 'android-picker' | 'web-picker' | 'web-share' | 'web-download';
}

interface SaveFilePickerOptionsLike {
    suggestedName?: string;
    types?: Array<{
        description?: string;
        accept: Record<string, string[]>;
    }>;
}

interface FileSystemWritableFileStreamLike {
    write: (data: Blob | BufferSource | string) => Promise<void>;
    close: () => Promise<void>;
}

interface FileSystemFileHandleLike {
    createWritable: () => Promise<FileSystemWritableFileStreamLike>;
}

declare global {
    interface Window {
        Capacitor?: {
            isNativePlatform?: () => boolean;
        };
        AndroidFileSaver?: {
            saveFileWithPicker?: (requestId: string, fileName: string, base64Data: string, mimeType: string) => void;
            saveFile?: (fileName: string, base64Data: string, mimeType: string) => boolean;
        };
        __onAndroidFileSaveResult?: (requestId: string, status: string) => void;
        showSaveFilePicker?: (options?: SaveFilePickerOptionsLike) => Promise<FileSystemFileHandleLike>;
    }
}

export function isNativeApp(): boolean {
    return Capacitor.isNativePlatform();
}

export async function exitNativeApp(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
        return false;
    }
    try {
        await App.exitApp();
        return true;
    } catch {
        return false;
    }
}

export function triggerHaptic(kind: HapticKind = 'light'): void {
    if (Capacitor.isNativePlatform()) {
        if (kind === 'success') {
            Haptics.notification({ type: NotificationType.Success }).catch(() => {});
        } else if (kind === 'medium') {
            Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
        } else {
            Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        }
        return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
            if (kind === 'success') {
                navigator.vibrate([12, 24, 12]);
            } else if (kind === 'medium') {
                navigator.vibrate(20);
            } else {
                navigator.vibrate(10);
            }
        } catch {
            // Vibrazione ignorata se bloccata dal browser
        }
    }
}

export async function isNativeSpeechAvailable(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) {
        return false;
    }
    try {
        const result = await NativeSpeechRecognition.available();
        return Boolean(result.available);
    } catch {
        return false;
    }
}

export async function recognizeNativeSpeech(): Promise<{ transcript?: string; error?: string }> {
    if (!Capacitor.isNativePlatform()) {
        return { error: 'Riconoscimento vocale nativo non disponibile' };
    }
    try {
        let perm = await NativeSpeechRecognition.checkPermissions();
        if (perm.speechRecognition !== 'granted') {
            perm = await NativeSpeechRecognition.requestPermissions();
        }
        if (perm.speechRecognition !== 'granted') {
            return { error: 'Permesso microfono negato' };
        }

        const result = await NativeSpeechRecognition.start({
            language: 'it-IT',
            maxResults: 1,
            prompt: "Descrivi l'articolo",
            partialResults: false,
            popup: false,
        });
        const transcript = result.matches && result.matches[0] ? result.matches[0] : '';
        return { transcript };
    } catch (err) {
        const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        if (message.includes('no match') || message.includes('cancel') || message.includes('timeout')) {
            return {};
        }
        return { error: 'Errore nel comando vocale' };
    }
}

export async function stopNativeSpeech(): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
        return;
    }
    try {
        await NativeSpeechRecognition.stop();
    } catch {
        // Ignora errori se non in ascolto
    }
}

/**
 * Helper predisposto per l'eventuale registrazione di un Service Worker:
 * salta automaticamente la registrazione quando l'app gira in ambiente nativo Capacitor.
 */
export function registerServiceWorkerIfWeb(swPath = './sw.js'): void {
    if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register(swPath).catch(() => {});
        });
    }
}

const pendingAndroidSaveResolvers = new Map<string, (status: ExportSaveStatus) => void>();

if (typeof window !== 'undefined') {
    window.__onAndroidFileSaveResult = (requestId: string, status: string) => {
        const resolver = pendingAndroidSaveResolvers.get(requestId);
        if (!resolver) return;
        pendingAndroidSaveResolvers.delete(requestId);
        if (status === 'saved' || status === 'cancelled') {
            resolver(status);
        } else {
            resolver('error');
        }
    };
}

function saveViaAndroidPicker(fileName: string, bytes: Uint8Array, mimeType: string): Promise<ExportSaveStatus> {
    return new Promise((resolve) => {
        const bridge = window.AndroidFileSaver;
        if (!bridge || typeof bridge.saveFileWithPicker !== 'function') {
            resolve('error');
            return;
        }
        const requestId = `save_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        pendingAndroidSaveResolvers.set(requestId, resolve);
        try {
            const base64 = bytesToBase64(bytes);
            bridge.saveFileWithPicker(requestId, fileName, base64, mimeType);
        } catch {
            pendingAndroidSaveResolvers.delete(requestId);
            resolve('error');
        }
    });
}

export async function saveExportedFile(
    fileName: string,
    bytes: Uint8Array,
    mimeType: string,
    extension: string,
    description: string
): Promise<ExportSaveResult> {
    // 1. APK Android: apre la finestra nativa di sistema "Salva con nome" (ACTION_CREATE_DOCUMENT)
    if (
        typeof window !== 'undefined' &&
        window.AndroidFileSaver &&
        typeof window.AndroidFileSaver.saveFileWithPicker === 'function'
    ) {
        const status = await saveViaAndroidPicker(fileName, bytes, mimeType);
        return { status, via: 'android-picker' };
    }

    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });

    // 2. Browser desktop/web con File System Access API: apre la finestra nativa "Salva con nome"
    if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: fileName,
                types: [
                    {
                        description,
                        accept: { [mimeType]: [extension] },
                    },
                ],
            });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            return { status: 'saved', via: 'web-picker' };
        } catch (err) {
            const errName = err instanceof DOMException || err instanceof Error ? err.name : '';
            if (errName === 'AbortError') {
                return { status: 'cancelled', via: 'web-picker' };
            }
            // Se bloccato da iframe cross-origin (SecurityError) o non supportato, passa al passo successivo
        }
    }

    // 3. Browser mobile con Web Share API (file): permette di scegliere dove salvare/inviare il file
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
        try {
            const file = new File([blob], fileName, { type: mimeType });
            if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: fileName,
                });
                return { status: 'saved', via: 'web-share' };
            }
        } catch (err) {
            const errName = err instanceof DOMException || err instanceof Error ? err.name : '';
            if (errName === 'AbortError') {
                return { status: 'cancelled', via: 'web-share' };
            }
        }
    }

    // 4. Fallback universale: download browser
    try {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
            link.remove();
            URL.revokeObjectURL(url);
        }, 1200);
        return { status: 'saved', via: 'web-download' };
    } catch {
        return { status: 'error', via: 'web-download' };
    }
}

export function initCapacitorNative(callbacks: NativeNavigationCallbacks): void {
    if (!Capacitor.isNativePlatform()) {
        return;
    }

    // Configura la barra di stato coerente con il tema scuro di PrestoSpesa
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    if (Capacitor.getPlatform() === 'android') {
        StatusBar.setBackgroundColor({ color: '#1f1f1f' }).catch(() => {});
    }

    // Gestione del tasto Indietro hardware di Android senza chiusure accidentali
    let lastBackPress = 0;

    App.addListener('backButton', () => {
        if (callbacks.isConfirmModalOpen()) {
            callbacks.closeConfirmModal();
            return;
        }

        if (callbacks.isExportModalOpen()) {
            callbacks.closeExportModal();
            Keyboard.hide().catch(() => {});
            return;
        }

        if (callbacks.isEditModalOpen()) {
            callbacks.closeEditModal();
            Keyboard.hide().catch(() => {});
            return;
        }

        if (callbacks.isSelectionModeActive()) {
            callbacks.exitSelectionMode();
            return;
        }

        if (callbacks.isListViewOpen()) {
            callbacks.closeListView();
            return;
        }

        if (callbacks.blurActiveInput()) {
            Keyboard.hide().catch(() => {});
            return;
        }

        const now = Date.now();
        if (now - lastBackPress < 2000) {
            App.exitApp();
        } else {
            lastBackPress = now;
            callbacks.showToast('Premi ancora Indietro per uscire', null, 2000);
        }
    });
}
