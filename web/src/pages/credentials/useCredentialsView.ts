// What the 账号 tab holds about the account it shows: its login mode, the ADC file, the outputs of the buttons, the
// OAuth flow and the two fields. It all belongs to the account: when the account changes the outputs and fields are
// cleared and the login is asked for again (static/app.js selectAccount, resetAccountViews, loadCredentials, loadOauth).
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { api } from '../../api/client';
import type { AccountCredentials, AdcInfo, OauthState } from '../../api/types';
import { errorText } from '../../lib/errors';
import { accApi, rememberAccount } from '../../store/accounts';
import { toast, usePanel } from '../../store/panel';
import { NO_FLOW, openFlow, showFlow, type OauthView } from './flow';

export interface CredentialsView {
  /** "oauth2", "adc", or null while it is not known. */
  mode: string | null;
  setMode: (mode: string) => void;
  adc: AdcInfo | null;
  /** The output box under the test and logout buttons (null: hidden). */
  credOutput: string | null;
  setCredOutput: (text: string | null) => void;
  oauth: OauthView;
  setOauth: Dispatch<SetStateAction<OauthView>>;
  code: string;
  setCode: (code: string) => void;
  adcText: string;
  setAdcText: (text: string) => void;
  /** The file chooser of the ADC card: emptied when the account changes and after an upload. */
  fileRef: RefObject<HTMLInputElement | null>;
  loadCredentials: () => Promise<void>;
  loadOauth: () => Promise<void>;
}

/** The account the tab is about now (an answer for another one is dropped). */
export const shownAccount = (): string | null => usePanel.getState().current;

export function useCredentialsView(account: string | null): CredentialsView {
  const [mode, setMode] = useState<string | null>(null);
  const [adc, setAdc] = useState<AdcInfo | null>(null);
  const [credOutput, setCredOutput] = useState<string | null>(null);
  const [oauth, setOauth] = useState<OauthView>(NO_FLOW);
  const [code, setCode] = useState('');
  const [adcText, setAdcText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const before = useRef<string | null>(null);

  const loadCredentials = useCallback(async (): Promise<void> => {
    const id = shownAccount();
    if (!id) return;
    const c = await api<AccountCredentials>('GET', accApi(id, '/credentials'));
    if (id !== shownAccount()) return;
    setMode(c.auth_mode);
    setAdc(c.adc ?? null);
  }, []);

  const loadOauth = useCallback(async (): Promise<void> => {
    const id = shownAccount();
    if (!id) return;
    const r = await api<OauthState>('GET', accApi(id, '/oauth'));
    if (id !== shownAccount()) return;
    setOauth((prev) => showFlow(prev, openFlow(r.flow)));
  }, []);

  // another account (picked, added, or the shown one was deleted): clear what belonged to the one before, ask again
  useEffect(() => {
    if (!account) return;
    // a change that was not a pick (the account was deleted here or in another tab) is remembered like one
    if (before.current && before.current !== account) rememberAccount(account);
    before.current = account;
    setCredOutput(null);
    setOauth((prev) => showFlow(prev, null));
    setCode('');
    setAdcText('');
    if (fileRef.current) fileRef.current.value = '';
    Promise.all([loadCredentials(), loadOauth()]).catch((e: unknown) => { toast(errorText(e), 'error'); });
  }, [account, loadCredentials, loadOauth]);

  return { mode, setMode, adc, credOutput, setCredOutput, oauth, setOauth, code, setCode, adcText, setAdcText, fileRef, loadCredentials, loadOauth };
}
