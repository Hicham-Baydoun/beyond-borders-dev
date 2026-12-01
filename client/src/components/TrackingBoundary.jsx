import { Component } from 'react';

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
    const name = ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(error?.name) ? error.name : 'Error';
    fetch('/api/v1/client-error', { method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stack, name }) }).catch(() => {});
  }
  render() {
    if (this.state.failed) return <main role="alert"><h1>This page could not be displayed</h1><button onClick={() => window.location.reload()}>Reload page</button></main>;
    return this.props.children;
  }
}
