/** Mounts the React admin application and imports the shared dashboard stylesheet. */
import { createRoot } from 'react-dom/client';
import { AdminApp } from './pages/AdminApp';
import './styles.css';

createRoot(document.getElementById('root')!).render(<AdminApp />);
