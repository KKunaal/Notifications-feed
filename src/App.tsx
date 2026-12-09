import { useCallback, useEffect, useState } from 'react';
import { Icon } from './components/Icon';
import { Sidebar, TopBar, type RouteDef } from './components/Layout';
import { ToastProvider } from './components/Toasts';
import { Notice, Spinner } from './components/ui';
import { apiLog, errorText, getSession, SESSION_EXPIRED_EVENT, signOut } from './lib/api';
import { DirectoryProvider, useDirectory } from './lib/directory';
import { useHashRoute } from './lib/hooks';
import type { Session, SignedOut } from './lib/types';
import { AccountsPage } from './pages/AccountsPage';
import { ApiLogPage } from './pages/ApiLogPage';
import { BalancesPage } from './pages/BalancesPage';
import { FeedPage } from './pages/FeedPage';
import { InboundPage } from './pages/InboundPage';
import { LoginPage } from './pages/LoginPage';
import { SweepPage } from './pages/SweepPage';

export const ROUTES: RouteDef[] = [
  { id: 'accounts', label: 'Accounts', icon: 'accounts', title: 'Accounts', subtitle: 'House account and merchant sub-accounts' },
  { id: 'balances', label: 'Balances', icon: 'balances', title: 'Balances', subtitle: 'House and merchant sub-account balances by currency' },
  { id: 'sweep', label: 'Home sweep', icon: 'sweep', title: 'Home sweep', subtitle: 'Send house balances home to the India settlement account' },
  { id: 'inbound', label: 'Inbound funds', icon: 'inbound', title: 'Inbound funds', subtitle: 'Collections received, with screening accept or reject' },
  { id: 'feed', label: 'Event feed', icon: 'feed', title: 'Event feed', subtitle: 'Transfers, inbound funds and home sweeps in one timeline' },
  { id: 'api-log', label: 'API log', icon: 'log', title: 'API log', subtitle: 'Currencycloud requests and responses from this tab', secondary: true },
];

export function App() {
  const [session, setSession] = useState<Session | SignedOut | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      setSession(await getSession());
    } catch (caught) {
      setBootError(errorText(caught));
    }
  }, []);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const onExpired = (event: Event) => {
      setSession((current) => ({ authenticated: false, environment: current?.environment }));
      setNotice((event as CustomEvent<string | undefined>).detail || 'Your Currencycloud session ended. Sign in again.');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  const handleSignOut = async () => {
    const environment = session?.environment;
    await signOut();
    apiLog.clear();
    setNotice(null);
    setSession({ authenticated: false, environment });
  };

  let body;
  if (bootError) {
    body = (
      <div className="boot">
        <Notice tone="danger" title="The console server is not reachable" onRetry={() => void boot()}>
          {bootError}
        </Notice>
      </div>
    );
  } else if (!session) {
    body = (
      <div className="boot">
        <Spinner label="Loading…" />
      </div>
    );
  } else if (!session.authenticated) {
    body = (
      <LoginPage
        environment={session.environment}
        notice={notice}
        onSignedIn={(next) => {
          setNotice(null);
          setSession(next);
        }}
      />
    );
  } else {
    body = (
      <DirectoryProvider key={`${session.loginId}:${session.house?.id}`} houseId={session.house?.id || ''}>
        <Shell session={session} onSignOut={() => void handleSignOut()} />
      </DirectoryProvider>
    );
  }
  return <ToastProvider>{body}</ToastProvider>;
}

function Shell({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const directory = useDirectory();
  const routeId = useHashRoute();
  const route = ROUTES.find((item) => item.id === routeId) || ROUTES[0];
  const [tick, setTick] = useState(0);

  useEffect(() => {
    document.title = `${route.title} · Currencycloud console`;
  }, [route]);

  const refresh = () => {
    setTick((n) => n + 1);
    void directory.refresh();
  };

  let page;
  switch (route.id) {
    case 'balances':
      page = <BalancesPage tick={tick} session={session} />;
      break;
    case 'sweep':
      page = <SweepPage tick={tick} />;
      break;
    case 'inbound':
      page = <InboundPage tick={tick} session={session} />;
      break;
    case 'feed':
      page = <FeedPage tick={tick} />;
      break;
    case 'api-log':
      page = <ApiLogPage />;
      break;
    default:
      page = <AccountsPage />;
  }

  return (
    <div className="app">
      <Sidebar routes={ROUTES} current={route.id} session={session} onSignOut={onSignOut} />
      <div className="main">
        <TopBar
          route={route}
          session={session}
          actions={
            route.id !== 'api-log' && (
              <button type="button" className="btn btn-secondary" onClick={refresh} disabled={directory.loading} title="Reload this page's data">
                <Icon name="refresh" size={16} /> Refresh
              </button>
            )
          }
        />
        <main className="content">
          {!session.house && (
            <Notice tone="warning" title="House account unknown">
              Currencycloud did not return the signed-in user's account, so house-only views may be empty.
            </Notice>
          )}
          {page}
        </main>
      </div>
    </div>
  );
}
