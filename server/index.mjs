// Production entry point for the Amplify Gen 3 Node.js adapter: it starts this server, sends requests under
// /api here, and serves the built app (dist/) itself.
import { createApp } from './app.mjs';

const port = Number(process.env.PORT ?? 3000), host = process.env.HOST ?? '0.0.0.0';
createApp().listen(port, host, () => console.log(`Aura Nest API on ${host}:${port}`));
