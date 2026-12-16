// Whose AI Primer the "Copy … AI Primer" buttons and the site build make: read by
// assets/ai-kit.js callers in the browser (window.StoryholdKitOwner) and by
// generate-archive.js under Node. tools/make-blank.js replaces this file in
// the blank Storyhold with one that reads the owner set up on first run.
(function (root, owner) {
  if (typeof module === 'object' && module.exports) module.exports = owner;
  else root.StoryholdKitOwner = owner;
})(typeof self !== 'undefined' ? self : this, {
  personId: 'craig-colin-cline',
  ownerName: 'Craig C. Cline',
  bioFallbackName: 'Craig Cline',
  siteOrigin: 'https://craig.storyhold.net',
  // Eras that are in Craig's record but belong to other people's stories.
  excludeEraPattern: 'alison-beechner|stevie-mcleod|life-in-hungry|claus-farm'
});
