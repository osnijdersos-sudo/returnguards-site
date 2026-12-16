// Public configuration for the account page. None of this is secret: the Firebase web config identifies
// the project, and a Paddle client-side token can only open checkouts.
window.RG_CONFIG = {
  firebase: {
    "apiKey": "AIzaSyATEUmlG3f5LbRN-qebmz8Wn8o9JKNlXg0",
    "authDomain": "return-guard-fixed.firebaseapp.com",
    "projectId": "return-guard-fixed",
    "appId": "1:285796137120:web:1562b0a5c988b8b6cff1c5",
    "messagingSenderId": "285796137120"
  },
  // Fill in from Paddle > Developer tools > Authentication (client-side token) and Catalog > Prices.
  // While clientToken is empty, the account page shows plans as "coming soon" and sells nothing.
  paddle: {
    environment: 'sandbox', // 'production' once Paddle has approved the account
    clientToken: '',
    prices: { premiumYearly: '', premiumMonthly: '', plusYearly: '', plusMonthly: '' },
  },
};
