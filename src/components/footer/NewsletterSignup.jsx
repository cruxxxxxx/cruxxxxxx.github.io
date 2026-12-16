import React, { useState, useEffect, useRef } from 'react';
import newsletter from '../../data/newsletter.json';

// Email signup in the footer: posts to the newsletter API (infra/newsletter),
// which sends a confirmation email. Hidden until terraform has written the
// API address into src/data/newsletter.json. Each signup carries a Turnstile
// token, so scripts can't make it email strangers.
export const hasNewsletter = Boolean(newsletter.endpoint);

const MESSAGES = {
  sending: 'sending…',
  sent: 'check your inbox to confirm',
  invalid: 'that doesn’t look like an email address',
  failed: 'something went wrong, try again in a bit',
  notChecked: 'couldn’t check you’re not a bot, try again',
};

const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// how long a submit waits for Turnstile (blocked by an extension, or a
// visitor who never ticks the box) before giving up
const TURNSTILE_WAIT_MS = 15000;

let turnstileLoading;

function loadTurnstile() {
  turnstileLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => {
      turnstileLoading = undefined;
      reject(new Error('turnstile failed to load'));
    };
    document.head.appendChild(script);
  });
  return turnstileLoading;
}

// Renders the Turnstile widget into containerRef the first time the row
// opens (no Cloudflare script for visitors who never subscribe). It stays
// invisible unless Cloudflare wants a click. Returns takeToken: resolves to
// a fresh token (waiting for one if needed), and starts the next one, since
// each token works once.
function useTurnstile(containerRef, isActive) {
  const widget = useRef({ id: undefined, token: undefined, waiters: [] });

  useEffect(() => {
    const state = widget.current;
    if (!isActive || state.id !== undefined || !newsletter.turnstileSiteKey) {
      return;
    }
    state.id = null; // rendering
    loadTurnstile().then((turnstile) => {
      if (!containerRef.current) {
        state.id = undefined;
        return;
      }
      state.id = turnstile.render(containerRef.current, {
        sitekey: newsletter.turnstileSiteKey,
        theme: 'dark',
        appearance: 'interaction-only',
        callback: (token) => {
          state.token = token;
          state.waiters.splice(0).forEach((resolve) => resolve(token));
        },
        'expired-callback': () => {
          state.token = undefined;
        },
      });
    }).catch(() => {
      state.id = undefined;
    });
  }, [isActive, containerRef]);

  useEffect(() => () => {
    if (widget.current.id) {
      window.turnstile?.remove(widget.current.id);
    }
  }, []);

  return async function takeToken() {
    const state = widget.current;
    const token = state.token ?? await Promise.race([
      new Promise((resolve) => state.waiters.push(resolve)),
      new Promise((resolve) => setTimeout(resolve, TURNSTILE_WAIT_MS)),
    ]);
    state.token = undefined;
    if (state.id) {
      window.turnstile.reset(state.id);
    }
    return token;
  };
}

async function requestSignup(email, website, turnstile) {
  const response = await fetch(`${newsletter.endpoint}/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, website, turnstile }),
  });
  const result = await response.json();
  return response.ok ? { done: true } : { error: result.error ?? MESSAGES.failed };
}

// The row that slides open above the footer's links when "subscribe" is
// clicked; closed, it takes no space and can't be tabbed into. The footer
// focuses its field (emailRef) as it opens it.
export function NewsletterPanel({ isOpen, emailRef }) {
  return (
    <div className={`newsletter-panel${isOpen ? ' open' : ''}`} inert={isOpen ? undefined : ''}>
      <div className="newsletter-panel-clip">
        <NewsletterSignup emailRef={emailRef} isOpen={isOpen} />
      </div>
    </div>
  );
}

function NewsletterSignup({ emailRef, isOpen }) {
  const [email, setEmail] = useState('');
  // people never see or fill the trap field; bots that fill every field get ignored
  const [trap, setTrap] = useState('');
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const turnstileRef = useRef();
  const takeTurnstileToken = useTurnstile(turnstileRef, isOpen);

  const submit = async (event) => {
    event.preventDefault();
    if (!event.currentTarget.checkValidity()) {
      setMessage(MESSAGES.invalid);
      return;
    }
    setIsSending(true);
    setMessage(MESSAGES.sending);
    try {
      const token = await takeTurnstileToken();
      if (!token) {
        setMessage(MESSAGES.notChecked);
        return;
      }
      const result = await requestSignup(email, trap, token);
      if (result.done) {
        setIsDone(true);
        setMessage(MESSAGES.sent);
      } else {
        setMessage(result.error);
      }
    } catch {
      setMessage(MESSAGES.failed);
    } finally {
      setIsSending(false);
    }
  };

  const signup = isDone
    ? <p className="newsletter-signup newsletter-message" role="status">{message}</p>
    : (
      <form className="newsletter-signup" onSubmit={submit} noValidate>
        <input
          ref={emailRef}
          className="newsletter-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="your email"
          aria-label="your email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)} />
        <button className="urls footer-text-button" type="submit" disabled={isSending}>submit</button>
        <input
          className="newsletter-trap"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={trap}
          onChange={(event) => setTrap(event.target.value)} />
        {message && <span className="newsletter-message" role="status">{message}</span>}
      </form>
    );

  return (
    <>
      {signup}
      {/* Turnstile's widget: empty unless Cloudflare asks for a click */}
      <div ref={turnstileRef} className="newsletter-turnstile" hidden={isDone}></div>
    </>
  );
}
