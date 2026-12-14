import {
    initCapacitorNative,
    isNativeApp,
    exitNativeApp,
    triggerHaptic,
    isNativeSpeechAvailable,
    recognizeNativeSpeech,
    stopNativeSpeech,
} from './capacitor-native';

interface CartItem {
    id: number;
    price: number;
    quantity: number;
    description?: string;
}

interface SpeechRecognitionResultAlternativeLike {
    transcript: string;
}

interface SpeechRecognitionResultLike {
    [index: number]: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
    results?: {
        [index: number]: SpeechRecognitionResultLike;
    };
}

interface SpeechRecognitionErrorEventLike {
    error: string;
}

interface SpeechRecognitionLike {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    maxAlternatives: number;
    onstart: (() => void) | null;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
    interface Window {
        SpeechRecognition?: SpeechRecognitionConstructor;
        webkitSpeechRecognition?: SpeechRecognitionConstructor;
        changeQty: (id: number, delta: number) => void;
        editItem: (id: number) => void;
        confirmRemove: (id: number) => void;
    }
}

const totalDisplay = document.getElementById('totalDisplay') as HTMLElement;
const lastPriceDisplay = document.getElementById('lastPriceDisplay') as HTMLElement;
const listTotal = document.getElementById('listTotal') as HTMLElement;
const openList = document.getElementById('openList') as HTMLButtonElement;
const closeList = document.getElementById('closeList') as HTMLButtonElement;
const listView = document.getElementById('listView') as HTMLElement;
const itemsContainer = document.getElementById('itemsContainer') as HTMLElement;
const itemCount = document.getElementById('itemCount') as HTMLElement;
const toast = document.getElementById('toast') as HTMLElement;
const priceDisplay = document.getElementById('priceDisplay') as HTMLElement;
const descriptionInput = document.getElementById('descriptionInput') as HTMLInputElement;
const micBtn = document.getElementById('micBtn') as HTMLButtonElement | null;
const qtyDisplay = document.getElementById('qtyDisplay') as HTMLElement;
const qtyUp = document.getElementById('qtyUp') as HTMLButtonElement;
const qtyDown = document.getElementById('qtyDown') as HTMLButtonElement;
const addBtn = document.getElementById('addBtn') as HTMLButtonElement;
const editModal = document.getElementById('editModal') as HTMLElement;
const editItemForm = document.getElementById('editItemForm') as HTMLFormElement;
const editDescriptionInput = document.getElementById('editDescriptionInput') as HTMLInputElement;
const editMicBtn = document.getElementById('editMicBtn') as HTMLButtonElement | null;
const editPriceInput = document.getElementById('editPriceInput') as HTMLInputElement;
const editError = document.getElementById('editError') as HTMLElement;
const cancelEditBtn = document.getElementById('cancelEditBtn') as HTMLButtonElement;
const exitBtn = document.getElementById('exitBtn') as HTMLButtonElement | null;
const backspaceBtn = document.getElementById('backspaceBtn') as HTMLButtonElement | null;
const clearBtn = document.getElementById('clearBtn') as HTMLButtonElement | null;
const descriptionContainer = document.querySelector('.description-container') as HTMLElement | null;
const editDescContainer = document.querySelector('.edit-desc-container') as HTMLElement | null;

// In-app confirm elements
const confirmModal = document.getElementById('confirmModal') as HTMLElement;
const confirmTitle = document.getElementById('confirmTitle') as HTMLElement;
const confirmMessage = document.getElementById('confirmMessage') as HTMLElement;
const cancelConfirmBtn = document.getElementById('cancelConfirmBtn') as HTMLButtonElement;
const actionConfirmBtn = document.getElementById('actionConfirmBtn') as HTMLButtonElement;
let onConfirmAction: (() => void) | null = null;

// v. 1.23: Funzione clamp per la quantità (min 1, max 99)
function clampQuantity(val: number, delta = 0, min = 1, max = 99): number {
    const next = Number(val) + delta;
    if (next < min) return min;
    if (next > max) return max;
    return next;
}

