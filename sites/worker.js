// Freebuff Sites entrypoint for Scorewright.
// The app is entirely client-side, so the Worker only has to serve the static
// build; all audio work happens in the visitor's browser.
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
