import { useEffect, useRef, useState } from 'react';
import { tx } from '../../lib/text.js';

let loaded;
function loadWidget() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loaded ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => { loaded = undefined; script.remove(); reject(new Error(tx('Verification could not load. Refresh and try again.'))); };
    document.head.appendChild(script);
  });
  return loaded;
}

export function useChallenge() {
  const [token, setToken] = useState('');
  const [version, setVersion] = useState(0);
  return { token, reset: () => { setToken(''); setVersion(v => v + 1); }, widget: <Turnstile key={version} onToken={setToken} /> };
}

function Turnstile({ onToken }) {
  const el = useRef(null);
  const [error, setError] = useState('');
  const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  useEffect(() => {
    if (!sitekey) return;
    let live = true;
    let id;
    loadWidget().then(widget => {
      if (live) id = widget.render(el.current, { sitekey, callback: onToken,
        'expired-callback': () => onToken(''), 'error-callback': () => { onToken(''); setError(tx('Verification failed. Refresh and try again.')); } });
    }).catch(e => live && setError(e.message));
    return () => { live = false; if (id !== undefined) window.turnstile.remove(id); };
  }, [onToken, sitekey]);
  return sitekey && <div><div ref={el} />{error && <p role="alert">{error}</p>}</div>;
}
