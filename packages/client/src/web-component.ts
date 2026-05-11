/**
 * <clawciam-signin> — drop-in web component.
 *
 * <clawciam-signin
 *   config-url="/clawciam.config.json"
 *   button-text="Sign in"
 * ></clawciam-signin>
 *
 * Events:
 *   'clawciam:signin' — { detail: ClawCiamClientUser }
 *   'clawciam:signout'
 *   'clawciam:error' — { detail: { message: string } }
 */
import { createClawCiamClient, type ClawCiamClient, type ClawCiamClientUser } from './index.js';

export class ClawCiamSignin extends HTMLElement {
  private client: ClawCiamClient | null = null;
  private button: HTMLButtonElement | null = null;
  private statusEl: HTMLSpanElement | null = null;

  static get observedAttributes(): string[] {
    return ['config-url', 'button-text'];
  }

  connectedCallback(): void {
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { font-family: inherit; display: inline-block; }
        button {
          background: var(--clawciam-bg, #111);
          color: var(--clawciam-fg, #fff);
          border: none; padding: 0.6rem 1.2rem;
          border-radius: 0.4rem; cursor: pointer; font: inherit;
        }
        button[disabled] { opacity: 0.5; cursor: not-allowed; }
        .status { margin-left: 0.6rem; opacity: 0.7; font-size: 0.9em; }
      </style>
      <button type="button"></button>
      <span class="status"></span>
    `;
    this.button = root.querySelector('button')!;
    this.statusEl = root.querySelector('.status')!;
    this.button.addEventListener('click', () => void this.handleClick());
    this.renderButton(null);
    void this.init();
  }

  private async init(): Promise<void> {
    const configUrl = this.getAttribute('config-url');
    if (!configUrl) {
      this.dispatchEvent(new CustomEvent('clawciam:error', { detail: { message: 'config-url attribute required' } }));
      return;
    }
    try {
      this.client = await createClawCiamClient({ configUrl });
      this.client.onAuthChange((u) => this.renderButton(u));
    } catch (err) {
      this.dispatchEvent(new CustomEvent('clawciam:error', { detail: { message: (err as Error).message } }));
    }
  }

  private async handleClick(): Promise<void> {
    if (!this.client) return;
    const user = this.client.getUser();
    try {
      if (user) {
        await this.client.signOut();
        this.dispatchEvent(new CustomEvent('clawciam:signout'));
      } else {
        const u = await this.client.signIn();
        this.dispatchEvent(new CustomEvent<ClawCiamClientUser>('clawciam:signin', { detail: u }));
      }
    } catch (err) {
      this.dispatchEvent(new CustomEvent('clawciam:error', { detail: { message: (err as Error).message } }));
    }
  }

  private renderButton(user: ClawCiamClientUser | null): void {
    if (!this.button || !this.statusEl) return;
    const txt = this.getAttribute('button-text');
    if (user) {
      this.button.textContent = 'Sign out';
      this.statusEl.textContent = user.email ?? user.name ?? '';
    } else {
      this.button.textContent = txt ?? 'Sign in';
      this.statusEl.textContent = '';
    }
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('clawciam-signin')) {
  customElements.define('clawciam-signin', ClawCiamSignin);
}
