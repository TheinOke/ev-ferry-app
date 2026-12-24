import express from 'express';
import { Pool } from 'pg';

const app = express();
const pool = new Pool({ connectionTimeoutMillis: 2_000 });
const port = Number(process.env.PORT ?? 3000);

pool.on('error', (error) => console.error('PostgreSQL idle connection error', error));
app.disable('x-powered-by');

app.get('/health', async (_request, response) => {
  try {
    await pool.query('SELECT 1');
    response.json({ status: 'ok', database: 'connected' });
  } catch {
    response.status(503).json({ status: 'unavailable', database: 'disconnected' });
  }
});

app.listen(port, '0.0.0.0', () => console.log(`EV Ferry API listening on port ${port}`));
