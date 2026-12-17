import { createApp } from './app';

const port = Number(process.env.PORT ?? 4180);
createApp().listen(port, () => console.log(`Payments API listening on http://localhost:${port}`));
