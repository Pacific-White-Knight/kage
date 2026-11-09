import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import './index.css';

if (window.mediaNinja) document.documentElement.classList.add('mn-desktop');
// Qt desktop app: the page must be see-through from the start (see index.css, "mn-qt").
if (window.mediaNinja?.shell === 'qt') document.documentElement.classList.add('mn-qt');

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
