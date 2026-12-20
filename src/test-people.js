// The fictional people who exist on STAGING only: the staging reset (src/staging.js) gives them these roles, the test
// sign-in accepts only them, and the end-to-end tests (e2e/) act as them. They are not real people and have no Google
// accounts, so they can never sign in to the live Deck Builder. Plain JS so Node scripts and e2e/ can import it too.

/** @type {Record<string, { email: string, name: string, role: 'member' | 'admin' | 'owner' }>} */
export const TEST_PEOPLE = {
  owner: { email: 'olive.owner@overyondr.com', name: 'Olive Owner', role: 'owner' },
  // The template manager: uploads, publishes and archives templates; sees Insights.
  admin: { email: 'tess.templates@overyondr.com', name: 'Tess Templates', role: 'admin' },
  seller: { email: 'sid.seller@overyondr.com', name: 'Sid Seller', role: 'member' },
  seller2: { email: 'sara.sales@overyondr.com', name: 'Sara Sales', role: 'member' },
  // A member who only ever gets decks shared with them to view.
  viewer: { email: 'vic.viewer@overyondr.com', name: 'Vic Viewer', role: 'member' },
};

export const TEST_EMAILS = Object.values(TEST_PEOPLE).map((p) => p.email);
