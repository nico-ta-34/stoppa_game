# Guida Setup Firebase e Deploy — La Stoppa (PWA)

Questa guida ti spiega passo-passo come attivare il backend serverless gratuito con **Google Firebase Firestore** e pubblicare l'app online per giocare con gli amici.

---

## 1. Creare il progetto nella Firebase Console

1. Vai su [https://console.firebase.google.com/](https://console.firebase.google.com/) e accedi con il tuo account Google.
2. Clicca su **"Aggiungi progetto"** (o *"Create a project"*).
3. Assegna un nome (es. `la-stoppa-pwa`). Puoi disattivare Google Analytics (non serve).
4. Attendi la creazione del progetto e clicca su **"Continua"**.

---

## 2. Registrare la Web App e ottenere `firebaseConfig`

1. Nella dashboard del progetto, clicca sull'icona **Web (`</>`)** per aggiungere un'app web.
2. Inserisci un nickname (es. `La Stoppa Web`). Non serve spuntare Firebase Hosting ora.
3. Clicca su **"Registra app"**.
4. Firebase ti mostrerà un oggetto JavaScript `firebaseConfig`:

```js
const firebaseConfig = {
  apiKey: "AIzaSy...",
  authDomain: "la-stoppa-pwa.firebaseapp.com",
  projectId: "la-stoppa-pwa",
  storageBucket: "la-stoppa-pwa.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef..."
};
```

5. Apri il file `firebase-sync.js` nella cartella dell'app e sostituisci i placeholder `YOUR_...` in `DEFAULT_FIREBASE_CONFIG` con i tuoi valori reali.

---

## 3. Attivare Cloud Firestore

1. Nel menu laterale di Firebase Console vai su **Build → Firestore Database**.
2. Clicca su **"Crea database"**.
3. Scegli la località più vicina (es. **`eur3 (europe-west)`** oppure `europe-west8` Milano).
4. Seleziona **"Avvia in modalità test"** (poi incolleremo subito le regole minime consigliate sotto).
5. Clicca su **"Crea"**.

---

## 4. Impostare le Regole di Sicurezza Minime per `rooms`

Vai nella scheda **Regole** di Firestore Database, sostituisci il contenuto con queste regole e clicca su **"Pubblica"**:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Consente accesso solo alla collezione "rooms" con codice STOP-XXXX
    match /rooms/{roomCode} {
      allow read: if roomCode.matches('^STOP-[A-HJ-NP-Z2-9]{4}$');

      allow create: if roomCode.matches('^STOP-[A-HJ-NP-Z2-9]{4}$')
        && request.resource.data.roomCode == roomCode
        && request.resource.data.hostId is string
        && request.resource.data.players is list
        && request.resource.data.players.size() >= 1
        && request.resource.data.players.size() <= 6;

      allow update: if roomCode.matches('^STOP-[A-HJ-NP-Z2-9]{4}$')
        && request.resource.data.roomCode == roomCode
        && request.resource.data.players is list
        && request.resource.data.players.size() >= 1
        && request.resource.data.players.size() <= 6;

      allow delete: if false;
    }

    // Blocca tutto il resto
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

> **Nota**: queste regole non richiedono login/password (coerentemente con la scelta di accesso rapido via codice stanza) ma limitano la lettura/scrittura ai soli documenti della collezione `rooms` con formato valido `STOP-XXXX`, impedendo cancellazioni e accesso ad altre collezioni. Per partite solo tra amici, il rischio è minimo.

---

## 5. Pubblicare l'App (Hosting HTTPS Gratuito)

L'app è **100% statica** e usa solo path relativi (`./`), quindi puoi caricarla così com'è su qualsiasi servizio HTTPS:

### Opzione A — GitHub Pages (consigliata)
1. Crea un repository pubblico su GitHub (es. `la-stoppa`).
2. Carica tutti i file della cartella nella root del repository (`index.html`, `app.js`, `game.js`, `cards-svg.js`, `firebase-sync.js`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png`).
3. Vai su **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / `/ (root)`**.
4. Dopo ~1 minuto la tua app sarà attiva su `https://TUO-UTENTE.github.io/la-stoppa/`.

### Opzione B — Netlify Drop
1. Vai su [https://app.netlify.com/drop](https://app.netlify.com/drop).
2. Trascina direttamente l'intera cartella del progetto.
3. Ottieni subito un link HTTPS pronto da condividere (es. `https://la-stoppa-xxx.netlify.app`).

### Opzione C — Vercel / Firebase Hosting
- Su **Vercel**: importa il repository GitHub e imposta *Framework Preset: Other* (nessun comando di build, output dir `.`).
- Su **Firebase Hosting**: installa `firebase-tools`, esegui `firebase init hosting` puntando alla cartella corrente (`.` senza sovrascrivere `index.html`), poi `firebase deploy`.

---

## 6. Installare l'App sul Telefono (PWA)

- **iPhone / iPad (Safari)**: apri il link HTTPS → tocca **Condividi** (icona quadrato con freccia) → **Aggiungi alla schermata Home**.
- **Android (Chrome)**: apri il link HTTPS → tocca il menu **`⋮`** → **Installa app** (o **Aggiungi a schermata Home**).

---

## 7. Aggiornare l'App in Futuro

Quando modifichi i file (`app.js`, `game.js`, `cards-svg.js`, `index.html`, ecc.):
1. Incrementa la versione della cache in `sw.js` (es. da `'stoppa-v1'` a `'stoppa-v2'`).
2. Ricarica i file sull'hosting.
3. Grazie alla strategia *network-first* e `skipWaiting()`, gli amici riceveranno automaticamente la nuova versione alla prossima apertura.
