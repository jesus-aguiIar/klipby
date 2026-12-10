# Klipby

Klipby is a clipboard manager for text you want to use on another device. Paste a snippet on your computer, save it, and copy it from your phone. Sign in with the same Google account on both devices to share one history.

**[Open Klipby](https://klipby.netlify.app/)**

## Using Klipby

- **Save and sync.** Paste text into a new clip and choose **Save**. Only saved clips sync. An unfinished draft stays in the browser where you wrote it.
- **Find and reuse.** Search your history, mark favorites, or open a link directly from a clip. Copying preserves plain text, including line breaks and spacing.
- **Work offline.** After the first visit, you can reopen the cached app and work with locally available clips. Pending changes sync when you reconnect and your vault is unlocked.
- **Use it on your phone.** Install Klipby as a progressive web app or use it in your browser. The interface follows your browser language and supports English, French, German, Portuguese, and Spanish.

## Privacy and recovery

Klipby encrypts clips in the browser before sending them to Cloud Firestore. How a new device gets the decryption key depends on whether you enable the vault.

| Setting       | How you open your history on a new device                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Default       | Sign in with Google. Firestore stores the key under your account’s access rules. A Firebase administrator with sufficient privileges can read it.      |
| Vault enabled | Sign in with Google, then enter your original vault password or recovery key. Enabling the vault rotates the key and re-encrypts the existing history. |

Keep the recovery key somewhere you can reach without opening Klipby. Changing the local unlock password later applies to that browser. Losing both the original password and the recovery key prevents recovery on a new device.

For a portable backup, use **Settings** to export your clips and local draft into an encrypted file. The backup has its own password. Export before switching site addresses if you want to take your local draft with you, then import the file at the new address. [Security model and backup details (Spanish)](docs/seguridad.md)

## Run locally

Use Node.js **22.16 or later in the 22.x LTS line**, or a supported newer LTS release, and npm. Node is only needed to develop and build Klipby.

1. Clone the repository, install dependencies, and create your local configuration.

   ```sh
   git clone https://github.com/jesus-aguiIar/klipby.git
   cd klipby
   npm ci
   cp .env.example .env.local
   ```

2. Register a web app in your own Firebase project. Enable **Google** in Authentication, add `127.0.0.1` to the authorized domains for local development, and create the default Firestore database in production mode. Publish the repository’s rules to that database. [Firestore rules](firestore.rules)
3. In the root `.env.local`, set `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_API_KEY`, and `VITE_FIREBASE_APP_ID` from the Firebase **web app** configuration. These values are included in the browser build. Keep service-account credentials out of this file.
4. Run `npm run dev` and open the [local app](http://127.0.0.1:43173) in your browser. On macOS, Google sign-in requires a browser window.

## Deploy to Netlify

Import the repository into Netlify, add the same three environment variables to the build, and authorize your site's domain in Firebase Authentication. The checked-in configuration runs `npm run build:static` and publishes `apps/web/static/dist`. For a manual deploy, upload that entire directory, including `_headers` and `_redirects`. These files set the security headers and allow direct visits to pages such as `/devices` and `/settings`. [Netlify configuration](netlify.toml)

## Development and help

Run `npm run lint` and `npm run typecheck` for static checks. Run `npm test` for unit tests. The full suite also exercises Firestore access rules, cross-device sync, vault recovery, and offline navigation using Firebase emulators and Playwright. [Emulator setup (Spanish)](docs/firebase.md#pruebas-locales) · [Architecture (Spanish)](docs/arquitectura.md)

For usage questions, start with the [in-app help](https://klipby.netlify.app/help). Report bugs in [GitHub Issues](https://github.com/jesus-aguiIar/klipby/issues) and include the browser and steps needed to reproduce the problem. Keep clip contents and recovery keys private.
