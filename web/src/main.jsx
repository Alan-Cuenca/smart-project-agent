import './validacion.js'; // Primero: debe configurarse antes de crear ningún esquema.
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './estilos.css';

createRoot(document.getElementById('raiz')).render(<BrowserRouter><App /></BrowserRouter>);
