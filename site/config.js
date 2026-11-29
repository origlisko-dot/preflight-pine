/* Site-wide settings, shared by the app and the marketing pages.
   waitlistUrl: the waitlist form (roadmap O-1). While it is empty, no waitlist link is
   shown anywhere and the app's top-bar button reads "Pricing".
   captureUrl: the address of PineCheck's capture server (stage 8, live capture). While it is
   empty the Live capture block does not exist and the site contacts no such server. The
   commit that fills it in must also carry the privacy copy: tests/regression.mjs checks both. */
window.PC_CONFIG = Object.freeze({
  waitlistUrl: 'https://docs.google.com/forms/d/e/1FAIpQLSftD-I94g0QaApZBr4Zvfd0phSPo-wuJHpX3qPBWB_TysoQaQ/viewform',
  captureUrl: 'https://pinecheck-capture-production.up.railway.app',
});
