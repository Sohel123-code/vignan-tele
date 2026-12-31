# Calling setup

Calls are placed by **Exotel**. **Sarvam AI** hears the parent, decides the reply and speaks it. On the section's **Calling** tab, click **Call** beside a student and confirm.

The agent greets the parent, asks whether to speak English or Telugu, asks for their name and their child's name, checks both against the records, asks if it is a good time, then collects feedback. A verified parent can ask about attendance, read from the `students` table. Choosing a **Call language** on the Calling tab (English, Telugu or Hindi) skips the language question; the sheet's `language` column is not used for calls. The agent switches if the parent speaks another of these. The summary, rating, answers and transcript appear in the section's **Feedback** tab.

## Settings

The backend reads the project root `.env`; optional values in `backend/.env` override it.

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_SECRET_KEY=YOUR_BACKEND_SUPABASE_KEY
VITE_API_URL=http://localhost:4000
EXOTEL_SID=
EXOTEL_API_KEY=
EXOTEL_API_TOKEN=
EXOTEL_SUBDOMAIN=api.exotel.com
EXOTEL_CALLER_ID=
SARVAM_API_KEY=
PUBLIC_URL=
```

Never put a secret key in a `VITE_*` variable.

Exotel must be able to reach the backend. For testing, run `ngrok http 4000` and leave `PUBLIC_URL` empty; the backend finds the tunnel itself. When hosted, set `PUBLIC_URL` to the backend's https address.

Exotel requirements: completed KYC, and Voicebot (bidirectional streaming) enabled on the account. Trial accounts can call only verified numbers. No App Bazaar flow is needed.

## Run

Run `supabase/schema.sql`, then `supabase/calling.sql`, in the Supabase SQL Editor. Then, in two terminals:

```powershell
npm run server
npm run dev
```

`npm run calling:check` confirms the database tables are reachable.

## Parent call list

A section's **Calling** tab lists every student saved in that section, so nothing needs uploading twice. To add more, download the Excel format there, fill it in, then **Upload and save**.

**Call all parents** rings every parent number in the section at once. How many connect together depends on your Exotel channel limit and Sarvam rate limits; any that cannot start are listed.

**Questions to ask in the call** on the same tab holds each section's questions, up to 25. It starts with the standard ones; edit, delete or add any. The call always ends by asking for other concerns.

Extra Sarvam keys go in `SARVAM_API_KEY_2`, `_3` and so on. A key that is out of credits or rate limited hands over to the next during the call. Calls end after `EXOTEL_TIME_LIMIT_SECONDS` (default 1800).

| Column | Required | Meaning |
| --- | --- | --- |
| `student_id` | yes | Roll number |
| `student_name` | yes | Student |
| `parent_name` | yes | Parent or guardian |
| `parent_phone` | yes | Indian mobile number (`guardian_phone`, `phone` and `mobile` are also accepted) |
| `attendance`, `marks` | no | 0 to 100 |

Files may have up to 200 rows and 2 MB. Every row is kept in `calling_upload_rows`. Valid rows with a new `student_id` are also added to `students`; existing students are not overwritten. A language other than English or Telugu is saved there as English, and an unknown feedback topic as Class.

## Hosting

Deploy the backend with `npm run server` on an always-running Node host that supports WebSockets and set `ALLOWED_ORIGIN` to the frontend address. Or set `SERVE_FRONTEND=true` and build with `VITE_API_URL=/` to serve both together.

## Everything on Vercel

`api/server.js` runs the backend as a Vercel Function, so no separate server is needed. Enable Fluid compute, set the server variables (Supabase secret, Exotel, Sarvam) in Vercel, and leave `VITE_API_URL` unset.

Run `supabase/vercel-tick.sql` once so waiting calls are dialled with no page open. Limit: a call ends after at most 290 seconds. Do not run a second backend (Render or a laptop) against the same database.
