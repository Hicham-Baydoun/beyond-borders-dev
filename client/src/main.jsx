/* global __BB_TRACK_ERRORS__ */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import TrackingBoundary from './components/TrackingBoundary.jsx';
import App from './App.jsx';
import { AuthProvider } from './lib/auth.jsx';
import { ThemeProvider } from './lib/theme.jsx';
import { LocationProvider } from './lib/location.jsx';
import { ToastProvider } from './components/ui';
import './index.css';
import './lib/i18n.js';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider>
      <LocationProvider>
        <BrowserRouter>
          <AuthProvider>
            <ToastProvider>
              {__BB_TRACK_ERRORS__ ? (
                <TrackingBoundary>
                  <App />
                </TrackingBoundary>
              ) : (
                <App />
              )}
            </ToastProvider>
          </AuthProvider>
        </BrowserRouter>
      </LocationProvider>
    </ThemeProvider>
  </React.StrictMode>,
);

