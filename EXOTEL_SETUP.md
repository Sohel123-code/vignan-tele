# Exotel setup: free trial test call

Goal of this phase: the Node backend asks Exotel to call your own phone, and you hear a greeting.
No AI yet. This proves the account, credentials, caller ID and call flow all work.

Exotel changes its dashboard from time to time; menu names below may differ slightly.

## 1. Register for the free trial

1. Go to https://exotel.com and choose **Sign up / Start free trial**.
2. Enter name, work email (preferably the college's), mobile number and company name.
3. Verify the email link and the mobile OTP, then log in at https://my.exotel.com.
4. The trial includes free credits and a **trial ExoPhone** (the number your calls come from).

## 2. What you need from the Exotel dashboard

| Setting | Where to find it | Example |
| --- | --- | --- |
| `EXOTEL_SID` | Settings > API Settings: Account SID | `vignancollege1` |
| `EXOTEL_API_KEY` | Settings > API Settings: API Key | long string |
| `EXOTEL_API_TOKEN` | Settings > API Settings: API Token | long string |
| `EXOTEL_SUBDOMAIN` | Settings > API Settings: subdomain / cluster | `api.exotel.com` or `api.in.exotel.com` |
| `EXOTEL_CALLER_ID` | ExoPhones (Phone Numbers) page | `08047112233` |
| `EXOTEL_APP_ID` | App Bazaar: ID of the flow from step 4 | `123456` |

## 3. Verify the number you will call

Trial accounts call **only verified numbers**. The mobile used at sign-up is usually verified already.
To add another, look for **Verified numbers** in settings and confirm it with an OTP.
If your number is on DND (the national Do Not Disturb registry), trial calls may be blocked: ask Exotel support to allow it.

## 4. Create the test call flow

1. Open **App Bazaar** and create a new app/flow named **Test Call**.
2. Add a **Greeting** applet, choose text-to-speech, and enter:
   *Hello, this is a test call from the Vignan College calling system. Thank you, goodbye.*
3. Add a **Hangup** applet after it, and **Save**.
4. Note the flow's numeric **App ID** (shown in the app list or in the page address, e.g. `.../apps/123456`).

## 5. Put the values in `.env`

Add to the project root `.env` (ignored by git; never commit it or share it in chat):

```dotenv
EXOTEL_SID=
EXOTEL_API_KEY=
EXOTEL_API_TOKEN=
EXOTEL_SUBDOMAIN=api.exotel.com
EXOTEL_CALLER_ID=
EXOTEL_APP_ID=
```

`EXOTEL_STATUS_CALLBACK_URL` stays empty for the trial: the test command checks the call status itself, so no ngrok is needed.

## 6. Check, then call

```powershell
npm run exotel:check                    # read-only: checks settings and credentials, places no call
npm run exotel:call -- 98xxxxxxxx       # places ONE real call to your verified number
```

Expected output of the call command:

```
Call placed. Exotel call ID: 1a2b3c... Status: in-progress
Answer your phone. Checking status every 5 seconds...
Status: completed

Final result
- Status:   completed
- Duration: 12 seconds
- Price:    0.6
```

## Troubleshooting

| Message | Cause and fix |
| --- | --- |
| `Exotel setup incomplete` | A value is missing in `.env`; the message lists which |
| `Exotel blocked the call: account KYC is not complete` | Exotel requires KYC even on the trial before any outbound call. Complete KYC in the dashboard (Settings / Account / KYC) and wait for approval |
| `Exotel rejected the API key or token (401)` | Wrong key, token or SID, or the wrong subdomain (`api.exotel.com` vs `api.in.exotel.com`) |
| Exotel error mentioning verification or trial | The number is not verified on the trial account (step 3) |
| Status `failed` or `busy` | Number busy, switched off, on DND, or trial restrictions; check the call log in the dashboard |
| Status `no-answer` | Phone rang 30 seconds without being answered |
| Call connects but is silent | The flow has no Greeting, or `EXOTEL_APP_ID` points to the wrong flow |

## Before moving beyond the trial

Ask Exotel (sales or support):

1. Is the **Voicebot (bidirectional audio streaming)** applet available, and at what cost? The live AI agent needs it.
2. Per-minute (or per-second) rate for outbound calls to Indian mobiles; are unanswered calls charged?
3. Plan fee, minimum recharge, and number rental for a local Andhra Pradesh number.
4. KYC documents required (college registration, PAN, GST if any, address proof, authorisation letter, ID of the signatory).
5. Whether parent feedback calls by an educational institution need a 160-series number or DLT registration.

## Code

- `backend/lib/exotel.js`: connector (place call, read status, credential check)
- `backend/exotel-check.js`: `npm run exotel:check`
- `backend/exotel-call.js`: `npm run exotel:call -- <number>`
- `tests/exotel.test.js`: tests with a mocked Exotel; no real calls
