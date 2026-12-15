// The 账号 tab: an account's login (static/app.js loadCredentials, loadOauth and the buttons around them).
// The lists of accounts themselves (GET/POST/PATCH/DELETE /api/accounts) are `Account` in api/types.ts.
import type { Account } from '../types';

/** The ADC file an account has uploaded (its secrets are never sent). */
export interface AdcInfo {
  type: string;
  /** The Google account the file belongs to, when it says. */
  account?: string;
}

/** GET /api/accounts/<id>/credentials */
export interface AccountCredentials {
  /** "oauth2" or "adc". */
  auth_mode: string;
  adc: AdcInfo | null;
}

/** The OAuth login `colab` is running for an account: GET .../oauth, and what start and code answer. */
export interface OauthFlow {
  /** The address of the page where Google asks for the consent; absent until `colab` printed it. */
  url?: string;
  /** What `colab` printed so far. */
  output?: string;
  /** `colab` has exited. */
  done?: boolean;
  /** Only with `done`: the login worked. */
  success?: boolean;
  /** The code was sent to `colab`. */
  code_submitted?: boolean;
}

/** GET .../oauth: the flow, null when there is none. */
export interface OauthState {
  flow: OauthFlow | null;
}

/** POST .../oauth/start and .../oauth/code */
export interface OauthFlowAnswer {
  flow: OauthFlow;
}

/** POST .../credentials/test (`colab usage`). */
export interface CredentialsTest {
  ok: boolean;
  /** The CLI asked for a login. */
  auth_required?: boolean;
  output: string;
}

/** POST .../credentials/logout (`colab logout`). */
export interface CredentialsLogout {
  output: string;
}

/** POST .../credentials/adc: the type of the file that was taken. */
export interface AdcUploaded {
  type: string;
}

/** The answer of POST /api/accounts (a new one), PATCH and DELETE /api/accounts/<id>. */
export interface AccountsAnswer {
  accounts: Account[];
}

/** POST /api/accounts */
export interface AccountAdded extends AccountsAnswer {
  id: string;
}
