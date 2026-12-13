<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/d30d104c-68ff-4961-9ccd-c83cf29a0ab0

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Rider price browser regression

With Java 21 or newer and Google Chrome installed, run `npm run test:e2e:price`. The first run downloads the Firestore emulator. The command starts Firebase Auth on port 9099, Firestore on 8080, and a separate Vite server on 3001.

The test uses the local `demo-pakway` project with synthetic accounts and an order whose legacy price is zero. It checks that the Rider can save the price, that the lock survives a reload, and that the Buyer can confirm the saved price and reach the bank deposit step.
