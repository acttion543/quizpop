# Concurrent game validation

New rooms use `answerStorage: "separate"`. Each answer is an immutable server-calculated
document at `quizpopRooms/{pin}/rounds/{createdAt}-{index}/submissions/{encodedUid}`.
The creation timestamp isolates a reused PIN from old answers.

Answer transactions read room metadata and their own answer, then write only their
own answer document. Duplicate requests remain conflicts. Server-side hydration
combines accepted answers and scores; the final answer derives reveal without a
shared counter write. Host transitions read submissions inside the metadata
transaction and persist scores and answer maps together before changing index.
Legacy rooms keep their existing storage behavior; create a new room to use this change.

Metadata mutations are coalesced in order for 12ms per room per process. Failed
operations roll back individually; no caller receives success before the Firestore
commit. Transactions still arbitrate across instances. Each process shares one
room/query listener among its authenticated SSE clients and removes listeners when
the last client leaves. Deadline timers still reveal at 20 seconds without a new
request. Compact answer receipts contain the submitted index/choice, not correctness
or points. The client checks room/question/player identity before applying them.

## Run locally

Use a separate terminal for each long-running service. Install Node/npm, Java as
required by your Firebase CLI version, and Firebase CLI. Do not use a production
project or service account for this test.

1. Run `npm ci` and `npm run build`.
2. Start emulators:
   `npx firebase-tools emulators:start --only auth,firestore --project demo-quizpop-load --config tests/load/firebase.json`
3. Start the app using the following process-scoped PowerShell environment:

```powershell
$env:FIREBASE_PROJECT_ID='demo-quizpop-load'
$env:GCLOUD_PROJECT='demo-quizpop-load'
$env:GOOGLE_CLOUD_PROJECT='demo-quizpop-load'
$env:FIRESTORE_EMULATOR_HOST='127.0.0.1:8185'
$env:FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9195'
$env:FIREBASE_CLIENT_EMAIL=''
$env:FIREBASE_PRIVATE_KEY=''
$env:GOOGLE_APPLICATION_CREDENTIALS=''
$env:ADMIN_EMAILS='load-host@example.test'
$env:NODE_ENV='production'
npx next start --hostname 127.0.0.1 --port 4195
```

4. In another terminal run:

```powershell
node scripts/load-test/client-load.mjs
node scripts/load-test/client-regression.mjs
```

The harness defaults to 50 initial joins, no join recovery, three rounds of 50
simultaneous answers, 51 SSE connections and one 20-second deadline-only round.
Every answer must be accepted on its first attempt and ACK within the existing
10-second UI timeout. Scores, distributions, correctness privacy, stream failures
and deadline timing are checked. Regression includes duplicate races, late/stale/
invalid answers, unauthorized access, rename preservation, capacity and lobby exit.
Requests target loopback addresses only; emulator identities are never real accounts.
JSON/Markdown reports are written next to the scripts and ignored by Git.

For two processes, start the same app environment on port4196 in another terminal,
run `node scripts/load-test/client-two-instance-router.mjs` in another, then:

```powershell
$env:LOAD_APP_URL='http://127.0.0.1:4197'
node scripts/load-test/client-load.mjs
node scripts/load-test/client-regression.mjs
```

The local router distributes HTTP/SSE requests across both processes.

## Recorded results

Before: initial joins12/50; answer bursts6/50,5/50,3/50; p95 around21seconds.
Emulator logs showed transaction lock timeouts.

After (one process, first run): joins50/50; answers150/150; all ACKs under10seconds;
answer p95 per round3945ms,3583ms,550ms;51/51 streams, no stream errors.

Final source (two processes, warm emulator): joins50/50, join p95365ms;
answers150/150, answer p95486ms/414ms/450ms, max512ms;227 checks passed.
All51 streams received reveal; deadline reveal6–33ms after deadline;
no privacy leaks, revision regressions or stream errors.21 API regression checks
and69 unit tests passed; production build passed.

These are local production-build/emulator results on one machine. They do not prove
50 real iPhones, Google sign-in sessions, network conditions, Firebase cloud quota
or Vercel instance behavior. Cold starts and emulator warm-up affect latency.

## Retention

Every submission includes `deleteAfter`, but expiration checks do not delete stored
documents. Existing Firestore TTL configuration is not changed by this release.
If TTL is configured later, include the `submissions` collection group: deleting a
room document does not remove its nested submissions. Track storage/read usage
before extended classroom use. Client Firestore rules remain deny-all; only the
trusted backend can access answers.