let cart: CartItem[] = JSON.parse(localStorage.getItem('cart') || '[]') || [];
cart = cart.map(item => ({ ...item, quantity: clampQuantity(item.quantity || 1) }));

let lastPrice = parseFloat(localStorage.getItem('lastPrice') || '') || 0;
let currentInput = "0,00";
let currentQty = 1;
let toastTimeout: ReturnType<typeof setTimeout> | null = null;
let editingItemId: number | null = null;
let editingDefaultLabel: string | null = null;

// v. 1.23: Scorrimento rapido continuo su pressione prolungata delle frecce quantità
let qtyHoldTimer: ReturnType<typeof setTimeout> | null = null;
let qtyHoldInterval: ReturnType<typeof setInterval> | null = null;

function stopQtyHold(): void {
    if (qtyHoldTimer) {
        clearTimeout(qtyHoldTimer);
        qtyHoldTimer = null;
    }
    if (qtyHoldInterval) {
        clearInterval(qtyHoldInterval);
        qtyHoldInterval = null;
    }
}

function startQtyHold(delta: number): void {
    stopQtyHold();
    const prevQty = currentQty;
    currentQty = clampQuantity(currentQty, delta);
    if (currentQty !== prevQty) {
        triggerHaptic('light');
    }
    qtyDisplay.innerText = String(currentQty);
    qtyHoldTimer = setTimeout(() => {
        qtyHoldInterval = setInterval(() => {
            const before = currentQty;
            currentQty = clampQuantity(currentQty, delta);
            if (currentQty !== before) {
                triggerHaptic('light');
            }
            qtyDisplay.innerText = String(currentQty);
        }, 75);
    }, 350);
}

qtyUp.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    startQtyHold(1);
});
qtyDown.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    startQtyHold(-1);
});

['pointerup', 'pointerleave', 'pointercancel'].forEach(evt => {
    qtyUp.addEventListener(evt, stopQtyHold);
    qtyDown.addEventListener(evt, stopQtyHold);
});

qtyUp.addEventListener('contextmenu', e => e.preventDefault());
qtyDown.addEventListener('contextmenu', e => e.preventDefault());

// Riconoscimento vocale (nativo Android su APK, Web Speech API su browser)
let isListening = false;
let recognition: SpeechRecognitionLike | null = null;
let isListeningEdit = false;
let recognitionEdit: SpeechRecognitionLike | null = null;
let useNativeSpeech = false;
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

function setVoiceControlsVisible(visible: boolean): void {
    descriptionContainer?.classList.toggle('no-voice', !visible);
    editDescContainer?.classList.toggle('no-voice', !visible);
}

async function initVoiceAvailability(): Promise<void> {
    if (isNativeApp()) {
        useNativeSpeech = await isNativeSpeechAvailable();
        setVoiceControlsVisible(useNativeSpeech || Boolean(SpeechRec));
    } else {
        useNativeSpeech = false;
        setVoiceControlsVisible(Boolean(SpeechRec));
    }
}

void initVoiceAvailability();

