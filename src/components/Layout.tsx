import type { ReactNode } from 'react';
import { useDirectory } from '../lib/directory';
import type { Session } from '../lib/types';
import { Icon, type IconName } from './Icon';
import { NotificationBell } from './NotificationBell';

export type RouteDef = { id: string; label: string; icon: IconName; title: string; subtitle: string; secondary?: boolean };

export function Sidebar({ routes, current, session, onSignOut }: { routes: RouteDef[]; current: string; session: Session; onSignOut: () => void }) {
  const directory = useDirectory();
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          CC
        </span>
        <div>
          <strong>Currencycloud</strong>
          <span>Operations console</span>
        </div>
      </div>
      <nav className="nav">
        <span className="nav-group">Operations</span>
        {routes
          .filter((route) => !route.secondary)
          .map((route) => (
            <NavLink key={route.id} route={route} active={route.id === current} />
          ))}
        <span className="nav-group">Developer</span>
        {routes
          .filter((route) => route.secondary)
          .map((route) => (
            <NavLink key={route.id} route={route} active={route.id === current} />
          ))}
      </nav>
      <div className="sidebar-foot">
        <div className="whoami">
          <span className="avatar" aria-hidden="true">
            <Icon name="user" size={16} />
          </span>
          <div>
            <strong title={session.loginId}>{session.loginId}</strong>
            <span title={directory.house?.account_name || session.house?.name}>{directory.house?.account_name || session.house?.name || 'House account'}</span>
          </div>
        </div>
        <button type="button" className="btn btn-ghost-dark" onClick={onSignOut} title="Sign out">
          <Icon name="logout" size={16} /> <span className="nav-label">Sign out</span>
        </button>
      </div>
    </aside>
  );
}

function NavLink({ route, active }: { route: RouteDef; active: boolean }) {
  return (
    <a href={`#/${route.id}`} className={`nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} title={route.label}>
      <Icon name={route.icon} />
      <span className="nav-label">{route.label}</span>
    </a>
  );
}

export function TopBar({ route, session, actions }: { route: RouteDef; session: Session; actions?: ReactNode }) {
  const production = session.environment.name === 'Production';
  return (
    <header className="topbar">
      <div className="topbar-title">
        <h1>{route.title}</h1>
        <p>{route.subtitle}</p>
      </div>
      <div className="topbar-right">
        {actions}
        <span className={`env-pill ${production ? 'env-prod' : ''}`} title={session.environment.host}>
          <span className="env-dot" aria-hidden="true" />
          {session.environment.name} · {session.environment.host}
        </span>
        <NotificationBell />
      </div>
    </header>
  );
}
