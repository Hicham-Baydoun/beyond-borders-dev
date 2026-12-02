// Site frame: location strip, header (logo and role menu on the left, account and settings on the right),
// page content and footer.
// UI-02 (KAN-82) adds the staff side menu on top of this.
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { publicMenus, roleHome } from '../config/menus.js';
import { useAuth } from '../lib/auth.jsx';
import { api } from '../lib/api.js';
import Logo, { LogoMark } from './Logo.jsx';
import MaintenanceBanner from './MaintenanceBanner.jsx';
import SettingsMenu, { PinIcon } from './SettingsMenu.jsx';
import { useLocationPref } from '../lib/location.jsx';
import { useSavedTrips } from '../lib/savedTrips.jsx';
import { Button, cx, useToast } from './ui';
import { useTranslation } from 'react-i18next';
import i18n, { persistLanguage } from '../lib/i18n.js';

const NAV_KEYS = { '/search': 'exploreTrips', '/my-bookings': 'myBookings', '/saved-trips': 'savedTrips', '/profile': 'profile' };

// The public menu for visitors and customers comes from config/menus.js (FR-ACC-04, TC-ACC-04-01).
// Staff who visit the public site keep the visitor menu plus a link back to their dashboard (their name).

// count (ENH-08): a number after the label, such as how many trips are saved; nothing when 0.
function NavItem({ to, label, onClick, large = false, count = 0 }) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        cx(
          'relative py-2 transition-colors',
          large ? 'font-display text-2xl' : 'text-[0.72rem] font-medium uppercase tracking-[0.2em]',
          isActive ? 'text-accent-700' : 'text-primary-900 hover:text-accent-700',
        )
      }
    >
      {label}
      {count > 0 && (
        <span className="ml-1.5 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-accent-700 px-1.5 align-[0.1em] font-sans text-[0.65rem] font-semibold leading-5 tracking-normal text-paper">
          <span className="sr-only">(</span>
          {count}
          <span className="sr-only">)</span>
        </span>
      )}
    </NavLink>
  );
}

function ApiStatus() {
  const { t } = useTranslation();
  const [state, setState] = useState('checking');
  useEffect(() => {
    api('/health')
      .then((h) =>
        setState(h.database === 'up' ? 'up' : 'databaseDown'),
      )
      .catch(() => setState('apiDown'));
  }, []);
  const dot = { checking: 'bg-primary-400', up: 'bg-success-600', databaseDown: 'bg-danger-600', apiDown: 'bg-danger-600' }[state];
  const label = { checking: 'checkingStatus', up: 'allSystemsOperational', databaseDown: 'databaseUnavailable', apiDown: 'apiNotReachable' }[state];
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cx('h-1.5 w-1.5 rounded-full', dot)} aria-hidden="true" />
      {t(label)}
    </span>
  );
}