function cleanTranscript(raw: string): string {
    if (!raw) return '';
    let cleaned = raw.trim().replace(/[.,;:!?]+$/, '');
    if (cleaned.length > 0) {
        cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return cleaned.slice(0, 25);
}

// Tasto vocale nella schermata principale
if (micBtn) {
    micBtn.addEventListener('click', async () => {
        triggerHaptic('light');

        if (useNativeSpeech) {
            if (isListening) {
                await stopNativeSpeech();
                stopListeningUI();
                return;
            }
            isListening = true;
            micBtn.classList.add('listening');
            descriptionInput.placeholder = 'Parla ora...';
            const res = await recognizeNativeSpeech();
            stopListeningUI();
            if (res.transcript) {
                descriptionInput.value = cleanTranscript(res.transcript);
            } else if (res.error) {
                showToast(res.error);
            }
            return;
        }

        if (!SpeechRec) {
            setVoiceControlsVisible(false);
            showToast('Riconoscimento vocale non supportato');
            return;
        }

        if (isListening) {
            if (recognition) {
                try { recognition.stop(); } catch (_e) {}
            }
            stopListeningUI();
            return;
        }

        try {
            recognition = new SpeechRec();
            recognition.lang = 'it-IT';
            recognition.continuous = false;
            recognition.interimResults = false;
            recognition.maxAlternatives = 1;

            recognition.onstart = () => {
                isListening = true;
                micBtn.classList.add('listening');
                descriptionInput.placeholder = 'Parla ora...';
            };

            recognition.onresult = (event) => {
                const raw = event.results && event.results[0] && event.results[0][0] && event.results[0][0].transcript;
                if (raw) {
                    descriptionInput.value = cleanTranscript(raw);
                }
            };

            recognition.onerror = (event) => {
                stopListeningUI();
                if (event.error !== 'no-speech' && event.error !== 'aborted') {
                    showToast('Errore nel comando vocale');
                }
            };

            recognition.onend = () => {
                stopListeningUI();
            };

            recognition.start();
        } catch (_e) {
            stopListeningUI();
            showToast('Impossibile avviare il microfono');
        }
    });
}

function stopListeningUI(): void {
    isListening = false;
    if (micBtn) micBtn.classList.remove('listening');
    if (descriptionInput) descriptionInput.placeholder = 'Descrizione (max 25 caratteri)';
}

// Tasto vocale nella finestra Modifica Articolo
if (editMicBtn) {
    editMicBtn.addEventListener('click', async () => {
        triggerHaptic('light');

        if (useNativeSpeech) {
            if (isListeningEdit) {
                await stopNativeSpeech();
                stopListeningEditUI();
                return;
            }
            isListeningEdit = true;
            editMicBtn.classList.add('listening');
            editDescriptionInput.placeholder = 'Parla ora...';
            const res = await recognizeNativeSpeech();
            stopListeningEditUI();
            if (res.transcript) {
                editDescriptionInput.value = cleanTranscript(res.transcript);
                editingDefaultLabel = null;
            } else if (res.error) {
                showToast(res.error);
            }
            return;
        }

        if (!SpeechRec) {
            setVoiceControlsVisible(false);
            showToast('Riconoscimento vocale non supportato');
            return;
        }

        if (isListeningEdit) {
            if (recognitionEdit) {
                try { recognitionEdit.stop(); } catch (_e) {}
            }
            stopListeningEditUI();
            return;
        }

        try {
            recognitionEdit = new SpeechRec();
            recognitionEdit.lang = 'it-IT';
            recognitionEdit.continuous = false;
            recognitionEdit.interimResults = false;
            recognitionEdit.maxAlternatives = 1;

            recognitionEdit.onstart = () => {
                isListeningEdit = true;
                editMicBtn.classList.add('listening');
                editDescriptionInput.placeholder = 'Parla ora...';
            };

            recognitionEdit.onresult = (event) => {
                const raw = event.results && event.results[0] && event.results[0][0] && event.results[0][0].transcript;
                if (raw) {
                    editDescriptionInput.value = cleanTranscript(raw);
                    editingDefaultLabel = null;
                }
            };

            recognitionEdit.onerror = (event) => {
                stopListeningEditUI();
                if (event.error !== 'no-speech' && event.error !== 'aborted') {
                    showToast('Errore nel comando vocale');
                }
            };

            recognitionEdit.onend = () => {
                stopListeningEditUI();
            };

            recognitionEdit.start();
        } catch (_e) {
            stopListeningEditUI();
            showToast('Impossibile avviare il microfono');
        }
    });
}

function stopListeningEditUI(): void {
    isListeningEdit = false;
    if (editMicBtn) editMicBtn.classList.remove('listening');
    if (editDescriptionInput) editDescriptionInput.placeholder = '';
}

updateUI();

function deleteOneChar(): void {
    if (currentInput !== "0,00") {
        currentInput = currentInput.slice(0, -1);
        if (!currentInput || currentInput === "0") {
            currentInput = "0,00";
        }
        formatDisplayInput();
    }
}

// Tastierino numerico (cifre e virgola con gestione smart di 0,00 e zeri iniziali)
document.querySelectorAll('.key-btn:not([data-key="back"])').forEach(btn => {
    btn.addEventListener('click', () => {
        descriptionInput.blur();
        const key = btn.getAttribute('data-key');
        if (!key) return;
        triggerHaptic('light');

        if (key === ',') {
            if (currentInput === "0,00") {
                currentInput = "0,";
            } else if (!currentInput.includes(',')) {
                currentInput += ',';
            }
        } else {
            if (currentInput === "0,00") {
                currentInput = key;
            } else if (currentInput === "0") {
                currentInput = key === '0' ? "0" : key;
            } else if (currentInput.includes(',')) {
                const decimalPart = currentInput.split(',')[1];
                if (decimalPart.length < 2) {
                    currentInput += key;
                }
            } else {
                const integerDigits = currentInput.replace(/\D/g, '').length;
                if (integerDigits < 4) {
                    currentInput += key;
                }
            }
        }
        formatDisplayInput();
    });
});

// Tasto Backspace (⌫): tap breve cancella 1 cifra, pressione prolungata azzera a 0,00
if (backspaceBtn) {
    let backspaceHoldTimer: ReturnType<typeof setTimeout> | null = null;
    let backspaceLongPressed = false;
    let backspacePointerActive = false;

    const clearBackspaceTimer = () => {
        if (backspaceHoldTimer) {
            clearTimeout(backspaceHoldTimer);
            backspaceHoldTimer = null;
        }
    };

    backspaceBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        descriptionInput.blur();
        backspacePointerActive = true;
        backspaceLongPressed = false;
        clearBackspaceTimer();
        backspaceHoldTimer = setTimeout(() => {
            backspaceLongPressed = true;
            if (currentInput !== "0,00") {
                currentInput = "0,00";
                formatDisplayInput();
                triggerHaptic('medium');
            }
        }, 450);
    });

    backspaceBtn.addEventListener('pointerup', () => {
        clearBackspaceTimer();
        if (backspacePointerActive && !backspaceLongPressed) {
            triggerHaptic('light');
            deleteOneChar();
        }
        backspacePointerActive = false;
    });

    ['pointerleave', 'pointercancel'].forEach(evt => {
        backspaceBtn.addEventListener(evt, () => {
            clearBackspaceTimer();
            backspacePointerActive = false;
        });
    });

    backspaceBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerHaptic('light');
            deleteOneChar();
        }
    });

    backspaceBtn.addEventListener('contextmenu', e => e.preventDefault());
}

