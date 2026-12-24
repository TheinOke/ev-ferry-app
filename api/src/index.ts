import express from 'express';
import { initializeDatabase } from './bootstrap/database.js';
import { createRouter } from './routes/route.js';

const app = express();
const database = initializeDatabase();
const port = Number(process.env.PORT ?? 3000);

app.disable('x-powered-by');
app.use(createRouter(database));

app.listen(port, '0.0.0.0', () => console.log(`EV Ferry API listening on port ${port}`));
