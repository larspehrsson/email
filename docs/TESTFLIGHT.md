# The iPhone app on TestFlight

TestFlight is Apple's app for trying apps that aren't in the App Store. Friends install it, open a
link, and get the app and its updates. It needs a paid Apple developer account; the people who try
the app don't need one.

The fork's CI builds the iPhone app with each release. Once the steps below are done it also signs
that build and uploads it (the `TestFlight` step of the `ios` job in `.github/workflows/build.yml`).
Without them nothing is uploaded, and the release only has the unsigned `.ipa`.

## Setting it up, once

1. **An ID for the app.** <https://developer.apple.com/account/resources/identifiers/list> › **+** ›
   **App IDs** › **App**. Description: `Email`. Choose **Explicit** and make up an ID, usually a web
   domain of yours backwards and a word, such as `com.example.email`. No capabilities need a tick.
   **Register**. (Not `dev.mailclient.desktop`: that's the desktop app's, and an ID belongs to one
   developer account.)
2. **The app in App Store Connect.** <https://appstoreconnect.apple.com/apps> › **+** › **New App**.
   Platform: iOS. Name: one nobody else has in the store (it's shown in TestFlight; the phone's home
   screen says Email). Primary language. Bundle ID: the one from step 1. SKU: anything, such as
   `email`. **Full Access**. **Create**.
3. **A key for uploading.** <https://appstoreconnect.apple.com/access/integrations/api> › **Team
   Keys** › **+**. Name: `Email TestFlight`. Access: **Admin**, which is what lets Apple make and
   keep the signing certificate itself. **Generate**, then **Download**: Apple gives the file once.
   Keep it out of the repository, chats and mail: it can do anything in the developer account that
   an administrator can.
4. **Tell the repository.** In a terminal, with the ID of step 1, the Key ID in the list of keys and
   the downloaded file:

   ```sh
   gh variable set IOS_BUNDLE_ID --body com.example.email
   gh secret set APP_STORE_KEY_ID --body ABCDE12345
   gh secret set APP_STORE_PRIVATE_KEY < ~/Downloads/AuthKey_ABCDE12345.p8
   ```

   In a fork, add `-R you/email` to each. The Mac app's secrets `APPLE_API_ISSUER` and
   `APPLE_SIGNING_IDENTITY` are used too (for the issuer and the team), so they must be of the same
   developer account.

The next release then uploads a build. It shows under the app's **TestFlight** tab after Apple has
processed it.

## The first build

- **Encryption.** Apple asks about it (**Missing Compliance** › **Manage**). It's a declaration to
  the US and French authorities, so it's for the account's owner to answer. What the app does: it
  uses standard encryption (TLS) from a library of its own (`aws-lc`) besides the system's, for its
  connections to mail servers, and none of its own invention. Apple wants a French document only for
  an app offered in France. The answer is in the app (`ITSAppUsesNonExemptEncryption` in
  `project.yml`: no documents needed, as it isn't offered in France), so it isn't asked for each
  build. Before offering it in France, change that: it needs the French declaration first.
- **Test information.** What to try, an address for feedback, and a contact. For the reviewer, a
  mailbox to sign in to, with invented mail and an app password: never one of your own.
- **Friends.** **TestFlight** › an internal group first (Apple asks for one), then **External
  Testing** › **+**, add the build, and **Submit for Review**. Once it's approved, turn on the
  **public link** and set how many people may use it.

## Afterwards

- Each release's build goes to TestFlight by itself. To Apple the version stays `FORK_VERSION`
  (`0.2`) and only the build number rises, since each new version waits for a review and its later
  builds may not. The app's own Settings show the full version.
- A build stops working 90 days after it was uploaded.
- An upload that fails doesn't fail the release; the reason is in the `TestFlight` step's log.

## What Apple checks in the app

- `mail-app_iOS/PrivacyInfo.xcprivacy`: that nothing is collected, and why the app asks about files'
  dates and free space. An upload that uses more of
  [the calls on Apple's list](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)
  than it says is refused.
- The large icon has no transparency layer: one that has it is refused.
- It's for iPhones (`TARGETED_DEVICE_FAMILY`); an iPad runs it at an iPhone's size.
