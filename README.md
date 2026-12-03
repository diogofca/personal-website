# Diogo Castro Almeida’s personal website

Bilingual Astro website and Flutter Web control room. Firebase Auth and Firestore handle publishing and family membership.

## Run the local preview

Install Node.js, Flutter, Firebase CLI, and Java 21 or later. Run the following in the project root:

```sh
npm ci
```

To build the control room, run this from the `admin` directory:

```sh
flutter pub get
flutter build web --base-href /control/ --output ../public/control --dart-define=USE_EMULATORS=true
```

Start Auth and Firestore in one terminal:

```sh
firebase emulators:start --only auth,firestore --project demo-personal-website
```

In another terminal, at the repository root:

```sh
npm run local:seed
npm run dev
```

Open [the website](http://127.0.0.1:4321/en/) or [the control room](http://127.0.0.1:4321/control/). In the site footer, **Family access** has buttons for preview family, unapproved visitor, and owner. In the control room, choose **Use local preview owner**. Sign out before switching identities in the same tab. The seed can be run again without overwriting existing entries. Emulator data lives in memory by default. To retain edits across restarts, start the emulators with `--import=.firebase/preview --export-on-exit=.firebase/preview` once an export exists, or use just the export flag on the first run.

For a bundled review, run `PUBLIC_USE_EMULATORS=true npm run build` and start `npm run preview` instead of the standalone Auth/Firestore command. This starts all three emulators and serves the build on port 4323 using the future Hosting routing configuration. Run `npm run local:seed` if you have no saved export.

The sample book and writing items are labeled as examples and exist only in the emulator seed. The seed rejects cloud access by using fixed loopback emulator addresses. Keep private reference files in `private-inputs/` if local copies are useful.

The control room's **Documents** section accepts files up to 4 MiB. Document downloads use the same Firestore access rules as their public or family entry. This keeps small attachments on Spark. Travel edits use a place search powered by Open-Meteo and GeoNames, so searching needs an internet connection. Published map data is saved in Firestore.

Open the **Home** entry to replace the homepage illustration with a JPG, PNG, or WebP up to 4 MiB. Add an optional description in either language, then publish to the selected audience. **Use the default illustration** restores the original artwork on publication.

Use **Background quotes** to write short handwritten notes for the website's backdrop. You can enter an optional attribution or translation and publish to either audience. The site cycles through published quotes if there are more than will fit on screen.

## Checks

```sh
npm run check
PUBLIC_USE_EMULATORS=true npm run build
npm run test:rules
```

Rules tests require the running Firestore emulator and use a separate demo project ID. Run `flutter analyze` from `admin`.

## Production setup

The production Firebase project is `diogoalmeida`. The site uses classic Firebase Hosting at [diogoalmeida.web.app](https://diogoalmeida.web.app) and a single Firestore database in Europe. Keep commands for production explicit with `--project diogoalmeida`.

For the owner's first sign-in, open [/control/](https://diogoalmeida.web.app/control/) and continue with Google. The Control Room requires the signed-in user's Firebase UID to match `config/owner`. In the Firebase console, find the intended owner's Google account in **Authentication → Users**, confirm the email, and copy its UID into the `uid` string field of the `config/owner` document in Firestore. Refresh the Control Room after saving the record.

Google and email-link sign-in are configured in Firebase Authentication. Spark limits email link deliveries to five per day across the project. The local Auth emulator generates test links without sending email.

Approve a relative's exact email under **Family access** in the control room. Newly approved Gmail addresses work with Google sign-in. Other domains use a sign-in link to verify access to the inbox. Previous account-code approvals remain listed and can be revoked there. Keep the emulator setup out of the production project.

For a code release, download the web app configuration with `firebase apps:sdkconfig WEB --project diogoalmeida`. Supply its values through the variables in `.env.example` and the corresponding `FIREBASE_*` Dart defines. Build Flutter with `USE_EMULATORS=false` and Astro with `PUBLIC_USE_EMULATORS=false`. Use a separate production output directory and set `hosting.public` to that directory in the release configuration. Deploy with `firebase deploy --config <release-config> --only hosting --project diogoalmeida`. For database permission or index changes, run `firebase deploy --only firestore --project diogoalmeida` from the repository root. Content published from the Control Room goes live directly through Firestore.

To connect a purchased domain later, open **Firebase Hosting → Add custom domain**, follow the DNS instructions, and then add the new domain under **Authentication → Settings → Authorized domains**. The domain can serve the same site and use the same Firebase project. [Firebase's custom domain guide](https://firebase.google.com/docs/hosting/custom-domain)
