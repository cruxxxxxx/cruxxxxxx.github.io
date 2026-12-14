import React, { useEffect, useRef, useState } from 'react';
import newsletter from '../../data/newsletter.json';

// Email signup in the footer: posts to the newsletter API (infra/newsletter),
// which sends a confirmation email. Hidden until terraform has written the
// API address into src/data/newsletter.json.
export const hasNewsletter = Boolean(newsletter.endpoint);

const MESSAGES = {
  sending: 'sending…',
  sent: 'check your inbox to confirm',
  invalid: 'that doesn’t look like an email address',
  failed: 'something went wrong, try again in a bit',
};

async function requestSignup(email, website) {
  const response = await fetch(`${newsletter.endpoint}/subscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, website }),
  });
  const result = await response.json();
  return response.ok ? { done: true } : { error: result.error ?? MESSAGES.failed };
}

// The row that slides open above the footer's links when "subscribe" is
// clicked; closed, it takes no space and can't be tabbed into.
export function NewsletterPanel({ isOpen }) {
  const emailRef = useRef();

  useEffect(() => {
    if (isOpen) {
      emailRef.current?.focus({ preventScroll: true });
    }
  }, [isOpen]);

  return (
    <div className={`newsletter-panel${isOpen ? ' open' : ''}`} inert={isOpen ? undefined : ''}>
      <div className="newsletter-panel-clip">
        <NewsletterSignup emailRef={emailRef} />
      </div>
    </div>
  );
}

function NewsletterSignup({ emailRef }) {
  const [email, setEmail] = useState('');
  // people never see or fill the trap field; bots that fill every field get ignored
  const [trap, setTrap] = useState('');
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isDone, setIsDone] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!event.currentTarget.checkValidity()) {
      setMessage(MESSAGES.invalid);
      return;
    }
    setIsSending(true);
    setMessage(MESSAGES.sending);
    try {
      const result = await requestSignup(email, trap);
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

  if (isDone) {
    return <p className="newsletter-signup newsletter-message" role="status">{message}</p>;
  }

  return (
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
}
