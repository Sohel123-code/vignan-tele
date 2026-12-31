# Adding admission calling to an existing project

For an Express server and a React (Vite) front end, the setup the feedback portal's `.env` suggests.

## 1. Copy the folders

| From this package | To your project |
| --- | --- |
| `server/admission/` | beside your server code, for example `server/admission/` |
| `src/admission/` | your front-end source, for example `src/admission/` |

The two main files are `server/admission/index.js` and `src/admission/index.js`. They need the other files in their folders, so copy each folder whole.

## 2. Install packages

In the project that runs your server:

```
npm install express ws jose dotenv @supabase/supabase-js https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
```

The front end needs only `react`. Express 4 or 5, React 18 or 19 and Node 20 or later all work.

## 3. Create the tables

Run `supabase/migrations/001_admission_module.sql` in the Supabase SQL Editor. Every table starts with `admission_`; your existing tables are not changed.

## 4. Server: add the marked lines

```js
import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import { createAdmissionModule } from './admission/index.js';   // add

const app = express();
const server = http.createServer(app);                          // needed for the call audio

const admission = createAdmissionModule();                      // add
app.use('/api/admission', admission.router);                    // add, before any catch-all route
admission.attach(server);                                       // add

// ...your existing routes...

server.listen(4000);                                            // not app.listen(4000)
```

If your code has `const server = app.listen(4000)`, keep it and call `admission.attach(server)` after it.

The module uses `import`. If your server uses `require`, load it like this:

```js
const { createAdmissionModule } = await import('./admission/index.js'); // inside an async function
```

In that case also add a file `server/admission/package.json` containing `{ "type": "module" }`.

## 5. Portal: show the page

```jsx
import { AdmissionModule } from './admission';
import { supabase } from './your-supabase-client';

<AdmissionModule
  apiUrl={import.meta.env.VITE_API_URL}
  getAccessToken={async () => (await supabase.auth.getSession()).data.session?.access_token}
/>
```

Put it on its own route or menu item. If the portal and server are on different addresses, your server must already allow the portal through CORS, including the `Authorization` header and the `PUT`, `PATCH` and `DELETE` methods.

## 6. Settings in `.env`

Keep your existing `SUPABASE_*`, `VITE_SUPABASE_*`, `EXOTEL_*` and `SARVAM_API_KEY*` lines, and add:

```
ADMISSION_PUBLIC_URL=https://your-server-domain
ADMISSION_ALLOWED_EMAILS=staff1@example.com,staff2@example.com
```

- `ADMISSION_PUBLIC_URL` is the https address of your server. Exotel sends the call audio there.
- Only the listed emails can use the module. To use your own roles instead, pass `createAdmissionModule({ auth: yourMiddleware })`. It must reject anyone who may not see student data or place calls.

## 7. Before going live

- Exotel must have approved your KYC and enabled voice streaming (AgentStream).
- Run it on a normal Node server, as a single process. Serverless hosts such as Vercel or Netlify functions cannot hold a phone call open.
- Fill in **Settings** in the portal. The AI only states what is written there.