function formatNumberWithThousands(numStr: string): string {
    if (numStr === "0,00") return "0,00";
    const parts = numStr.split(',');
    const intFormatted = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return parts.length > 1 ? `${intFormatted},${parts[1]}` : intFormatted;
}

function formatDisplayInput(): void {
    priceDisplay.innerText = formatNumberWithThousands(currentInput);
}

function formatCurrency(val: number): string {
    const fixed = (Number.isFinite(val) ? val : 0).toFixed(2);
    const [intPart, decPart] = fixed.split('.');
    const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${intFormatted},${decPart} €`;
}

addBtn.addEventListener('click', () => {
    const cleanStr = currentInput.replace(/\./g, '').replace(',', '.');
    const numericVal = parseFloat(cleanStr);
    if (isNaN(numericVal) || numericVal <= 0) {
        triggerHaptic('medium');
        showToast("Inserisci un prezzo valido");
        return;
    }

    const description = descriptionInput.value.trim().slice(0, 25);
    const addedItem: CartItem = { id: Date.now(), price: numericVal, quantity: currentQty, description };
    cart.unshift(addedItem);
    lastPrice = numericVal;
    triggerHaptic('success');
    saveAndRender();
    showToast(`Aggiunto: ${formatCurrency(numericVal)} (x${currentQty})`, () => {
        const addedIndex = cart.findIndex(item => item.id === addedItem.id);
        if (addedIndex === -1) return false;
        cart.splice(addedIndex, 1);
        lastPrice = cart.length > 0 ? cart[0].price : 0;
        saveAndRender();
        return true;
    });

    currentInput = "0,00";
    currentQty = 1;
    qtyDisplay.innerText = "1";
    descriptionInput.value = "";
    formatDisplayInput();
});

function saveAndRender(): void {
    localStorage.setItem('cart', JSON.stringify(cart));
    localStorage.setItem('lastPrice', String(lastPrice));
    updateUI();
}

function updateUI(): void {
    const total = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const totalItemsCount = cart.reduce((sum, item) => sum + item.quantity, 0);
    const formattedTotal = formatCurrency(total);
    const formattedLast = formatCurrency(lastPrice);

    totalDisplay.innerText = formattedTotal;
    lastPriceDisplay.innerText = formattedLast;
    listTotal.innerText = "Tot: " + formattedTotal;
    itemCount.innerText = String(totalItemsCount);

    if (clearBtn) {
        const isEmpty = cart.length === 0;
        clearBtn.disabled = isEmpty;
        clearBtn.setAttribute('aria-disabled', String(isEmpty));
    }

    itemsContainer.innerHTML = cart.length === 0 ? '<p style="text-align:center; color:#777; margin-top:30px;">Carrello vuoto</p>' : '';

    cart.forEach((item, index) => {
        const subtotal = formatCurrency(item.price * item.quantity);
        const unitPrice = formatCurrency(item.price);
        const row = document.createElement('div');
        row.className = 'item-row';
        const displayDescription = item.description && item.description.trim()
            ? item.description.trim()
            : `Art. ${cart.length - index}`;

        row.innerHTML = `
            <div class="item-top-row">
                <strong class="item-name" title="${escapeHtml(displayDescription)}">${escapeHtml(displayDescription)}</strong>
            </div>
            <div class="item-bottom-row">
                <div class="item-price-line">
                    <span>${unitPrice} cad.</span>
                    <button class="edit-price-btn" type="button" onclick="editItem(${item.id})" aria-label="Modifica articolo ${cart.length - index}" title="Modifica descrizione e prezzo">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M12 20h9"/>
                            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>
                        </svg>
                    </button>
                </div>
                <div class="qty-controls">
                    <button class="qty-btn" onclick="changeQty(${item.id}, -1)" aria-label="Diminuisci quantità">−</button>
                    <span class="qty-val">${item.quantity}</span>
                    <button class="qty-btn" onclick="changeQty(${item.id}, 1)" aria-label="Aumenta quantità">+</button>
                </div>
                <div class="item-subtotal-actions">
                    <div class="item-subtotal">${subtotal}</div>
                    <button class="item-del-btn" type="button" onclick="confirmRemove(${item.id})" aria-label="Elimina articolo" title="Elimina articolo">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <line x1="18" y1="6" x2="6" y2="18"></line>
                            <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                    </button>
                </div>
            </div>
        `;
        itemsContainer.appendChild(row);
    });
}

window.changeQty = function(id: number, delta: number): void {
    const item = cart.find(i => i.id === id);
    if (item) {
        const nextQty = clampQuantity(item.quantity, delta);
        if (nextQty !== item.quantity) {
            triggerHaptic('light');
            item.quantity = nextQty;
            saveAndRender();
        }
    }
};

function escapeHtml(value: string): string {
    const map: Record<string, string> = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    };
    return String(value).replace(/[&<>"']/g, character => map[character]);
}

window.editItem = function(id: number): void {
    const item = cart.find(i => i.id === id);
    if (!item) return;

    const articleIndex = cart.findIndex(i => i.id === id);
    const articleNumber = cart.length - articleIndex;
    const articleLabel = `Art. ${articleNumber}`;

    editingItemId = id;
    editDescriptionInput.placeholder = '';
    editPriceInput.placeholder = '';

    const hasCustomDescription = Boolean(item.description && item.description.trim());
    editingDefaultLabel = hasCustomDescription ? null : articleLabel;
    editDescriptionInput.value = hasCustomDescription && item.description ? item.description.trim() : articleLabel;

    const fixed = item.price.toFixed(2);
    const [intP, decP] = fixed.split('.');
    const formattedInt = intP.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    editPriceInput.value = `${formattedInt},${decP}`;

    editError.textContent = '';
    editModal.classList.add('active');
    editModal.setAttribute('aria-hidden', 'false');
    editDescriptionInput.focus({ preventScroll: true });
    const cursorEnd = editDescriptionInput.value.length;
    editDescriptionInput.setSelectionRange(cursorEnd, cursorEnd);
};

function closeEditModal(): void {
    if (isListeningEdit && useNativeSpeech) {
        void stopNativeSpeech();
    }
    if (recognitionEdit) {
        try { recognitionEdit.stop(); } catch (_e) {}
    }
    stopListeningEditUI();
    editModal.classList.remove('active');
    editModal.setAttribute('aria-hidden', 'true');
    editItemForm.reset();
    editError.textContent = '';
    editingItemId = null;
    editingDefaultLabel = null;
}

cancelEditBtn.addEventListener('click', closeEditModal);

editModal.addEventListener('click', event => {
    if (event.target === editModal) closeEditModal();
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        if (editModal.classList.contains('active')) closeEditModal();
        if (confirmModal.classList.contains('active')) closeConfirmModal();
    }
});

editItemForm.addEventListener('submit', event => {
    event.preventDefault();
    const item = cart.find(i => i.id === editingItemId);
    if (!item) {
        closeEditModal();
        return;
    }

    const enteredDescription = editDescriptionInput.value.trim();
    const enteredPrice = editPriceInput.value.trim();

    if (enteredDescription.length > 25) {
        editError.textContent = 'La descrizione può contenere al massimo 25 caratteri.';
        editDescriptionInput.focus();
        return;
    }

    const normalizedPrice = enteredPrice.replace(/\./g, '');
    if (!/^\d{1,4}(?:[.,]\d{1,2})?$/.test(normalizedPrice)) {
        editError.textContent = 'Prezzo non valido: usa fino a 4 cifre intere e 2 decimali, ad esempio 1.250,00 o 12,50.';
        editPriceInput.focus();
        return;
    }

    const newPrice = Number(normalizedPrice.replace(',', '.'));
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
        editError.textContent = 'Il prezzo deve essere maggiore di zero.';
        editPriceInput.focus();
        return;
    }

    item.description = editingDefaultLabel && enteredDescription === editingDefaultLabel
        ? ''
        : enteredDescription;
    item.price = newPrice;
    if (cart[0] && cart[0].id === item.id) {
        lastPrice = newPrice;
    }

    closeEditModal();
    saveAndRender();
    showToast('Articolo aggiornato', null, 2000);
});

function showInAppConfirm(title: string, message: string, confirmBtnLabel: string, onConfirm: () => void): void {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    actionConfirmBtn.textContent = confirmBtnLabel;
    onConfirmAction = onConfirm;
    confirmModal.classList.add('active');
    confirmModal.setAttribute('aria-hidden', 'false');
}

function closeConfirmModal(): void {
    confirmModal.classList.remove('active');
    confirmModal.setAttribute('aria-hidden', 'true');
    onConfirmAction = null;
}

cancelConfirmBtn.addEventListener('click', closeConfirmModal);
actionConfirmBtn.addEventListener('click', () => {
    if (typeof onConfirmAction === 'function') {
        onConfirmAction();
    }
    closeConfirmModal();
});
confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) closeConfirmModal();
});

window.confirmRemove = function(id: number): void {
    const item = cart.find(i => i.id === id);
    const name = item && item.description && item.description.trim() ? item.description.trim() : 'questo articolo';
    showInAppConfirm('Elimina articolo', `Vuoi rimuovere "${name}" dal carrello?`, 'Elimina', () => {
        const wasLatest = cart[0] && cart[0].id === id;
        cart = cart.filter(i => i.id !== id);
        if (cart.length === 0) {
            lastPrice = 0;
        } else if (wasLatest) {
            lastPrice = cart[0].price;
        }
        saveAndRender();
    });
};

openList.addEventListener('click', (e) => {
    e.preventDefault();
    listView.classList.add('active');
});

closeList.addEventListener('click', (e) => {
    e.preventDefault();
    listView.classList.remove('active');
});

if (exitBtn) {
    exitBtn.addEventListener('click', (e) => {
        e.preventDefault();
        triggerHaptic('light');
        showInAppConfirm(
            'Esci da PrestoSpesa',
            "Vuoi chiudere l'applicazione? Il carrello rimarrà salvato.",
            'Esci',
            () => {
                void (async () => {
                    const exited = await exitNativeApp();
                    if (!exited) {
                        window.close();
                        showToast('Puoi chiudere questa scheda del browser', null, 2500);
                    }
                })();
            }
        );
    });
}

if (clearBtn) {
    clearBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (cart.length === 0) return;
        triggerHaptic('light');
        showInAppConfirm('Svuota carrello', 'Sei sicuro di voler svuotare interamente il carrello?', 'Svuota', () => {
            cart = [];
            lastPrice = 0;
            saveAndRender();
        });
    });
}

function positionToast(): void {
    const container = document.querySelector('.container');
    const keypad = document.querySelector('.keypad');
    if (!container || !keypad) return;
    const addRect = addBtn.getBoundingClientRect();
    const keypadRect = keypad.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const midpoint = (addRect.bottom + keypadRect.top) / 2;
    toast.style.top = `${midpoint - containerRect.top}px`;
}

function showToast(msg: string, onUndo: (() => boolean) | null = null, duration = 4000): void {
    if (toastTimeout) clearTimeout(toastTimeout);
    toast.replaceChildren();

    const message = document.createElement('div');
    message.className = 'toast-message';
    message.textContent = msg;
    toast.appendChild(message);

    if (typeof onUndo === 'function') {
        const undoButton = document.createElement('button');
        undoButton.type = 'button';
        undoButton.className = 'toast-undo-btn';
        undoButton.textContent = 'ANNULLA';
        undoButton.addEventListener('click', () => {
            if (toastTimeout) clearTimeout(toastTimeout);
            const undone = onUndo();
            toast.replaceChildren();
            const feedback = document.createElement('div');
            feedback.className = 'toast-message';
            feedback.textContent = undone ? 'Inserimento annullato' : 'Articolo non più presente';
            toast.appendChild(feedback);
            toast.classList.add('show');
            positionToast();
            toastTimeout = setTimeout(() => toast.classList.remove('show'), 1800);
        });
        toast.appendChild(undoButton);
    }

    toast.classList.add('show');
    positionToast();
    toastTimeout = setTimeout(() => toast.classList.remove('show'), duration);
}

// Inizializzazione comportamento nativo Android (Capacitor)
initCapacitorNative({
    isConfirmModalOpen: () => confirmModal.classList.contains('active'),
    closeConfirmModal,
    isEditModalOpen: () => editModal.classList.contains('active'),
    closeEditModal,
    isListViewOpen: () => listView.classList.contains('active'),
    closeListView: () => listView.classList.remove('active'),
    blurActiveInput: () => {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
            activeEl.blur();
            return true;
        }
        return false;
    },
    showToast,
});

// Schermata di avvio (Splash Screen): visibile 800 ms, poi fade-out fluido e rimozione dal DOM
function initSplashScreen(): void {
    const splash = document.getElementById('splashScreen');
    if (!splash) return;

    const SPLASH_DURATION_MS = 800;
    const FADE_OUT_MS = 280;

    setTimeout(() => {
        splash.classList.add('fade-out');
        let removed = false;
        const removeSplash = () => {
            if (removed) return;
            removed = true;
            splash.remove();
        };
        splash.addEventListener('transitionend', removeSplash, { once: true });
        setTimeout(removeSplash, FADE_OUT_MS + 60);
    }, SPLASH_DURATION_MS);
}

initSplashScreen();

