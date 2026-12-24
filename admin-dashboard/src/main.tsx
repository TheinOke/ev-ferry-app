import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { map, tileLayer } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './styles.css';

function Dashboard() {
  const mapElement = useRef<HTMLDivElement>(null);
  const [health, setHealth] = useState('Checking API');

  useEffect(() => {
    void fetch('/api/health')
      .then((response) => setHealth(response.ok ? 'API and database connected' : 'API unavailable'))
      .catch(() => setHealth('API unavailable'));
  }, []);

  useEffect(() => {
    const element = mapElement.current;
    if (!element) return;

    const preview = map(element).setView([16.8409, 96.1735], 12);
    tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(preview);
    return () => { preview.remove(); };
  }, []);

  return (
    <main className="mx-auto max-w-5xl px-6 py-12 text-slate-900">
      <h1 className="text-3xl font-semibold">EV Ferry Admin Dashboard</h1>
      <p className="mt-3 text-slate-600" role="status">{health}</p>
      <div ref={mapElement} className="mt-6 h-96 rounded-lg border border-slate-200" aria-label="Map preview" />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Dashboard />);