export default function Layout() {
  const { user, logout, setUser } = useAuth();
  const { t } = useTranslation();
  const { city } = useLocationPref();
  const toast = useToast();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const isHome = location.pathname === '/';
  const links = publicMenus[user?.role] ?? publicMenus.VISITOR;
  const counts = { savedTrips: useSavedTrips().count }; // menus.js `count`
  // The menu labels in the chosen language (menus.js keeps the English ones).
  const navLabel = (l) => (NAV_KEYS[l.to] ? t(NAV_KEYS[l.to]) : l.label);

  useEffect(() => setMenuOpen(false), [location.pathname]);

  const signOut = async () => {
    try {
      await logout();
      navigate('/', { replace: true });
    } catch (err) {
      toast.error(t('stillLoggedIn'), `${err.message} ${t('retryLogout')}`);
    }
  };

  async function changeLanguage(event) {
    const language = event.target.value;
    if (user?.role === 'CUSTOMER') {
      try {
        await api('/profile/language', { method: 'PATCH', body: { language } });
        // Only the customer who asked, if still logged in: a late answer must never bring back a logged-out user.
        setUser((current) => (current && current.kind === user.kind && current.id === user.id ? { ...current, language } : current));
      } catch (err) {
        toast.error(t('languageNotSaved'), err.message);
        return;
      }
    }
    persistLanguage(language);
    i18n.changeLanguage(language);
  }

  const account = user ? (
    <>
      <Link
        to={roleHome[user.role] ?? '/'}
        className="min-w-0 max-w-[11rem] truncate text-[0.72rem] font-medium uppercase tracking-[0.2em] hover:text-accent-700"
        title={user.name}
      >
        {user.name}
      </Link>
      <Button variant="secondary" size="sm" onClick={signOut}>
        {t('logOut')}
      </Button>
    </>
  ) : (
    <>
      <Link to="/login" className="text-[0.72rem] font-medium uppercase tracking-[0.2em] hover:text-accent-700">
        {t('login')}
      </Link>
      <Button to="/register" size="sm">
        {t('createAccount')}
      </Button>
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-paper focus:px-4 focus:py-2"
      >
        {t('skipToContent')}
      </a>

      {/* Planned maintenance notice for everyone (NFR-AVA-01); renders nothing when none is announced */}
      <MaintenanceBanner />

      {/* Announcement strip: the visitor's location on the left */}
      <div className="on-night bg-night text-paper">
        <div className="container-page flex h-8 items-center justify-between gap-3 text-[0.65rem] uppercase tracking-[0.28em]">
          <span className="inline-flex items-center gap-1.5" title={t('locationTitle')}>
            <PinIcon className="h-3.5 w-3.5 text-accent-300" />
            <span className="sr-only">{t('locationLabel')}</span>
            {city}
          </span>
          <span className="hidden text-accent-300 sm:inline">{t('departuresFromBeirut')}</span>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-primary-900/15 bg-paper/95 backdrop-blur">
        <nav className="container-page flex h-[4.5rem] items-center gap-3 md:gap-10" aria-label={t('mainNavigation')}>
          <Logo />
          <div className="hidden items-center gap-7 md:flex">
            {links.map((l) => (
              <NavItem key={l.to} {...l} count={counts[l.count]} label={navLabel(l)} />
            ))}
          </div>
          <div className="ms-auto flex items-center gap-1 md:gap-5">
            <div className="hidden items-center gap-5 md:flex">{account}</div>
            <SettingsMenu language={{ value: i18n.language, onChange: changeLanguage }} />
            <button
              type="button"
              className="-me-2 flex h-11 w-11 items-center justify-center md:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={t(menuOpen ? 'closeMenu' : 'openMenu')}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                {menuOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M3 8h18M3 16h18" />}
              </svg>
            </button>
          </div>
        </nav>
        {menuOpen && (
          <div id="mobile-menu" className="animate-fade-in border-t border-primary-900/15 bg-paper md:hidden">
            <div className="container-page flex flex-col py-4">
              {links.map((l) => (
                <NavItem key={l.to} {...l} count={counts[l.count]} label={navLabel(l)} large />
              ))}
              <div className="rule my-4" />
              <div className="flex items-center justify-between gap-4">{account}</div>
            </div>
          </div>
        )}
      </header>

      {/* min-w-0: without it Safari lets a wide table stretch the page sideways instead of scrolling in its own box */}
      <main id="main" className={cx('min-w-0 flex-1', !isHome && 'container-page py-10 sm:py-14')}>
        <Outlet />
      </main>

      <footer className="on-night bg-night text-primary-100">
        <div className="container-page pt-16">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr]">
            <div className="max-w-sm space-y-4">
              <p className="font-display text-2xl italic text-paper">
                {t('footerQuote')}
              </p>
              <p className="text-sm text-primary-300">
                {t('footerIntro')}
              </p>
            </div>
            <div>
              <h2 className="eyebrow font-sans text-accent-300">{t('travel')}</h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/search" className="hover:text-paper">
                    {t('exploreTrips')}
                  </Link>
                </li>
                <li>
                  <Link to="/my-bookings" className="hover:text-paper">
                    {t('myBookings')}
                  </Link>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="eyebrow font-sans text-accent-300">{t('account')}</h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                <li>
                  <Link to="/login" className="hover:text-paper">
                    {t('login')}
                  </Link>
                </li>
                <li>
                  <Link to="/register" className="hover:text-paper">
                    {t('createAccount')}
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          {/* Oversized wordmark */}
          <div className="mt-16 flex items-end gap-4 border-t border-white/10 pt-8 sm:gap-6">
            <LogoMark className="h-14 w-14 shrink-0 text-accent-300 sm:h-24 sm:w-24" />
            <p
              aria-hidden="true"
              className="font-display text-[13vw] uppercase leading-[0.8] tracking-tight text-paper lg:text-[9.5rem]"
            >
              Beyond
              <br />
              Borders
            </p>
          </div>
          <p className="eyebrow mt-4 text-primary-300">{t('tagline')}</p>
        </div>
        <div className="mt-10 border-t border-white/10">
          <div className="container-page flex flex-col gap-2 py-5 text-[0.7rem] uppercase tracking-[0.2em] text-primary-400 sm:flex-row sm:items-center sm:justify-between">
            <span>
              © {new Date().getFullYear()} Beyond Borders Travel · CSC 490 ·{' '}
              <Link to="/credits" className="hover:text-paper">
                {t('photoCredits')}
              </Link>
            </span>
            <ApiStatus />
          </div>
        </div>
      </footer>
    </div>
  );
}

