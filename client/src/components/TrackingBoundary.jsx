import { Component } from 'react';
import Button from './ui/Button.jsx';
import { tx } from '../lib/text.js';

export default class TrackingBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) {
    // Strip messages, hosts, query strings and all non-bundle frames before transmission.
    // React can pass null: reading it must never break the recovery screen.
    const stack = String(error?.stack || '').split('\n').flatMap(line => {
      const frame = line.match(/\/assets\/[A-Za-z0-9_-]+\.js:\d{1,7}:\d{1,7}\)?$/);
      return frame ? [frame[0]] : [];
    }).slice(0, 20).join('\n');
    const name = ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(error?.name) ? error.name : tx('Error');
    fetch('/api/v1/client-error', { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stack, name }) }).catch(() => {});
  }
  render() {
    // The shared Button (UI-07): same look, 44 px touch target and focus ring as the rest of the site. No router link:
    // this screen also shows when the router itself has failed.
    if (this.state.failed)
      return (
        <main role="alert" className="mx-auto max-w-xl space-y-4 px-6 py-20 text-center">
          <h1 className="text-3xl">{tx('This page could not be displayed')}</h1>
          <p className="text-sm text-primary-600">{tx('Reload the page to try again. If it keeps happening, contact the agency.')}</p>
          <Button onClick={() => window.location.reload()}>{tx('Reload page')}</Button>
        </main>
      );
    return this.props.children;
  }
}
