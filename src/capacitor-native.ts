import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Keyboard } from '@capacitor/keyboard';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { SpeechRecognition as NativeSpeechRecognition } from '@capacitor-community/speech-recognition';

export interface NativeNavigationCallbacks {
    isConfirmModalOpen: () => boolean;
    closeConfirmModal: () => void;
    isEditModalOpen: () => boolean;
    closeEditModal: () => void;
    isListViewOpen: () => boolean;
    closeListView: () => void;
    blurActiveInput: () => boolean;
    showToast: (msg: string, onUndo?: (() => boolean) | null, duration?: number) => void;
}

export type HapticKind = 'light' | 'medium' | 'success';

declare global {
    interface Window {
        Capacitor?: {
            isNativePlatform?: () => boolean;
        };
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

        if (callbacks.isEditModalOpen()) {
            callbacks.closeEditModal();
            Keyboard.hide().catch(() => {});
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
