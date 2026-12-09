import { useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { NotificationBell } from '../components/NotificationBell';
import { Notice } from '../components/ui';
import { errorText, signIn } from '../lib/api';
import type { Environment, Session } from '../lib/types';

export function LoginPage({ environment, notice, onSignedIn }: { environment?: Environment; notice?: string | null; onSignedIn: (session: Session) => void }) {
  const [loginId, setLoginId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!loginId.trim() || !apiKey.trim()) {
      setError('Enter your Currencycloud login ID and API key.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await signIn(loginId.trim(), apiKey.trim());
      setApiKey('');
      onSignedIn(session);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="login-top">
        <span className="muted small">Notifications are public</span>
        <NotificationBell />
      </div>
      <form className="login-card" onSubmit={submit} noValidate>
        <div className="brand brand-light">
          <span className="brand-mark" aria-hidden="true">
            CC
          </span>
          <div>
            <strong>Currencycloud</strong>
            <span>Operations console</span>
          </div>
        </div>
        <h1>Sign in</h1>
        <p className="muted">
          Use a Currencycloud API user. The key is sent once to start a session and is never stored.
        </p>
        {environment && (
          <p className="env-line">
            <span className={`env-pill ${environment.name === 'Production' ? 'env-prod' : ''}`}>
              <span className="env-dot" aria-hidden="true" />
              {environment.name} · {environment.host}
            </span>
          </p>
        )}
        {notice && <Notice tone="warning">{notice}</Notice>}
        <label className="field">
          <span className="field-label">Login ID</span>
          <input
            name="loginId"
            type="email"
            autoComplete="username"
            placeholder="name@company.com"
            value={loginId}
            onChange={(event) => setLoginId(event.target.value)}
            autoFocus
          />
        </label>
        <label className="field">
          <span className="field-label">API key</span>
          <span className="input-with-button">
            <input
              name="apiKey"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder="64-character key"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
            <button type="button" className="btn btn-small btn-secondary" onClick={() => setShowKey(!showKey)}>
              {showKey ? 'Hide' : 'Show'}
            </button>
          </span>
        </label>
        {error && (
          <Notice tone="danger" title="Sign in failed">
            {error}
          </Notice>
        )}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          <Icon name="key" size={16} /> {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="muted small">Currencycloud locks an API user after 4 failed sign-ins in a row.</p>
      </form>
    </div>
  );
}
