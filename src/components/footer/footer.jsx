import React, { useState, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from '@nanostores/react';
import { navigate } from 'astro:transitions/client';
import { $activeGroups, ALL_GROUPS, isSameGroups, requestGroups } from '../../stores/site.js';
import { NewsletterPanel, hasNewsletter } from './NewsletterSignup.jsx';

const isHomePage = () => window.location.pathname === '/';

// The work button cycles what the homepage shows, in this order.
const WORK_CYCLE = [
  { label: 'all', groups: ALL_GROUPS, icon: '/experiment2.svg' },
  { label: 'projects', groups: ['projects'], icon: '/project1.svg' },
  { label: 'experiments', groups: ['experiments'], icon: '/experiment1.svg' },
];
const isBlogPath = (path) => path === '/blog' || path.startsWith('/blog/');

// the frame persists across page changes, so track the current page ourselves;
// it starts from the server's path so the server render and hydration agree
function useCurrentPath(initialPath) {
  const [path, setPath] = useState(initialPath);
  useEffect(() => {
    const updatePath = () => setPath(window.location.pathname);
    document.addEventListener('astro:page-load', updatePath);
    return () => {
      document.removeEventListener('astro:page-load', updatePath);
    };
  }, []);
  return path;
}

// Touch screens bring up a keyboard for the email field, and iOS Safari lays
// it over fixed elements instead of moving them. So while the field has
// focus on a touch screen, the footer is `typing`: footer.css shrinks it to
// just the email row (a slim bar, not the whole tall footer) over a dimmed
// page. Typing is decided by focus alone, not by measuring the keyboard: on a
// short page (still loading) iOS slides the whole page up instead, and that
// measurement changes as the page grows.
const isTouchScreen = () => window.matchMedia('(hover: none)').matches;

// The keyboard hides this much of the bottom of the page; the footer is
// lifted by it. Zero whenever iOS has slid the page up out of its way.
function keyboardOverlap() {
  const viewport = window.visualViewport;
  if (!viewport) {
    return 0;
  }
  return Math.max(0, window.innerHeight - (viewport.height + viewport.offsetTop));
}

// Returns whether the footer is typing, for the backdrop behind the bar.
function useTypingOnTouchScreen(elementRef) {
  const [isTyping, setIsTyping] = useState(false);

  useEffect(() => {
    const update = () => {
      const element = elementRef.current;
      if (!element) {
        return;
      }
      const focused = document.activeElement;
      const typing = isTouchScreen() && element.contains(focused) && focused.tagName === 'INPUT';
      const overlap = typing ? keyboardOverlap() : 0;
      element.style.bottom = overlap > 1 ? `${overlap}px` : '';
      element.classList.toggle('typing', typing);
      setIsTyping(typing);
    };
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, [elementRef]);

  return isTyping;
}

export function Footer({ initialPath }) {
  const activeGroups = useStore($activeGroups);
  const currentPath = useCurrentPath(initialPath);
  const onBlog = isBlogPath(currentPath);
  const workStepIndex = Math.max(0, WORK_CYCLE.findIndex((step) => isSameGroups(activeGroups, step.groups)));
  const workStep = WORK_CYCLE[workStepIndex];
  // The icon only spins in after a click, not on page load. A ref, set before
  // the store changes: useStore re-renders straight away, inside
  // requestGroups, so state set after it would miss the new icon's first render.
  const hasCycled = useRef(false);
  // open on arrival at the homepage (it's the project menu); tucked away elsewhere
  const [footerOpen, setFooterOpen] = useState(initialPath === '/');
  // the email signup row above the links, opened by "subscribe"
  const [newsletterOpen, setNewsletterOpen] = useState(false);
  const prevFooterOpen = useRef(false);
  const footerRef = useRef();
  const isTyping = useTypingOnTouchScreen(footerRef);
  const newsletterEmailRef = useRef();

  // On the homepage, each click moves to the next step (the homepage runs
  // the wipe). From any other page, the first click just goes home, showing
  // whatever was showing last.
  const cycleWork = () => {
    if (!isHomePage()) {
      setFooterOpen(false);
      navigate('/');
      return;
    }
    const nextStep = WORK_CYCLE[(workStepIndex + 1) % WORK_CYCLE.length];
    hasCycled.current = true;
    requestGroups(nextStep.groups);
  };

  const goToBlog = () => {
    setFooterOpen(false);
    if (window.location.pathname !== '/blog/') {
      navigate('/blog/');
    }
  };

  // Focus the field inside the tap itself: iOS only raises the keyboard for a
  // focus made during the tap. Focused later (an effect, run late while the
  // page is still loading) it takes the focus without a keyboard, and every
  // focus after that is a no-op, so subscribe seemed dead.
  const toggleNewsletter = () => {
    if (newsletterOpen) {
      setNewsletterOpen(false);
      return;
    }
    // render the row open (no longer inert) now, so it can take the focus
    flushSync(() => setNewsletterOpen(true));
    newsletterEmailRef.current?.focus({ preventScroll: true });
  };

  // a closed row gives its focus back, so the next open raises the keyboard
  useEffect(() => {
    if (!newsletterOpen && document.activeElement === newsletterEmailRef.current) {
      newsletterEmailRef.current.blur();
    }
  }, [newsletterOpen]);

  // tapping the dimmed page puts the keyboard away
  const stopTyping = () => {
    newsletterEmailRef.current?.blur();
  };

  const toggleFooter = () => {
    setFooterOpen(prevFooterOpen => !prevFooterOpen);
  }

  // Off the homepage the work button goes back to "all" (without a spin), so
  // coming home, by its click or any link, always shows everything.
  useEffect(() => {
    if (currentPath === '/') {
      return;
    }
    hasCycled.current = false;
    if (!isSameGroups($activeGroups.get(), ALL_GROUPS)) {
      $activeGroups.set(ALL_GROUPS);
    }
  }, [currentPath]);

  // fetch and decode every cycle icon up front, so the first click's icon
  // spins in already drawn instead of popping in mid-animation
  useEffect(() => {
    for (const step of WORK_CYCLE) {
      const icon = new Image();
      icon.src = step.icon;
      icon.decode().catch(() => {});
    }
  }, []);

  // the footer persists across page changes; tuck it away after each one
  useEffect(() => {
    const closeAfterNavigation = () => {
      setFooterOpen(false);
      setNewsletterOpen(false);
    };
    document.addEventListener('astro:after-swap', closeAfterNavigation);
    return () => {
      document.removeEventListener('astro:after-swap', closeAfterNavigation);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (event) => {
      // a tap on the typing backdrop only puts the keyboard away (stopTyping)
      const isOnBackdrop = event.target.closest?.('.typing-backdrop');
      if (footerRef.current && !footerRef.current.contains(event.target) && !isOnBackdrop) {
        setFooterOpen(false);
        setNewsletterOpen(false);
      }
    };
    const closeNewsletterOnEscape = (event) => {
      if (event.key === 'Escape') {
        setNewsletterOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', closeNewsletterOnEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', closeNewsletterOnEscape);
    };
  }, []);

  useEffect(() => {
    if (footerOpen === prevFooterOpen.current) {
      prevFooterOpen.current = footerOpen;
      return;
    }

    if (footerRef.current) {
      const handleFooterAnimationEnd = () => {
        const footerStyle = window.getComputedStyle(footerRef.current);
        footerRef.current.style.transform = footerStyle.transform;
        footerRef.current.style.background = footerStyle.background;
        footerRef.current.classList.remove('open');
        footerRef.current.classList.remove('close');
        footerRef.current.removeEventListener('animationend', handleFooterAnimationEnd);
      };

      footerRef.current.classList.remove('open', 'close');
      footerRef.current.classList.add(footerOpen ? 'open' : 'close');
      footerRef.current.addEventListener('animationend', handleFooterAnimationEnd);
    }

    prevFooterOpen.current = footerOpen;
  }, [footerOpen]);

  return (
    <>
    {/* dims and blurs the page while the email bar sits on the keyboard */}
    <div className={`typing-backdrop${isTyping ? ' shown' : ''}`} onClick={stopTyping} aria-hidden="true"></div>
    <div ref={footerRef} className="outside-footer">
      <div className="footer-arrow-container">
        {/* a plain button, not react-native's Pressable: the footer renders
            on the server, and react-native-web can't run there in dev */}
        <button type="button" className="footer-caret-button" onClick={toggleFooter}>
          {/* two strokes sharing the vertex; they fan through flat into
              ^ (collapsed) or V (expanded) */}
          <svg
            className={`footer-caret ${footerOpen ? 'open' : ''}`}
            viewBox="0 0 44 26"
            aria-label="Toggle footer">
            <line className="footer-caret-line left" x1="6" y1="13" x2="22" y2="13" />
            <line className="footer-caret-line right" x1="22" y1="13" x2="38" y2="13" />
          </svg>
        </button>
      </div>

      <div className="footer-line"></div>

      <div className="inside-footer">
          <div className="buttons-container">
            <div id="first-button" className="button-container">
              <button
                className={`filter-button ${onBlog ? '' : 'active'}`}
                onClick={cycleWork}
                aria-label={`showing ${workStep.label}; click for ${WORK_CYCLE[(workStepIndex + 1) % WORK_CYCLE.length].label}`}>
                <img
                  key={workStep.label}
                  className={`filter-button-image${hasCycled.current ? ' cycled-in' : ''}`}
                  src={workStep.icon}
                  alt="" />
              </button>
              <br/>
              {/* every step's label shares one cell, so the widest ("experiments")
                  sets the width and the row doesn't shift as it cycles */}
              <span className="filter-button-label label-stack">
                {WORK_CYCLE.map((step) => (
                  <span key={step.label} className={step === workStep ? '' : 'label-spacer'} aria-hidden={step !== workStep}>
                    {step.label}
                  </span>
                ))}
              </span>
              {/* which step of the cycle this is */}
              <span className="cycle-dots" aria-hidden="true">
                {WORK_CYCLE.map((step, index) => (
                  <span key={step.label} className={`cycle-dot${index === workStepIndex ? ' current' : ''}`}></span>
                ))}
              </span>
            </div>

            <div className="button-container">
              <button
                className={`filter-button ${onBlog ? 'active' : ''}`}
                onClick={goToBlog}>
                <img className="filter-button-image inverted" src="/project2.svg" alt="blog" />
              </button>
              <br/>
              <span className="filter-button-label">blog</span>
            </div>
          </div>

          <div className="footer-line"></div>


          <span>
            <a className="urls" href="/about/">about</a>
            {' · '}
            {hasNewsletter && (
              <>
                <button
                  type="button"
                  className="urls footer-text-button"
                  aria-expanded={newsletterOpen}
                  onClick={toggleNewsletter}>
                  subscribe
                </button>
                {' · '}
              </>
            )}
            <a className="urls" href="mailto:contact@hypnotize.works">contact</a>
          </span>

          {hasNewsletter && <NewsletterPanel isOpen={newsletterOpen} emailRef={newsletterEmailRef} />}
        </div>
    </div>
    </>
  );
}
