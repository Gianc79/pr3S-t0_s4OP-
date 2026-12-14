import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Keyboard } from '@capacitor/keyboard';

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

declare global {
    interface Window {
        Capacitor?: {
            isNativePlatform?: () => boolean;
        };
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
