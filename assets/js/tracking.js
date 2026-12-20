// RF Global — analytics and conversion tracking with Consent Mode v2.
//
// Change from the previous version: gtag now loads on every page view with
// consent defaulted to "denied". Google sends cookieless pings in that state,
// so events are recorded without identifying the visitor. Previously gtag was
// never loaded unless someone actively clicked Accept — and a visitor who
// ignored the banner was treated identically to one who refused, which meant
// almost nobody was measured at all.

const RFTracking = (function () {
  'use strict';

  var ga4Requested = false;
  var metaRequested = false;
  var DEBUG = false; // set true locally to see events in console

  function log() {
    if (DEBUG && typeof console !== 'undefined') {
      console.log.apply(console, ['[RF Tracking]'].concat([].slice.call(arguments)));
    }
  }

  function getConsent() {
    try {
      var stored = localStorage.getItem('rf_cookie_consent');
      if (stored) return JSON.parse(stored);
    } catch (e) {}
    return null;
  }

  function hasAnalyticsConsent(consent) {
    return Boolean(consent && consent.analytics === true);
  }

  function hasMarketingConsent(consent) {
    return Boolean(consent && consent.marketing === true);
  }

  function makeEventId(name) {
    return name + '.' + Date.now() + '.' + Math.random().toString(36).slice(2, 10);
  }

  /* ───────────────────────────── GA4 ───────────────────────────── */

  function getGA4Config() {
    var config = window.RF_GTAG_CONFIG;
    if (!config || typeof config.scriptUrl !== 'string') return null;
    var ids = config.measurementIds || (config.measurementId ? [config.measurementId] : null);
    if (!ids || !ids.length) return null;
    return { ids: ids, scriptUrl: config.scriptUrl };
  }

  function ensureGtagStub() {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () {
      window.dataLayer.push(arguments);
    };
  }

  // Loads GA4 regardless of consent. Consent state is passed to Google rather
  // than used to block the library.
  function ensureGA4() {
    var config = getGA4Config();
    if (ga4Requested || !config) return;

    ga4Requested = true;
    ensureGtagStub();

    var consent = getConsent();
    var analytics = hasAnalyticsConsent(consent) ? 'granted' : 'denied';
    var marketing = hasMarketingConsent(consent) ? 'granted' : 'denied';

    // Must be set before any config call.
    window.gtag('consent', 'default', {
      ad_storage: marketing,
      ad_user_data: marketing,
      ad_personalization: marketing,
      analytics_storage: analytics,
      wait_for_update: 500
    });

    window.gtag('js', new Date());
    config.ids.forEach(function (id) {
      window.gtag('config', id);
    });

    var script = document.createElement('script');
    script.async = true;
    script.src = config.scriptUrl;
    document.head.appendChild(script);

    log('GA4 loaded, analytics_storage=' + analytics);
  }

  function updateGA4Consent(detail) {
    if (typeof window.gtag !== 'function') return;
    var analytics = detail.analytics === true ? 'granted' : 'denied';
    var marketing = detail.marketing === true ? 'granted' : 'denied';
    window.gtag('consent', 'update', {
      ad_storage: marketing,
      ad_user_data: marketing,
      ad_personalization: marketing,
      analytics_storage: analytics
    });
    log('consent updated, analytics_storage=' + analytics);
  }

  /* ────────────────────────── META PIXEL ────────────────────────── */

  // The Pixel stays fully gated on marketing consent. Unlike GA4 it has no
  // cookieless mode, and the server-side CAPI events from GHL are the primary
  // conversion signal regardless.
  function getMetaConfig() {
    var config = window.RF_META_CONFIG;
    if (!config || typeof config.pixelId !== 'string') return null;
    return config;
  }

  function ensureMetaPixel() {
    var config = getMetaConfig();
    if (metaRequested || !config || !hasMarketingConsent(getConsent())) return;

    metaRequested = true;

    !function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n;
      n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
      t = b.createElement(e); t.async = !0; t.src = v;
      s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');

    window.fbq('init', config.pixelId);
    window.fbq('track', 'PageView', {}, { eventID: makeEventId('PageView') });

    // No value. The course is free — sending a price here tells Meta the
    // product is worth money it will never see, and distorts value optimisation.
    window.fbq('track', 'ViewContent', {
      content_name: config.pageName || document.title,
      content_category: 'Course',
      content_ids: ['entry-course'],
      content_type: 'product'
    }, { eventID: makeEventId('ViewContent') });

    log('Meta Pixel loaded', config.pixelId);
  }

  /* ──────────────────────────── TRACK ──────────────────────────── */

  function track(eventName, data) {
    log(eventName, data);

    var consent = getConsent();

    // GA4 receives every event. Consent decides whether it can be tied to a
    // person, not whether it is recorded.
    ensureGA4();
    if (typeof window.gtag === 'function') {
      window.gtag('event', eventName, data || {});
    }

    // Meta: signup_click is the browser-side intent signal. The actual Lead
    // event comes server-side from GHL on Schooler enrollment, so these are
    // deliberately different events and do not need deduplicating.
    if (eventName === 'signup_click' && hasMarketingConsent(consent)) {
      ensureMetaPixel();
      if (typeof window.fbq === 'function') {
        window.fbq('track', 'InitiateCheckout', {
          content_name: (data && data.product_id) || 'entry_course',
          content_ids: ['entry-course'],
          content_type: 'product'
        }, { eventID: makeEventId('InitiateCheckout') });
      }
    }
  }

  /* ──────────────────────────── BINDINGS ───────────────────────── */

  function bindCTAEvents() {
    document.querySelectorAll('[data-event]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        var self = this;
        var eventName = self.getAttribute('data-event');
        var href = self.getAttribute('href');

        function send() {
          track(eventName, {
            product_id: self.getAttribute('data-product') || '',
            course: self.getAttribute('data-course') || '',
            cta_location: self.getAttribute('data-cta-location') || '',
            label: self.textContent.trim().substring(0, 60)
          });
        }

        var opensElsewhere = e.metaKey || e.ctrlKey || e.shiftKey ||
                             e.button === 1 || self.target === '_blank';

        var isOutbound = href && /^https?:\/\//.test(href) &&
                         href.indexOf(location.hostname) === -1;

        if (isOutbound && !opensElsewhere) {
          e.preventDefault();
          send();
          setTimeout(function () { window.location.href = href; }, 250);
        } else {
          send();
        }
      });
    });
  }

  // Sections are read from the page rather than hard-coded, so removing or
  // renaming one does not silently stop tracking it. The previous version
  // listed 'method' and 'offer', both of which no longer exist.
  function bindSectionViews() {
    if (!window.IntersectionObserver) return;

    var sections = document.querySelectorAll('section[id][data-section]');
    if (!sections.length) return;

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            track('section_view', {
              section_id: entry.target.id,
              section_label: entry.target.getAttribute('data-section') || entry.target.id
            });
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.3 }
    );

    sections.forEach(function (el) { observer.observe(el); });
  }

  /* ───────────────────────────── INIT ──────────────────────────── */

  function init() {
    document.addEventListener('rf:consent-updated', function (event) {
      if (!event.detail) return;
      updateGA4Consent(event.detail);
      if (event.detail.marketing === true) ensureMetaPixel();
    });

    document.addEventListener('DOMContentLoaded', function () {
      ensureGA4();
      ensureMetaPixel();
      bindCTAEvents();
      bindSectionViews();
    });
  }

  return { init: init, track: track };
})();

RFTracking.init();
