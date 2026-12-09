import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { errorText } from './api';
import { allPages, findAccounts, findContacts, PER_PAGE } from './cc';
import type { Account, Contact } from './types';

export type Directory = {
  loading: boolean;
  error: string | null;
  houseId: string;
  house: Account | undefined;
  accounts: Account[];
  merchants: Account[];
  accountName: (id?: string | null) => string;
  isHouse: (id?: string | null) => boolean;
  contactFor: (accountId?: string | null) => Contact | undefined;
  /** Scope params for calls about one account: house = own, merchant = on_behalf_of its contact. */
  scopeFor: (accountId: string) => { on_behalf_of?: string } | null;
  refresh: () => Promise<void>;
};

const DirectoryContext = createContext<Directory | null>(null);

export function DirectoryProvider({ houseId, children }: { houseId: string; children: ReactNode }) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [accountRows, contactRows] = await Promise.all([
        allPages((page) => findAccounts({ page, per_page: PER_PAGE, order: 'created_at', order_asc_desc: 'asc' })),
        allPages((page) => findContacts({ page, per_page: PER_PAGE, order: 'created_at', order_asc_desc: 'asc' })),
      ]);
      setAccounts(accountRows);
      setContacts(contactRows);
      setError(null);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<Directory>(() => {
    const byId = new Map(accounts.map((account) => [account.id, account]));
    const contactsByAccount = new Map<string, Contact[]>();
    for (const contact of contacts) {
      contactsByAccount.set(contact.account_id, [...(contactsByAccount.get(contact.account_id) || []), contact]);
    }
    const contactFor = (accountId?: string | null) => {
      const list = accountId ? contactsByAccount.get(accountId) || [] : [];
      return list.find((contact) => contact.your_reference?.startsWith('cbc_ctc_')) || list[0];
    };
    return {
      loading,
      error,
      houseId,
      house: byId.get(houseId),
      accounts,
      merchants: accounts.filter((account) => account.id !== houseId),
      accountName: (id) => (id ? byId.get(id)?.account_name || `Account ${id.slice(0, 8)}` : '—'),
      isHouse: (id) => Boolean(id) && id === houseId,
      contactFor,
      scopeFor: (accountId) => {
        if (accountId === houseId) return {};
        const contact = contactFor(accountId);
        return contact ? { on_behalf_of: contact.id } : null;
      },
      refresh,
    };
  }, [accounts, contacts, loading, error, houseId, refresh]);

  return <DirectoryContext.Provider value={value}>{children}</DirectoryContext.Provider>;
}

export function useDirectory(): Directory {
  const value = useContext(DirectoryContext);
  if (!value) throw new Error('useDirectory needs a DirectoryProvider');
  return value;
}
